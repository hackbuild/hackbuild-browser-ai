/**
 * The paint over the studio's canvas: the mask alone, the found objects in
 * colour with their boxes and words, or the pointer's preview of a cut.
 * One repaint per animation frame, skipped when nothing it shows changed.
 */

import { maskRgba, parseRgb } from "@virgilvox/hackbuild-ui/vanilla";
import { tintInto } from "./mask-pixels.js";
import type { StudioState, StudioView } from "./mask-types.js";

/** What the overlay shows, read when it repaints. */
export interface OverlayScene {
  width: number;
  height: number;
  hasImage: boolean;
  view: StudioView;
  /** The found object under the pointer, or -1. */
  hover: number;
  /** The click cut the pointer would make, or null. */
  preview: Uint8Array | null;
  found: StudioState["found"];
  /** Changes whenever the mask does. */
  maskKey: string;
  mask(): Uint8Array;
}

/** An overlay on a canvas; `paint` asks for a repaint on the next animation frame. */
export function maskOverlay(over: HTMLCanvasElement, scene: () => OverlayScene): { paint(): void } {
  let painted = "";
  let req = 0;
  const draw = () => {
    req = 0;
    const s = scene();
    const { width: w, height: h, view, hover, preview, found } = s;
    const g = over.getContext("2d");
    if (!g || !w || !h || !s.hasImage) return;
    if (over.width !== w || over.height !== h) {
      over.width = w;
      over.height = h;
    }
    const key = `${view}:${hover}:${preview ? "p" : ""}:${view === "mask" ? s.maskKey : ""}:${found.map((f) => (f.hidden ? 0 : 1)).join("")}`;
    if (view === "composite" && hover < 0 && !preview) {
      if (painted !== "clear") g.clearRect(0, 0, w, h);
      painted = "clear";
      return;
    }
    if (key === painted && view !== "mask") return;
    painted = key;
    if (view === "mask") {
      g.putImageData(new ImageData(maskRgba(s.mask(), "matte"), w, h), 0, 0);
      return;
    }
    const rgba = new Uint8ClampedArray(w * h * 4);
    if (view === "instances") found.forEach((f, i) => !f.hidden && i !== hover && tintInto(rgba, f.mask, parseRgb(f.colour), 150));
    const hot = hover >= 0 ? found[hover] : undefined;
    if (hot) tintInto(rgba, hot.mask, parseRgb(hot.colour), 220);
    else if (preview) tintInto(rgba, preview, [254, 3, 134], 110);
    g.putImageData(new ImageData(rgba, w, h), 0, 0);
    if (view !== "instances") return;
    g.lineWidth = Math.max(1, w / 400);
    g.font = `${Math.max(10, Math.round(w / 60))}px monospace`;
    for (const f of found) {
      if (f.hidden || !f.box) continue;
      g.strokeStyle = f.colour;
      g.fillStyle = f.colour;
      g.strokeRect(f.box.x, f.box.y, f.box.w, f.box.h);
      g.fillText(`${f.label} ${Math.round(f.score * 100)}`, f.box.x + 3, Math.max(12, f.box.y - 4));
    }
  };
  return {
    paint() {
      if (req) return;
      req = typeof requestAnimationFrame === "function" ? requestAnimationFrame(draw) : (draw(), 0);
    },
  };
}
