/**
 * The studio's zoom by hand and its page keys. Two fingers pinch the zoom,
 * ctrl and the wheel (a trackpad pinch) do the same. The keys open, export,
 * undo, invert, clear and zoom; they listen on the document, so they come
 * before a page's window keys, and typing in a field is left alone.
 */

import type { listeners } from "./dom.js";

type Listeners = ReturnType<typeof listeners>;

/** Pinch and ctrl wheel zoom on the well around the canvas. */
export function pinchZoom(l: Listeners, well: HTMLElement, z: { zoom(): number; zoomTo(z: number): void; cancel(): void; ready(): boolean }): void {
  const touches = new Map<number, { x: number; y: number }>();
  let pinch: { d: number; z: number } | null = null;
  const spread = () => {
    const [a, b] = [...touches.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  l.on(well, "pointerdown", (e) => {
    const pe = e as PointerEvent;
    if (pe.pointerType !== "touch") return;
    touches.set(pe.pointerId, { x: pe.clientX, y: pe.clientY });
    if (touches.size === 2) {
      z.cancel();
      pinch = { d: spread() || 1, z: z.zoom() };
    }
  });
  l.on(well, "pointermove", (e) => {
    const pe = e as PointerEvent;
    if (!touches.has(pe.pointerId)) return;
    touches.set(pe.pointerId, { x: pe.clientX, y: pe.clientY });
    if (pinch && touches.size === 2) z.zoomTo(pinch.z * (spread() / pinch.d));
  });
  const lift = (e: Event) => {
    touches.delete((e as PointerEvent).pointerId);
    if (touches.size < 2) pinch = null;
  };
  l.on(well, "pointerup", lift);
  l.on(well, "pointercancel", lift);
  l.on(well, "wheel", (e) => {
    const we = e as WheelEvent;
    if (!we.ctrlKey || !z.ready()) return;
    we.preventDefault();
    z.zoomTo(z.zoom() * Math.exp(-we.deltaY / 200));
  });
}

/** What the page keys do. */
export interface StudioKeys {
  ready(): boolean;
  open(): void;
  undo(): void;
  redo(): void;
  invert(): void;
  clear(): void;
  /** ctrl s saves the matte, ctrl shift s the cutout. */
  save(kind: "matte" | "cutout"): void;
  zoom(dir: 1 | -1 | 0): void;
}

/** The page keys of a studio, on the document. */
export function studioKeys(l: Listeners, k: StudioKeys): void {
  l.on(document, "keydown", (e) => {
    const ke = e as KeyboardEvent;
    if (ke.defaultPrevented || (ke.target as HTMLElement).closest?.("input,textarea,select,[contenteditable]")) return;
    const key = ke.key.toLowerCase();
    const cmd = ke.ctrlKey || ke.metaKey;
    if (cmd && key === "o") return ke.preventDefault(), k.open();
    if (!k.ready()) return;
    // the canvas takes undo itself while focused; anywhere else on the page it lands here
    if (cmd && (key === "z" || key === "y")) return ke.preventDefault(), key === "y" || ke.shiftKey ? k.redo() : k.undo();
    if (cmd && key === "s") return ke.preventDefault(), k.save(ke.shiftKey ? "cutout" : "matte");
    if (cmd && key === "i") return ke.preventDefault(), k.invert();
    if (cmd) return;
    if (key === "delete") return ke.preventDefault(), k.clear();
    if (key === "+" || key === "=") return k.zoom(1);
    if (key === "-") return k.zoom(-1);
    if (key === "0") return k.zoom(0);
  });
}
