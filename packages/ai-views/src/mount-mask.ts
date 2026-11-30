/**
 * MaskStudio: drop an image, press a thing
 * to cut it out (a click segment model such as SlimSAM), fix the mask by
 * hand with the wand, brush and lasso of hackbuild-ui maskEditor (x swaps
 * add and erase, [ and ] size the brush, ctrl z undoes), zoom and fit, and
 * export the mask, a matte or the cutout. With a segment everything model
 * (FastSAM) one press finds every object; each lands in the found list and
 * a press adds it to the mask. Models are functions the page passes, so
 * stubs run the studio with no weights. Three views (composite, mask,
 * found objects) paint over the canvas; the pointer previews the click cut
 * or lights the found object under it; two fingers or ctrl and the wheel
 * zoom; a page that loads models on demand hears `onWant` when a tool needs
 * one.
 */

import { INSTANCE_COLOURS, MASK_TOOLS, invertMask, maskEditor, maskRgba, type MaskEditorHandle, type MaskEditorState, type MaskMode, type MaskOutput, type MaskPixels, type MaskTool } from "@virgilvox/hackbuild-ui/vanilla";
import { download, esc, listeners, type Mounted, show } from "./dom.js";
import { pngOf, pixelsOf, thumbOf } from "./mask-pixels.js";
import { maskOverlay } from "./mask-overlay.js";
import { pinchZoom, studioKeys } from "./mask-input.js";

export { mountMaskTools, mountMaskVerbs, mountMaskRack } from "./mask-parts.js";

import type { MaskEverythingOptions, MaskStudio, MaskStudioOptions, StudioState, StudioTool, StudioView } from "./mask-types.js";

export type { FoundMask, StudioView, MaskEverythingOptions, MaskModels, StudioTool, StudioState, MaskStudio, MaskStudioOptions } from "./mask-types.js";

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4];
const clampZoom = (z: number) => Math.max(0.25, Math.min(6, z));

/**
 * Mounts a mask studio on a host: drop or open an image, then cut masks with the point, wand, brush
 * and lasso tools or a segment model.
 */
export function mountMaskStudio(host: HTMLElement, o: MaskStudioOptions = {}): MaskStudio {
  let models = o.models ?? {};
  const l = listeners();
  host.innerHTML =
    `<div class="hb-lay-empty" data-empty><span class="hb-lay-empty-name">${esc(o.title ?? "drop an image")}</span><p class="hb-lay-empty-note">${esc(o.note ?? "press a thing to cut it out. the picture stays on this machine.")}</p><div class="hb-lay-empty-acts"><button type="button" class="hb-btn hb-btn-go" data-pick>open an image</button>${o.sampleLabel ? `<button type="button" class="hb-btn" data-sample>${esc(o.sampleLabel)}</button>` : ""}</div></div>` +
    `<div class="hb-mask is-fill" data-studio hidden><div class="hb-mask-well"><div class="hb-mask-frame"><canvas class="hb-mask-canvas" tabindex="0" role="img" aria-label="image and mask"></canvas><canvas class="hb-pc-img" data-over aria-hidden="true"></canvas><p class="hb-mask-hint" aria-live="polite"></p></div></div></div>` +
    `<input type="file" accept="image/*" hidden>`;
  const empty = host.querySelector<HTMLElement>("[data-empty]")!;
  const studio = host.querySelector<HTMLElement>("[data-studio]")!;
  const well = host.querySelector<HTMLElement>(".hb-mask-well")!;
  const frame = host.querySelector<HTMLElement>(".hb-mask-frame")!;
  const canvas = host.querySelector<HTMLCanvasElement>(".hb-mask-canvas")!;
  const over = host.querySelector<HTMLCanvasElement>("[data-over]")!;
  const hint = host.querySelector<HTMLElement>(".hb-mask-hint")!;
  const input = host.querySelector<HTMLInputElement>("input[type=file]")!;
  const subs = new Set<(s: StudioState) => void>();
  let tool: StudioTool = models.segment ? "point" : "wand";
  let zoom = 1;
  let view: StudioView = "composite";
  let hover = -1;
  let preview: Uint8Array | null = null;
  let wantAll: MaskEverythingOptions | null = null;
  let busy = "";
  let error = "";
  let pixels: MaskPixels | null = null;
  let found: StudioState["found"] = [];
  let saved: (StudioState["saved"][number] & { bytes: Uint8Array })[] = [];
  let savedSeq = 0;
  let ed: MaskEditorState | null = null;

  const state = (): StudioState => ({
    ready: !!ed?.ready,
    tool,
    mode: ed?.mode ?? "add",
    size: ed?.size ?? 24,
    tolerance: ed?.tolerance ?? 6,
    canUndo: !!ed?.canUndo,
    canRedo: !!ed?.canRedo,
    coverage: ed?.coverage ?? 0,
    zoom,
    busy,
    contiguous: ed?.contiguous ?? true,
    view,
    hover,
    found,
    saved: saved.map(({ bytes: _b, ...rest }) => rest),
    width: ed?.width ?? 0,
    height: ed?.height ?? 0,
    error,
  });
  const emit = () => {
    const s = state();
    hint.textContent = s.busy || s.error || (tool === "point" ? "press a thing to cut it out. x takes it away instead." : (MASK_TOOLS.find((t) => t.id === tool)?.hint ?? ""));
    for (const fn of subs) fn(s);
    paint();
  };
  // the paint over the canvas: the mask alone, the found objects in colour, or the pointer's preview
  const { paint } = maskOverlay(over, () => ({
    width: ed?.width ?? 0,
    height: ed?.height ?? 0,
    hasImage: !!pixels,
    view,
    hover,
    preview,
    found,
    maskKey: `${editor.state.coverage}:${ed?.canUndo ? 1 : 0}`,
    mask: () => editor.mask(),
  }));
  const editor: MaskEditorHandle = maskEditor(canvas, { tool: tool === "point" ? "wand" : tool, onError: (e) => ((error = `the image did not load: ${e.message}`), emit()) });
  l.add(editor.subscribe((s) => ((ed = s), emit())));
  // the well fills the subject (.hb-mask.is-fill); at fit the frame is as large as the well holds at the image's ratio
  const applyZoom = () => {
    const ratio = ed && ed.height ? ed.width / ed.height : 4 / 3;
    const fitW = Math.max(1, Math.min(well.clientWidth, well.clientHeight * ratio));
    studio.style.setProperty("--hb-mask-ratio", String(ratio));
    studio.style.setProperty("--hb-mask-w", `${Math.round(fitW * zoom)}px`);
    studio.classList.toggle("is-zoomed", zoom > 1);
  };
  const zoomStep = (dir: 1 | -1) => (dir > 0 ? ZOOMS.find((z) => z > zoom + 1e-3) : [...ZOOMS].reverse().find((z) => z < zoom - 1e-3)) ?? zoom;
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => applyZoom()) : null;
  ro?.observe(well);
  l.add(() => ro?.disconnect());


  // a press with the point tool asks the click segment model, before the editor sees it
  const cut = async (x: number, y: number, erase: boolean) => {
    if (!ed?.ready || !pixels || !models.segment) return;
    busy = "cutting it out";
    error = "";
    emit();
    try {
      const m = await models.segment(pixels, { x, y });
      if (!m) return;
      const cur = editor.mask();
      for (let i = 0; i < cur.length; i++) cur[i] = erase ? (m[i] ? 0 : cur[i]!) : m[i] || cur[i] ? 255 : 0;
      editor.setMask(cur);
    } catch (err) {
      error = `the cut failed: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      busy = "";
      emit();
    }
  };
  const at = (pe: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    const w = ed?.width ?? 0;
    const h = ed?.height ?? 0;
    return { x: Math.max(0, Math.min(w - 1, Math.round(((pe.clientX - r.left) / r.width) * w))), y: Math.max(0, Math.min(h - 1, Math.round(((pe.clientY - r.top) / r.height) * h))) };
  };
  const foundAt = (x: number, y: number) => found.findIndex((f) => !f.hidden && f.mask[y * (ed?.width ?? 0) + x]);
  const onPoint = (e: Event) => {
    if (tool !== "point") return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const pe = e as PointerEvent;
    if (!ed?.ready) return;
    const { x, y } = at(pe);
    // a press on a found object takes it in or out, as the segment everything page does
    const i = foundAt(x, y);
    if (i >= 0) return studioApi.toggleFound(i);
    if (!models.segment) return o.onWant?.("segment");
    preview = null;
    void cut(x, y, (ed.mode === "erase") !== pe.shiftKey);
  };
  // the pointer lights the found object under it, or previews the click cut once the model is in
  let asking = false;
  let next: { x: number; y: number } | null = null;
  const ask = async (p: { x: number; y: number }) => {
    if (!pixels || !models.segment) return;
    asking = true;
    try {
      const m = await models.segment(pixels, p);
      if (tool === "point" && next !== null) preview = m;
    } catch {
      preview = null;
    } finally {
      asking = false;
    }
    paint();
    const n = next;
    if (n && (n.x !== p.x || n.y !== p.y)) void ask(n);
  };
  const onHover = (e: Event) => {
    const pe = e as PointerEvent;
    if (!ed?.ready || pe.buttons || pe.pointerType === "touch") return;
    const p = at(pe);
    const i = found.length && (tool === "point" || view === "instances") ? foundAt(p.x, p.y) : -1;
    if (i !== hover) {
      hover = i;
      emit();
    }
    if (i >= 0 || tool !== "point" || !models.segment) {
      next = null;
      if (preview) (preview = null), paint();
      return;
    }
    next = p;
    if (!asking) void ask(p);
  };
  const offHover = () => {
    next = null;
    preview = null;
    if (hover >= 0) (hover = -1), emit();
    else paint();
  };
  canvas.addEventListener("pointermove", onHover);
  canvas.addEventListener("pointerleave", offHover);
  l.add(() => (canvas.removeEventListener("pointermove", onHover), canvas.removeEventListener("pointerleave", offHover)));
  pinchZoom(l, well, { zoom: () => zoom, zoomTo: (z) => studioApi.zoomTo(z), cancel: () => editor.cancel(), ready: () => !!ed?.ready });
  studioKeys(l, {
    ready: () => !!ed?.ready,
    open: () => input.click(),
    undo: () => void editor.undo(),
    redo: () => void editor.redo(),
    invert: () => editor.invert(),
    clear: () => editor.clear(),
    save: (kind) => void studioApi.exportAs(kind).then((b) => b && download(`${o.name ?? "mask"}-${kind}.png`, b)),
    zoom: (dir) => studioApi.zoom(dir),
  });
  // capture, so it runs before the editor's own handler on the canvas
  canvas.addEventListener("pointerdown", onPoint, true);
  l.add(() => canvas.removeEventListener("pointerdown", onPoint, true));

  const take = (f: File | undefined) => {
    if (!f) return;
    const url = URL.createObjectURL(f);
    void studioApi.setImage(url).finally(() => URL.revokeObjectURL(url));
  };
  l.on(input, "change", () => {
    take(input.files?.[0]);
    input.value = "";
  });
  l.on(host, "dragover", (e) => e.preventDefault());
  l.on(host, "drop", (e) => {
    e.preventDefault();
    take((e as DragEvent).dataTransfer?.files?.[0]);
  });
  l.on(empty, "click", (e) => {
    const t = e.target as Element;
    if (t.closest("[data-pick]")) input.click();
    else if (t.closest("[data-sample]")) o.onSample?.();
  });

  const studioApi: MaskStudio = {
    async setImage(src) {
      error = "";
      found = [];
      saved = [];
      hover = -1;
      preview = null;
      let drawable: (CanvasImageSource & { width: number; height: number }) | null = null;
      if (typeof src === "string") {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.src = src;
        await img.decode();
        drawable = img;
      } else if ("data" in src && !(src instanceof HTMLCanvasElement)) {
        pixels = src as MaskPixels;
      } else drawable = src as CanvasImageSource & { width: number; height: number };
      if (drawable) pixels = pixelsOf(drawable);
      show(empty, false);
      // .hb-mask sets display, so the hidden attribute would not hide it
      show(studio, true);
      await editor.setImage(pixels!);
      zoom = 1;
      applyZoom();
      emit();
      canvas.focus({ preventScroll: true });
    },
    setTool(t) {
      if (t === "point" && !models.segment) {
        if (!o.onWant) return;
        o.onWant("segment");
      }
      tool = t;
      preview = null;
      if (t !== "point") editor.setTool(t);
      canvas.dataset.tool = t;
      emit();
    },
    setMode: (m) => editor.setMode(m),
    setSize: (px) => editor.setSize(px),
    setTolerance: (p) => editor.setTolerance(p),
    undo: () => void editor.undo(),
    redo: () => void editor.redo(),
    invert: () => editor.invert(),
    clear: () => editor.clear(),
    expand: (px) => editor.expand(px),
    shrink: (px) => editor.shrink(px),
    smooth: (r) => editor.smooth(r),
    save(name) {
      if (!ed?.ready || !ed.coverage) return;
      const bytes = editor.mask();
      const id = ++savedSeq;
      saved = [{ id, name: name ?? `mask ${id}`, thumb: thumbOf(editor.toImageData("matte")), coverage: ed.coverage, bytes }, ...saved];
      emit();
    },
    restore(id) {
      const m = saved.find((x) => x.id === id);
      if (m && ed?.ready && m.bytes.length === ed.width * ed.height) editor.setMask(m.bytes);
    },
    forget(id) {
      saved = saved.filter((x) => x.id !== id);
      emit();
    },
    mask: (kind = "alpha") => (ed?.ready ? editor.toImageData(kind) : null),
    zoom(dir) {
      zoom = dir === 0 ? 1 : zoomStep(dir);
      applyZoom();
      emit();
    },
    zoomTo(z) {
      zoom = clampZoom(z);
      applyZoom();
      emit();
    },
    setView(v) {
      view = v;
      emit();
    },
    setContiguous: (on) => editor.setContiguous(on),
    setMask(m) {
      if (ed?.ready && m.length === ed.width * ed.height) editor.setMask(m);
    },
    addFound(list) {
      const n = found.length;
      found = [...found, ...list.filter((f) => f.mask.length === (ed?.width ?? 0) * (ed?.height ?? 0)).map((f, i) => ({ ...f, on: false, hidden: false, colour: INSTANCE_COLOURS[(n + i) % INSTANCE_COLOURS.length]! }))];
      if (found.length > n && view === "composite") view = "instances";
      emit();
    },
    showFound(i, on) {
      found = found.map((x, k) => (k === i ? { ...x, hidden: !on } : x));
      emit();
    },
    removeFound(i) {
      found = found.filter((_, k) => k !== i);
      hover = -1;
      emit();
    },
    mergeFound() {
      if (!ed?.ready || !found.length) return;
      const cur = editor.mask();
      for (const f of found) if (!f.hidden) for (let p = 0; p < cur.length; p++) if (f.mask[p]) cur[p] = 255;
      found = found.map((x) => (x.hidden ? x : { ...x, on: true }));
      editor.setMask(cur);
    },
    clearFound() {
      found = [];
      hover = -1;
      if (view === "instances") view = "composite";
      emit();
    },
    pixels: () => pixels,
    async everything(eo) {
      if (!pixels) return;
      if (!models.everything) {
        wantAll = eo ?? {};
        return o.onWant?.("everything");
      }
      wantAll = null;
      busy = "finding every object";
      error = "";
      emit();
      try {
        const list = await models.everything(pixels, eo);
        found = list.map((f, i) => ({ ...f, on: false, hidden: false, colour: INSTANCE_COLOURS[i % INSTANCE_COLOURS.length]! }));
        if (found.length) view = "instances";
      } catch (e) {
        error = `segment everything failed: ${e instanceof Error ? e.message : String(e)}`;
      } finally {
        busy = "";
        emit();
      }
    },
    cutAt: (x, y, mode) => cut(x, y, (mode ?? ed?.mode) === "erase"),
    toggleFound(i) {
      const f = found[i];
      if (!f) return;
      found = found.map((x, k) => (k === i ? { ...x, on: !x.on } : x));
      const cur = editor.mask();
      for (let p = 0; p < cur.length; p++) if (f.mask[p]) cur[p] = f.on ? 0 : 255;
      editor.setMask(cur);
    },
    async exportAs(kind) {
      if (!ed?.ready) return null;
      if (kind === "inverse") return pngOf(new ImageData(maskRgba(invertMask(editor.mask()), "matte"), ed.width, ed.height));
      return editor.toBlob(kind);
    },
    get hasEverything() {
      return !!models.everything;
    },
    get hasSegment() {
      return !!models.segment;
    },
    get canWant() {
      return !!o.onWant;
    },
    state,
    subscribe(fn) {
      subs.add(fn);
      fn(state());
      return () => subs.delete(fn);
    },
    setModels(m) {
      const hadSegment = !!models.segment;
      models = m;
      if (m.segment && !hadSegment) {
        tool = "point";
        canvas.dataset.tool = "point";
      }
      if (tool === "point" && !m.segment && !o.onWant) studioApi.setTool("wand");
      emit();
      if (wantAll && m.everything) void studioApi.everything(wantAll);
    },
    pick: () => input.click(),
    dispose() {
      l.off();
      editor.dispose();
      subs.clear();
    },
  };
  canvas.dataset.tool = tool;
  emit();
  return studioApi;
}
