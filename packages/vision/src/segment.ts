/**
 * Prompted segmentation with one image embedding per image. The encoder
 * runs once per image; every later point or box prompt on that image
 * decodes from the cached embedding, so hover and click prompts stay
 * cheap.
 */

import type { ImageInput, Mask, SegmentOptions, SegmentPrompt, Segmenter } from "./types.js";

/**
 * Least recently used embeddings by image. A key is a string the caller
 * picks (an image hash) or the image object itself. Encodes in flight are
 * shared, so a hover and a click on a fresh image encode once.
 */
export class EmbeddingCache<E = unknown> {
  private readonly m = new Map<unknown, Promise<E>>();
  // each entry's embedding once it resolves, so one still held under any key is never reported as gone
  private readonly got = new WeakMap<Promise<E>, E>();
  hits = 0;
  misses = 0;
  /** `onEvict` gets each embedding that leaves the cache (pushed out, deleted, cleared or replaced), to free it. */
  constructor(
    readonly max = 4,
    private readonly onEvict?: (e: E) => void,
  ) {}
  private out(p: Promise<E> | undefined): void {
    if (p && this.onEvict) {
      const f = this.onEvict;
      p.then((e) => {
        if (!this.holds(e)) f(e);
      }, () => {});
    }
  }
  /** True when the embedding is still in the cache under some key. */
  holds(e: E): boolean {
    for (const q of this.m.values()) if (this.got.get(q) === e) return true;
    return false;
  }
  private keep(p: Promise<E>): Promise<E> {
    p.then((e) => this.got.set(p, e), () => {});
    return p;
  }
  has(key: unknown): boolean {
    return this.m.has(key);
  }
  /** The cached embedding, or undefined; counts nothing. */
  peek(key: unknown): Promise<E> | undefined {
    return this.m.get(key);
  }
  set(key: unknown, v: E | Promise<E>): void {
    const p = this.keep(Promise.resolve(v));
    // a value handed in directly is known now, so a check that runs before the promise settles sees it
    if (!(v instanceof Promise)) this.got.set(p, v);
    const was = this.m.get(key);
    this.m.delete(key);
    this.m.set(key, p);
    if (was !== p) this.out(was);
    while (this.m.size > this.max) {
      const k = this.m.keys().next().value;
      this.out(this.m.get(k));
      this.m.delete(k);
    }
  }
  /** The embedding for `key`, encoding it with `make` on a miss. A failed encode is not kept. */
  getOr(key: unknown, make: () => Promise<E>): Promise<E> {
    const v = this.m.get(key);
    if (v) {
      this.hits++;
      this.m.delete(key);
      this.m.set(key, v);
      return v;
    }
    this.misses++;
    const p = this.keep(make());
    this.set(key, p);
    p.catch(() => {
      if (this.m.get(key) === p) this.m.delete(key);
    });
    return p;
  }
  delete(key: unknown): boolean {
    this.out(this.m.get(key));
    return this.m.delete(key);
  }
  clear(): void {
    for (const p of this.m.values()) this.out(p);
    this.m.clear();
  }
  get size(): number {
    return this.m.size;
  }
}

/** The parts of a prompted segmenter: an image encoder run once per image, a prompt decoder, and the embedding cache. */
export interface PromptSegmenterOptions<E> {
  /** The image encoder: runs once per image. */
  encode(image: ImageInput): Promise<E>;
  /** The prompt decoder: runs per prompt against the cached embedding. */
  decode(embedding: E, prompt: SegmentPrompt, image: ImageInput): Promise<Mask[]>;
  /** Shared cache; a fresh one holding 4 images when omitted. */
  cache?: EmbeddingCache<E>;
  /** Frees an embedding that left the segmenter's own cache, once no decode is reading it. */
  release?(embedding: E): void;
  dispose?(): unknown;
}

/** True when the prompt has a point or a box. */
export function hasPrompt(p?: SegmentPrompt): boolean {
  return !!(p && (p.points?.length || p.box));
}

/** A segmenter from an encoder and a decoder, with the embedding cache on `cache`. Masks come best first, scores clamped to 0 to 1. */
export function promptSegmenter<E>(o: PromptSegmenterOptions<E>): Segmenter & { cache: EmbeddingCache<E> } {
  // an embedding pushed out of the cache while a decode still reads it is freed when that decode ends
  const reading = new Map<E, number>();
  const evicted = new Set<E>();
  const free = (e: E) => {
    if (!o.release) return;
    if (reading.get(e)) evicted.add(e);
    else o.release(e);
  };
  const own = o.cache ?? new EmbeddingCache<E>(4, free);
  const seg: Segmenter & { cache: EmbeddingCache<E> } = {
    cache: own,
    async segment(image, prompt = {}, so: SegmentOptions = {}) {
      if (!hasPrompt(prompt)) throw new Error("a prompt needs at least one point or a box");
      const cache = (so.cache as EmbeddingCache<E> | undefined) ?? own;
      const emb = await cache.getOr(so.key ?? image, () => o.encode(image));
      reading.set(emb, (reading.get(emb) ?? 0) + 1);
      let masks: Mask[];
      try {
        masks = await o.decode(emb, prompt, image);
      } finally {
        const n = (reading.get(emb) ?? 1) - 1;
        if (n > 0) reading.set(emb, n);
        else {
          reading.delete(emb);
          if (evicted.delete(emb) && !own.holds(emb)) o.release?.(emb);
        }
      }
      for (const m of masks) if (m.score !== undefined) m.score = Math.min(1, Math.max(0, m.score));
      return masks.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    },
  };
  seg.dispose = () => {
    // a cache the caller handed in is the caller's to clear
    if (!o.cache) own.clear();
    return o.dispose?.();
  };
  return seg;
}
