/**
 * Freeing runtime tensors once they are read. A transformers.js or
 * onnxruntime tensor holds its data in the runtime (on the gpu under
 * webgpu) until it is disposed, so a page that captions, segments or
 * detects in a loop would keep every frame's tensors until the garbage
 * collector gets to them, if it frees runtime memory at all.
 */

type Disposable = { dispose(): unknown; dims: unknown };

const isTensor = (v: unknown): v is Disposable =>
  !!v && typeof v === "object" && typeof (v as { dispose?: unknown }).dispose === "function" && Array.isArray((v as { dims?: unknown }).dims);

/**
 * Disposes every tensor among the values: a tensor itself, tensors in an
 * array, and tensors among the values of a plain record (a processor's or
 * a session's output), two levels deep. Anything else is left alone, and a
 * dispose that throws (already freed) is ignored.
 * @internal
 */
export function release(...values: unknown[]): void {
  const seen = new Set<unknown>();
  const walk = (v: unknown, depth: number): void => {
    if (!v || typeof v !== "object" || seen.has(v) || depth > 2) return;
    seen.add(v);
    if (isTensor(v)) {
      try {
        v.dispose();
      } catch {
        // freed before
      }
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    if (Object.getPrototypeOf(v) === Object.prototype) for (const x of Object.values(v)) walk(x, depth + 1);
  };
  for (const v of values) walk(v, 0);
}
