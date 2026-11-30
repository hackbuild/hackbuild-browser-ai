/**
 * One resumable download into a backend. A download is written as parts of
 * `partBytes` with a meta record updated after each part. An interrupted
 * download keeps what it has; the next asks the server for the rest with a
 * Range request guarded by If-Range, and starts over when the server
 * answers 200 instead of 206 or when the 206 carries a different ETag or
 * Last-Modified than the stored parts. The SHA-256 is computed as the
 * bytes stream in, and checked when the reference carries one.
 */

import type { Backend, Meta } from "./backends.js";
import { Sha256 } from "./sha256.js";
import { WeightError, type Estimate, type GetOptions, type WeightRef } from "./types.js";

/** What a download needs from its store. */
export interface Downloader {
  backend: Backend;
  partBytes: number;
  fetch: typeof fetch;
  now: () => number;
  estimate: () => Promise<Estimate>;
}

function parseContentRange(h: string | null): { start: number; total: number | null } | null {
  const m = h && /bytes\s+(\d+)-\d+\/(\d+|\*)/i.exec(h);
  if (!m) return null;
  return { start: Number(m[1]), total: m[2] === "*" ? null : Number(m[2]) };
}

const bareTag = (t: string | null): string | null => (t ? t.replace(/^W\//, "").replace(/^"|"$/g, "") : null);

/**
 * True when a 206 comes from the file the stored parts came from: its ETag,
 * or else its Last-Modified, equals the stored one. With neither validator
 * on both sides the splice is allowed only when a known SHA-256 will check
 * the result.
 */
function sameFile(meta: Meta, res: Response, hashKnown: boolean): boolean {
  const tag = bareTag(res.headers.get("etag"));
  if (meta.etag && tag) return bareTag(meta.etag) === tag;
  const lm = res.headers.get("last-modified");
  if (meta.lastModified && lm) return meta.lastModified === lm;
  return hashKnown;
}

export async function assemble(b: Backend, meta: Meta): Promise<Blob | null> {
  const parts: Blob[] = [];
  for (let n = 0; n < meta.parts.length; n++) {
    const p = await b.getPart(meta.key, n);
    if (!p || p.size !== meta.parts[n]) return null;
    parts.push(p);
  }
  return new Blob(parts);
}

export async function download(d: Downloader, ref: WeightRef, key: string, o: GetOptions): Promise<Blob> {
  const { backend: be, partBytes, fetch: doFetch, now, estimate } = d;
  let meta = await be.getMeta(key);
  if (meta?.complete) {
    const blob = await assemble(be, meta);
    if (blob && (!ref.sha256 || meta.sha256 === ref.sha256.toLowerCase())) return blob;
    await be.remove(key);
    meta = null;
  }
  const resume = o.resume !== false;
  if (meta && (!resume || meta.url !== ref.url)) {
    await be.remove(key);
    meta = null;
  }
  const hash = new Sha256();
  let offset = 0;
  if (meta && meta.parts.length) {
    for (let n = 0; n < meta.parts.length; n++) {
      const p = await be.getPart(key, n);
      if (!p || p.size !== meta.parts[n]) {
        meta.parts = meta.parts.slice(0, n);
        break;
      }
      hash.update(new Uint8Array(await p.arrayBuffer()));
      offset += p.size;
      o.onProgress?.({ key, loaded: offset, total: meta.total, fraction: meta.total ? offset / meta.total : null, resuming: true });
    }
  }
  if (!meta) {
    meta = { key, url: ref.url, licence: ref.licence, total: null, parts: [], complete: false, etag: null, lastModified: null, sha256: null, updated: now() };
  }

  const headers: Record<string, string> = {};
  if (offset > 0) {
    headers["range"] = `bytes=${offset}-`;
    const validator = meta.etag ?? meta.lastModified;
    if (validator) headers["if-range"] = validator;
  }
  const init: RequestInit = { headers };
  if (o.signal) init.signal = o.signal;
  let res: Response;
  try {
    res = await doFetch(ref.url, init);
  } catch (e) {
    if (o.signal?.aborted) throw new WeightError("abort", `download of ${key} aborted`);
    throw new WeightError("http", `fetch ${ref.url} failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (offset > 0 && res.status === 416 && meta.total !== null && offset >= meta.total) {
    // the stored parts already hold the whole file
  } else if (offset > 0 && res.status === 416 && meta.total === null) {
    // no length was ever sent and the server has nothing past the stored bytes
    meta.total = offset;
  } else if (offset > 0 && res.status === 206 && !sameFile(meta, res, !!ref.sha256)) {
    // Hugging Face's CDN answers 206 even to a stale If-Range, so the
    // validator on the 206 is compared here; a changed file starts over
    await res.body?.cancel().catch(() => undefined);
    await be.remove(key);
    return download(d, ref, key, { ...o, resume: false });
  } else if (offset > 0 && res.status === 206) {
    const cr = parseContentRange(res.headers.get("content-range"));
    if (!cr || cr.start !== offset) throw new WeightError("range", `server resumed ${key} at ${cr?.start ?? "unknown"}, expected ${offset}`);
    if (cr.total !== null) meta.total = cr.total;
  } else if (res.ok) {
    if (offset > 0) {
      // the server ignored the Range or the file changed: start over
      await res.body?.cancel().catch(() => undefined);
      await be.remove(key);
      return download(d, ref, key, { ...o, resume: false });
    }
    const len = res.headers.get("content-length");
    meta.total = len !== null && /^\d+$/.test(len) && !res.headers.get("content-encoding") ? Number(len) : null;
  } else {
    throw new WeightError("http", `http ${res.status} for ${ref.url}`);
  }
  meta.etag = res.headers.get("etag") ?? meta.etag;
  meta.lastModified = res.headers.get("last-modified") ?? meta.lastModified;
  meta.updated = now();
  await be.putMeta(meta);

  if (meta.total !== null && offset === 0) {
    const est = await estimate();
    if (!est.fits(meta.total)) {
      throw new WeightError("quota", `not enough storage for ${key}: needs ${meta.total} bytes plus a 20 percent margin, ${(est.quota ?? 0) - (est.used ?? 0)} free`);
    }
  }

  let cur: Uint8Array[] = [];
  let curBytes = 0;
  let loaded = offset;
  const flush = async () => {
    if (!curBytes) return;
    const n = meta!.parts.length;
    await be.putPart(key, n, new Blob(cur as BlobPart[]));
    meta!.parts.push(curBytes);
    meta!.updated = now();
    await be.putMeta(meta!);
    cur = [];
    curBytes = 0;
  };
  if (res.status !== 416 && res.body) {
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (o.signal?.aborted) throw new Error("aborted");
        hash.update(value);
        loaded += value.byteLength;
        // split at part boundaries so every part but the last is exactly partBytes
        let rest = value;
        while (rest.byteLength) {
          const take = Math.min(rest.byteLength, partBytes - curBytes);
          cur.push(rest.subarray(0, take));
          curBytes += take;
          rest = rest.subarray(take);
          if (curBytes >= partBytes) await flush();
        }
        o.onProgress?.({ key, loaded, total: meta.total, fraction: meta.total ? Math.min(1, loaded / meta.total) : null, resuming: false });
      }
    } catch (e) {
      await flush().catch(() => undefined);
      if (o.signal?.aborted) throw new WeightError("abort", `download of ${key} aborted at ${loaded} bytes; parts kept for resume`);
      throw new WeightError("http", `download of ${key} broke at ${loaded} bytes, parts kept for resume: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  await flush();
  if (meta.total !== null && loaded !== meta.total) {
    throw new WeightError("http", `download of ${key} ended at ${loaded} of ${meta.total} bytes; parts kept for resume`);
  }
  const digest = hash.digestHex();
  if (ref.sha256 && digest !== ref.sha256.toLowerCase()) {
    await be.remove(key);
    throw new WeightError("sha256", `sha256 of ${key} is ${digest}, expected ${ref.sha256.toLowerCase()}; the parts were removed`);
  }
  meta.total = loaded;
  meta.sha256 = digest;
  meta.complete = true;
  meta.updated = now();
  await be.putMeta(meta);
  const blob = await assemble(be, meta);
  if (!blob) throw new WeightError("http", `parts of ${key} went missing after the download`);
  return blob;
}
