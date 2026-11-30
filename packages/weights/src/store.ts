/**
 * One weight store over OPFS, Cache Storage, IndexedDB parts and memory:
 * the first backend that opens, one download per key across calls and
 * across pages (Web Locks), the rows a page lists, the licence line once
 * per model, the storage estimate and persistence. Each download itself is
 * resumable, in parts of `partBytes` (default 128 MB); see download.ts.
 */

import { cacheBackend, idbBackend, memoryBackend, opfsBackend, type Backend, type BackendName, type Meta } from "./backends.js";
import { Sha256 } from "./sha256.js";
import { assemble, download as fetchParts, type Downloader } from "./download.js";
import { WeightError, type DownloadRow, type Estimate, type GetOptions, type LocksLike, type Progress, type StoreOptions, type WeightRef, type WeightStore } from "./types.js";

export { WeightError, type WeightRef, type Progress, type GetOptions, type StoreOptions, type Estimate, type WeightStore, type DownloadRow, type LocksLike } from "./types.js";

function pickBackends(opts: StoreOptions): Backend[] {
  const spec = opts.backends ?? "auto";
  const onFile = (opts.protocol ?? (globalThis as { location?: { protocol?: string } }).location?.protocol) === "file:";
  const g = globalThis as { navigator?: { storage?: { getDirectory?: unknown } }; caches?: unknown; indexedDB?: unknown };
  const names: readonly (BackendName | Backend)[] =
    spec === "auto"
      ? ([
          !onFile && typeof g.navigator?.storage?.getDirectory === "function" ? "opfs" : null,
          g.indexedDB ? "idb" : null,
          !onFile && g.caches ? "cache" : null,
          "memory",
        ].filter(Boolean) as BackendName[])
      : spec;
  return names.map((n) =>
    typeof n !== "string" ? n : n === "opfs" ? opfsBackend() : n === "idb" ? idbBackend() : n === "cache" ? cacheBackend() : memoryBackend(),
  );
}

/**
 * Open a store. The first backend whose meta read works is used; a backend
 * that throws on open (OPFS on file://, a blocked IndexedDB) is skipped.
 */
export async function openWeightStore(opts: StoreOptions = {}): Promise<WeightStore> {
  const partBytes = opts.partBytes ?? 128 * 1024 * 1024;
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const notice = opts.onNotice;
  const now = opts.now ?? (() => Date.now());
  let backend: Backend | null = null;
  for (const b of pickBackends(opts)) {
    try {
      await b.getMeta("__probe__");
      backend = b;
      break;
    } catch {
      /* next backend */
    }
  }
  if (!backend) backend = memoryBackend();
  const be = backend;
  const noticed = new Set<string>();
  interface Flight {
    p: Promise<Blob>;
    ac: AbortController;
    waiters: number;
    progress: Set<(p: Progress) => void>;
    row: DownloadRow;
  }
  const inflight = new Map<string, Flight>();
  const rowFns = new Set<(rows: DownloadRow[]) => void>();
  const rows = () => [...inflight.values()].filter((f) => !f.ac.signal.aborted).map((f) => ({ ...f.row, waiters: f.waiters }));
  const tell = () => {
    if (!rowFns.size) return;
    const r = rows();
    for (const fn of rowFns) fn(r);
  };
  const g = globalThis as { navigator?: { locks?: LocksLike; storage?: { persist?: () => Promise<boolean>; persisted?: () => Promise<boolean> } } };
  const locks = opts.locks === false ? null : (opts.locks ?? g.navigator?.locks ?? null);
  /** Run one download under the origin wide lock for its key, when Web Locks exist. */
  const locked = <T>(key: string, signal: AbortSignal, fn: () => Promise<T>): Promise<T> => {
    if (!locks) return fn();
    return locks.request(`hackbuild-weights:${key}`, { signal }, fn).catch((e: unknown) => {
      if (signal.aborted && !(e instanceof WeightError)) throw new WeightError("abort", `download of ${key} aborted while another page held it`);
      throw e;
    });
  };
  const onceMap = new Map<string, Promise<Uint8Array>>();

  const tellLicence = (key: string, licence: string) => {
    const model = modelOf(key);
    if (noticed.has(model)) return;
    noticed.add(model);
    const first = firstInSession(model);
    const line = `weights ${model}: licence ${licence}. the weights are not part of this library.`;
    if (notice) notice(line);
    else if (first) console.info(line);
  };

  const estimate = async (): Promise<Estimate> => {
    const fn =
      opts.estimate ??
      (() => (globalThis as { navigator?: { storage?: { estimate?: () => Promise<{ usage?: number; quota?: number }> } } }).navigator?.storage?.estimate?.() ?? Promise.resolve({}));
    let e: { usage?: number; quota?: number } = {};
    try {
      e = (await fn()) ?? {};
    } catch {
      /* unknown */
    }
    const used = typeof e.usage === "number" ? e.usage : null;
    const quota = typeof e.quota === "number" ? e.quota : null;
    return { used, quota, fits: (bytes) => quota === null || quota - (used ?? 0) >= 1.2 * bytes };
  };

  const downloader: Downloader = { backend: be, partBytes, fetch: doFetch, now, estimate };

  const store: WeightStore = {
    backend: be,
    get(ref, o = {}) {
      const key = ref.key ?? ref.url;
      tellLicence(key, ref.licence);
      // one fetch per key; it runs on its own controller, aborts only when
      // every waiter has aborted, and sends progress to every waiter
      let f = inflight.get(key);
      // a flight whose waiters all aborted is winding down; a new caller
      // starts a fresh download once it has settled and kept its parts
      if (!f || f.ac.signal.aborted) {
        const before = f ? f.p.then(() => undefined, () => undefined) : Promise.resolve();
        const ac = new AbortController();
        const progress = new Set<(p: Progress) => void>();
        const row: DownloadRow = { key, url: ref.url, loaded: 0, total: null, fraction: null, waiters: 0 };
        const dl: GetOptions = {
          signal: ac.signal,
          onProgress: (x) => {
            row.loaded = x.loaded;
            row.total = x.total;
            row.fraction = x.fraction;
            progress.forEach((cb) => cb(x));
            tell();
          },
        };
        if (o.resume !== undefined) dl.resume = o.resume;
        const flight: Flight = { p: null as unknown as Promise<Blob>, ac, waiters: 0, progress, row };
        flight.p = before
          .then(() => locked(key, ac.signal, () => fetchParts(downloader, ref, key, dl)))
          .finally(() => {
            if (inflight.get(key) === flight) inflight.delete(key);
            tell();
          });
        f = flight;
        inflight.set(key, f);
      }
      const fl = f;
      fl.waiters++;
      if (o.onProgress) fl.progress.add(o.onProgress);
      tell();
      return new Promise<Blob>((resolve, reject) => {
        let settled = false;
        const leave = () => {
          settled = true;
          o.signal?.removeEventListener("abort", onAbort);
          if (o.onProgress) fl.progress.delete(o.onProgress);
          fl.waiters--;
        };
        const onAbort = () => {
          if (settled) return;
          leave();
          if (fl.waiters <= 0) fl.ac.abort();
          reject(new WeightError("abort", `download of ${key} aborted; parts kept for resume`));
        };
        if (o.signal?.aborted) return onAbort();
        o.signal?.addEventListener("abort", onAbort, { once: true });
        fl.p.then(
          (b) => {
            if (settled) return;
            leave();
            resolve(b);
          },
          (e: unknown) => {
            if (settled) return;
            leave();
            reject(e);
          },
        );
      });
    },
    once(ref, o = {}) {
      const key = ref.key ?? ref.url;
      let p = onceMap.get(key);
      if (!p) {
        p = store.get(ref, o).then(async (b) => new Uint8Array(await b.arrayBuffer()));
        p.catch(() => onceMap.delete(key));
        onceMap.set(key, p);
      }
      return p;
    },
    release(key) {
      onceMap.delete(key);
    },
    async put(ref, data) {
      const key = ref.key;
      tellLicence(key, ref.licence);
      const blob = data instanceof Blob ? data : new Blob([data as BlobPart]);
      const hash = new Sha256();
      await be.remove(key);
      const meta: Meta = { key, url: ref.url ?? null, licence: ref.licence, total: blob.size, parts: [], complete: false, etag: null, lastModified: null, sha256: null, updated: now() };
      for (let off = 0, n = 0; off < blob.size || (blob.size === 0 && n === 0); off += partBytes, n++) {
        const part = blob.slice(off, off + partBytes);
        hash.update(new Uint8Array(await part.arrayBuffer()));
        if (part.size) {
          await be.putPart(key, n, part);
          meta.parts.push(part.size);
        }
        if (blob.size === 0) break;
      }
      const digest = hash.digestHex();
      if (ref.sha256 && digest !== ref.sha256.toLowerCase()) {
        await be.remove(key);
        throw new WeightError("sha256", `sha256 of ${key} is ${digest}, expected ${ref.sha256.toLowerCase()}`);
      }
      meta.sha256 = digest;
      meta.complete = true;
      await be.putMeta(meta);
      return (await assemble(be, meta))!;
    },
    async has(key) {
      return (await be.getMeta(key))?.complete === true;
    },
    meta: (key) => be.getMeta(key),
    async evict(key) {
      onceMap.delete(key);
      await be.remove(key);
    },
    keys: () => be.keys(),
    estimate,
    downloads: rows,
    onDownloads(fn) {
      rowFns.add(fn);
      return () => rowFns.delete(fn);
    },
    cancel(key) {
      const f = inflight.get(key);
      if (!f || f.ac.signal.aborted) return false;
      f.ac.abort();
      tell();
      return true;
    },
    async persist() {
      const fn = opts.persist ?? g.navigator?.storage?.persist?.bind(g.navigator.storage);
      if (!fn) return false;
      try {
        return (await fn()) === true;
      } catch {
        return false;
      }
    },
    async persisted() {
      const fn = opts.persisted ?? g.navigator?.storage?.persisted?.bind(g.navigator.storage);
      if (!fn) return null;
      try {
        return (await fn()) === true;
      } catch {
        return null;
      }
    },
  };
  return store;
}

const HF_REPO = /^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\//;
/** The model a weight key belongs to: its Hugging Face repo, the folder of any other URL, or a non URL key as is. */
export function modelOf(key: string): string {
  const m = HF_REPO.exec(key);
  if (m) return m[1]!;
  if (!/^https?:\/\//.test(key)) return key;
  const cut = key.split("?")[0]!.lastIndexOf("/");
  return cut > 0 ? key.slice(0, cut) : key;
}

const SEEN = Symbol.for("hackbuild.licence.seen");
/** True the first time a model is named in this page session; shared by every hackbuild package through a global symbol. */
export function firstInSession(model: string): boolean {
  const g = globalThis as unknown as Record<symbol, Set<string> | undefined>;
  const seen = (g[SEEN] ??= new Set<string>());
  if (seen.has(model)) return false;
  seen.add(model);
  return true;
}
