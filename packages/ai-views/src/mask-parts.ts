/**
 * The pieces around a mask studio, each mounted on its own host: the tool
 * rail, the verb row on the canvas, and the rack of found objects, the mask
 * and saved masks. Each reads the studio's state and calls its methods.
 */

import { MASK_TOOLS, strokeIcon, type MaskMode, type MaskOutput } from "@virgilvox/hackbuild-ui/vanilla";
import { ICON, download, esc, listeners, type Mounted, show } from "./dom.js";
import type { MaskStudio, StudioState, StudioTool, StudioView } from "./mask-types.js";

/** The tool rail of a studio: point (when a click model is set), wand, brush, lasso, and segment everything (when that model is set). */
export function mountMaskTools(host: HTMLElement, studio: MaskStudio): Mounted {
  const l = listeners();
  const draw = (s: StudioState) => {
    const tools: { id: StudioTool; label: string; key: string; icon: string }[] = [
      ...(studio.hasSegment || studio.canWant ? [{ id: "point" as const, label: "cut out a thing", key: "a", icon: "crosshairs" }] : []),
      ...MASK_TOOLS.map((t) => ({ id: t.id, label: t.label, key: t.key, icon: t.icon })),
    ];
    host.innerHTML = tools.map((t) => `<button type="button" class="hb-iconbtn" data-tool="${t.id}" aria-label="${esc(t.label)} (${t.key})" title="${esc(t.label)} (${t.key})" aria-pressed="${s.tool === t.id}" aria-keyshortcuts="${t.key}">${strokeIcon(t.icon as never, { size: 18 })}</button>`).join("");
  };
  l.on(host, "click", (e) => {
    const t = (e.target as Element).closest<HTMLElement>("[data-tool]");
    if (t) studio.setTool(t.dataset.tool as StudioTool);
  });
  l.on(document, "keydown", (e) => {
    const ke = e as KeyboardEvent;
 if (ke.key === "a" && !ke.ctrlKey && !ke.metaKey && (studio.hasSegment || studio.canWant) && !(ke.target as HTMLElement).closest?.("input,textarea,[contenteditable]")) studio.setTool("point");
  });
  l.add(studio.subscribe(draw));
  return { dispose: () => l.off() };
}

/** The verb row on the canvas: undo and redo once there is a change, zoom once there is an image. */
export function mountMaskVerbs(host: HTMLElement, studio: MaskStudio): Mounted {
  const l = listeners();
  let last = "";
  const draw = (s: StudioState) => {
    const html = s.ready
      ? `${s.canUndo ? `<button type="button" class="hb-iconbtn" data-v="undo" aria-label="undo" title="undo (ctrl z)">${ICON.undo}</button>` : ""}${s.canRedo ? `<button type="button" class="hb-iconbtn" data-v="redo" aria-label="redo" title="redo (ctrl shift z)">${ICON.redo}</button>` : ""}` +
        // zoom out and fit show once zoomed in, so the row stays short
        (s.zoom !== 1 ? `<button type="button" class="hb-iconbtn" data-v="out" aria-label="zoom out" title="zoom out (-)">${ICON.zoomOut}</button><button type="button" class="hb-iconbtn" data-v="fit" aria-label="fit, now ${Math.round(s.zoom * 100)} percent" title="fit (0)">${ICON.fit}</button>` : "") +
        `<button type="button" class="hb-iconbtn" data-v="in" aria-label="zoom in" title="zoom in (+)">${ICON.zoomIn}</button>` +
        (s.coverage > 0 || s.found.length
          ? `<div class="hb-seg is-toggle" role="group" aria-label="view">${(["composite", "mask", "instances"] as const).filter((v) => v !== "instances" || s.found.length).map((v) => `<button type="button" data-view="${v}" class="${s.view === v ? "is-on" : ""}" aria-pressed="${s.view === v}">${v === "instances" ? "objects" : v === "composite" ? "picture" : "mask"}</button>`).join("")}</div>`
          : "")
      : "";
    if (html !== last) host.innerHTML = last = html;
    host.hidden = !html;
  };
  l.on(host, "click", (e) => {
    const view = (e.target as Element).closest<HTMLElement>("[data-view]")?.dataset.view;
    if (view) return studio.setView(view as StudioView);
    const v = (e.target as Element).closest<HTMLElement>("[data-v]")?.dataset.v;
    if (v === "undo") studio.undo();
    else if (v === "redo") studio.redo();
    else if (v === "in") studio.zoom(1);
    else if (v === "out") studio.zoom(-1);
    else if (v === "fit") studio.zoom(0);
  });
  l.add(studio.subscribe(draw));
  return { dispose: () => l.off() };
}

/** The rack parts: what was found, the mask tools' settings, and the exports once there is a mask. */
export function mountMaskRack(host: HTMLElement, studio: MaskStudio, part: "found" | "mask" | "saved" | "export", o: { name?: string } = {}): Mounted {
  const l = listeners();
  let last = "";
  const draw = (s: StudioState) => {
    let html = "";
    if (part === "found") {
      html = s.found.length
        ? `<div class="hb-inst"><p class="hb-inst-empty">${s.found.length} found, ${s.found.filter((f) => f.on).length} in the mask</p><div class="hb-toolbar hb-inst-foot"><button type="button" class="hb-btn hb-btn-go" data-op="merge">merge all</button><button type="button" class="hb-btn" data-op="unfind">clear all</button></div><ul class="hb-inst-list">${s.found.map((f, i) => `<li class="hb-inst-row${f.on || s.hover === i ? " is-on" : ""}${f.hidden ? " is-hidden" : ""}" style="--hb-inst-c:${f.colour}"><button type="button" class="hb-inst-pick" data-found="${i}" aria-pressed="${f.on}"><span class="hb-inst-sw"></span><span class="hb-inst-name">${esc(f.label)}</span><span class="hb-inst-score">${Math.min(100, Math.round(f.score * 100))}%</span></button><button type="button" class="hb-inst-act" data-show="${i}" aria-pressed="${!f.hidden}" aria-label="${f.hidden ? "show" : "hide"} ${esc(f.label)}" title="${f.hidden ? "show" : "hide"}">${strokeIcon("eye" as never, { size: 14 })}</button><button type="button" class="hb-inst-act" data-drop="${i}" aria-label="delete ${esc(f.label)}" title="delete">${ICON.trash}</button></li>`).join("")}</ul></div>`
        : `<p class="hb-lay-empty-note">${s.ready ? (studio.hasEverything || studio.canWant ? "find every object at once, or press a thing on the picture." : "press a thing to cut it out.") : "nothing yet. open an image or try the sample."}</p>` +
          (s.ready && (studio.hasEverything || studio.canWant) && !s.busy ? `<button type="button" class="hb-btn hb-btn-go" data-all>find every object</button>` : "");
      html += s.ready ? `<div class="hb-kv"><span class="hb-label">mask keeps</span><span class="hb-readout">${Math.round(s.coverage * 100)}%</span></div>` : "";
    } else if (part === "mask") {
      html =
        `<div class="hb-seg is-toggle" role="group" aria-label="mode">${(["add", "erase"] as const).map((m) => `<button type="button" data-mode="${m}" class="${s.mode === m ? "is-on" : ""}" aria-pressed="${s.mode === m}">${m}<span class="hb-mask-key" aria-hidden="true">x</span></button>`).join("")}</div>` +
        (s.tool === "brush" || s.tool === "eraser" ? `<label class="hb-field"><span class="hb-label">brush, ${s.size} px</span><input class="hb-range" type="range" min="4" max="160" step="2" value="${s.size}" data-size></label>` : "") +
        (s.tool === "wand" || s.tool === "flood" ? `<label class="hb-field"><span class="hb-label">reach, ${s.tolerance}</span><input class="hb-range" type="range" min="0" max="100" step="1" value="${s.tolerance}" data-tol></label>` : "") +
        (s.tool === "wand" ? `<label class="hb-check"><input type="checkbox" data-contig${s.contiguous ? " checked" : ""}><span>touching pixels only</span></label>` : "") +
        (s.coverage > 0 ? `<div class="hb-toolbar"><button type="button" class="hb-btn" data-op="smooth">smooth</button><button type="button" class="hb-btn" data-op="expand">expand</button><button type="button" class="hb-btn" data-op="shrink">shrink</button><button type="button" class="hb-btn" data-op="invert">invert</button><button type="button" class="hb-btn" data-op="clear">clear</button></div>` : "");
    } else if (part === "saved") {
      html =
        (s.coverage > 0 ? `<div class="hb-toolbar"><button type="button" class="hb-btn" data-op="save">save this mask</button></div>` : "") +
        (s.saved.length
          ? `<div class="hb-inst"><ul class="hb-inst-list">${s.saved.map((m) => `<li class="hb-inst-row"><button type="button" class="hb-inst-pick" data-restore="${m.id}"><img class="hb-inst-sw" src="${m.thumb}" alt=""><span class="hb-inst-name">${esc(m.name)}</span><span class="hb-inst-score">${Math.round(m.coverage * 100)}%</span></button><button type="button" class="hb-inst-act" data-forget="${m.id}" aria-label="forget ${esc(m.name)}" title="forget">${ICON.x}</button></li>`).join("")}</ul></div>`
          : `<p class="hb-lay-empty-note">no saved masks. save one to come back to it.</p>`);
    } else {
      html =
        s.coverage > 0
          ? `<div class="hb-toolbar" role="group" aria-label="export"><button type="button" class="hb-btn" data-ex="cutout">cutout png</button><button type="button" class="hb-btn" data-ex="alpha">mask png</button><button type="button" class="hb-btn" data-ex="matte">matte png</button><button type="button" class="hb-btn" data-ex="inverse">inverse png</button></div>`
          : `<p class="hb-lay-empty-note">exports show once there is a mask.</p>`;
    }
    if (html !== last) host.innerHTML = last = html;
  };
  l.on(host, "click", (e) => {
    const t = e.target as Element;
    const f = t.closest<HTMLElement>("[data-found]");
    if (f) return studio.toggleFound(Number(f.dataset.found));
    const m = t.closest<HTMLElement>("[data-mode]");
    if (m) return studio.setMode(m.dataset.mode as MaskMode);
    const show = t.closest<HTMLElement>("[data-show]");
    if (show) return studio.showFound(Number(show.dataset.show), show.getAttribute("aria-pressed") !== "true");
    const drop = t.closest<HTMLElement>("[data-drop]");
    if (drop) return studio.removeFound(Number(drop.dataset.drop));
    const op = t.closest<HTMLElement>("[data-op]")?.dataset.op;
    if (op === "merge") return studio.mergeFound();
    if (op === "unfind") return studio.clearFound();
    if (op === "invert") return studio.invert();
    if (op === "clear") return studio.clear();
    if (op === "smooth") return studio.smooth();
    if (op === "expand") return studio.expand();
    if (op === "shrink") return studio.shrink();
    if (op === "save") return studio.save();
    const restore = t.closest<HTMLElement>("[data-restore]");
    if (restore) return studio.restore(Number(restore.dataset.restore));
    const forget = t.closest<HTMLElement>("[data-forget]");
    if (forget) return studio.forget(Number(forget.dataset.forget));
    const ex = t.closest<HTMLElement>("[data-ex]");
    if (ex) {
      const kind = ex.dataset.ex as MaskOutput | "inverse";
      return void studio.exportAs(kind).then((b) => b && download(`${o.name ?? "mask"}-${kind}.png`, b));
    }
    if (t.closest("[data-all]")) void studio.everything();
  });
  l.on(host, "input", (e) => {
    const i = e.target as HTMLInputElement;
    if (i.dataset.size !== undefined) studio.setSize(Number(i.value));
    if (i.dataset.tol !== undefined) studio.setTolerance(Number(i.value));
    if (i.dataset.contig !== undefined) studio.setContiguous(i.checked);
  });
  l.add(studio.subscribe(draw));
  return { dispose: () => l.off() };
}
