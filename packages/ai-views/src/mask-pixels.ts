/**
 * Canvas helpers of the mask studio: tint a mask into pixels, image data to
 * a png, a drawable's pixels for a model, and a small preview of a matte.
 */

import type { MaskPixels } from "@virgilvox/hackbuild-ui/vanilla";

/** Paint `rgb` at `alpha` (0 to 255) where the mask keeps, leaving the other pixels as they are. */
export function tintInto(rgba: Uint8ClampedArray, mask: Uint8Array, rgb: readonly number[], alpha: number): void {
  for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
    if (!mask[i]) continue;
    rgba[j] = rgb[0]!;
    rgba[j + 1] = rgb[1]!;
    rgba[j + 2] = rgb[2]!;
    rgba[j + 3] = alpha;
  }
}

/** ImageData to a png Blob. */
export function pngOf(img: ImageData): Promise<Blob | null> {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")?.putImageData(img, 0, 0);
  return new Promise((ok) => c.toBlob((b) => ok(b), "image/png"));
}

/** Pixels of a drawable, for a model. */
export function pixelsOf(src: CanvasImageSource & { width: number; height: number }): MaskPixels {
  const c = document.createElement("canvas");
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext("2d")!;
  g.drawImage(src, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height);
  return { width: d.width, height: d.height, data: d.data };
}

/** A 48 px wide preview of a matte, as a data url. */
export function thumbOf(img: ImageData): string {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")?.putImageData(img, 0, 0);
  const t = document.createElement("canvas");
  t.width = 48;
  t.height = Math.max(1, Math.round((48 * img.height) / Math.max(1, img.width)));
  t.getContext("2d")?.drawImage(c, 0, 0, t.width, t.height);
  return t.toDataURL("image/png");
}
