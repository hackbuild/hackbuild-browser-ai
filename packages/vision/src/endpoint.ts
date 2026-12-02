/**
 * A vision model on an OpenAI style chat completions endpoint that takes
 * `image_url` parts: llama.cpp's llama-server started with a vision
 * projector (`--mmproj`), Ollama, vLLM or LM Studio. For models too large
 * for a tab, such as Janus-Pro-7B (understanding only), or the larger
 * Gemma 4 and Qwen3.5 builds. The image goes as a data URL; nothing else
 * leaves the page, and the key is sent only in the Authorization header.
 */

import type { Factory } from "@hackbuild/models";
import type { ImageInput, Pixels, Vlm } from "./types.js";

/** Endpoint base (with /v1), model name, optional key and fetch, and the default answer length. */
export interface EndpointVlmOptions {
  /** For example http://localhost:11434/v1 (Ollama) or http://localhost:8080/v1 (llama-server). */
  base: string;
  /** The endpoint's model name, such as gemma4:e4b. */
  model: string;
  /** Sent as a bearer token; never logged. */
  apiKey?: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  /** Default 128. */
  maxTokens?: number;
  /** Turns an image input into a data or http URL; default {@link imageUrl}. */
  toUrl?: (image: ImageInput) => Promise<string>;
}

const isPixels = (x: unknown): x is Pixels =>
  !!x && typeof x === "object" && typeof (x as Pixels).width === "number" && typeof (x as Pixels).height === "number" && !!(x as Pixels).data;

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * An image input as a URL an endpoint can read: a string passes through
 * (data or http URL), a Blob becomes a data URL, and pixels, canvases,
 * video frames and bitmaps are drawn and encoded as JPEG.
 */
export async function imageUrl(image: ImageInput): Promise<string> {
  if (typeof image === "string") return image;
  if (typeof Blob !== "undefined" && image instanceof Blob) return `data:${image.type || "image/png"};base64,${base64(new Uint8Array(await image.arrayBuffer()))}`;
  const src = image as { width?: number; height?: number; videoWidth?: number; videoHeight?: number; displayWidth?: number; displayHeight?: number };
  const w = src.videoWidth || src.displayWidth || src.width || 0;
  const h = src.videoHeight || src.displayHeight || src.height || 0;
  if (!w || !h || typeof OffscreenCanvas === "undefined") throw new Error("vision endpoint: pass a url, a blob, pixels or something a canvas can draw");
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext("2d")!;
  if (isPixels(image)) g.putImageData(new ImageData(new Uint8ClampedArray(image.data), w, h), 0, 0);
  else g.drawImage(image as CanvasImageSource, 0, 0, w, h);
  return imageUrl(await c.convertToBlob({ type: "image/jpeg", quality: 0.85 }));
}

/** The chat completions body for one image and one question. */
export function endpointBody(model: string, url: string, question: string, maxTokens: number): Record<string, unknown> {
  return {
    model,
    stream: false,
    max_tokens: maxTokens,
    messages: [{ role: "user", content: [{ type: "text", text: question }, { type: "image_url", image_url: { url } }] }],
  };
}

/** A {@link Vlm} that asks the endpoint's model about each image. */
export function endpointVlm(o: EndpointVlmOptions): Vlm {
  const f = o.fetch ?? globalThis.fetch.bind(globalThis);
  const url = o.base.replace(/\/+$/, "") + "/chat/completions";
  return {
    async ask(image, question, opts = {}) {
      const body = endpointBody(o.model, await (o.toUrl ?? imageUrl)(image), question ?? "Describe this image in one sentence.", opts.maxTokens ?? o.maxTokens ?? 128);
      const headers: Record<string, string> = { "content-type": "application/json", ...o.headers };
      if (o.apiKey) headers.authorization = `Bearer ${o.apiKey}`;
      const res = await f(url, { method: "POST", headers, body: JSON.stringify(body), ...(opts.signal ? { signal: opts.signal } : {}) });
      if (!res.ok) {
        // a proxy may echo the request: the key never reaches the message
        const text = (await res.text()).slice(0, 200);
        throw new Error(`vision endpoint ${res.status}: ${o.apiKey ? text.split(o.apiKey).join("[key]") : text}`);
      }
      const j = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
      const c = j.choices?.[0]?.message?.content;
      return (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => (p as { text?: string }).text ?? "").join("") : "").trim();
    },
  };
}

/**
 * The hub factory for remote vision records (`provider: "remote"`): each
 * record's `source.modelId` names the endpoint's model. A hub has one
 * factory per provider, so a hub that also runs remote chat passes that
 * factory as `others`, and records that are not vision go to it. Register
 * with `hub.provide("remote", endpointVisionProvider({ base, others }))`.
 */
export function endpointVisionProvider(o: Omit<EndpointVlmOptions, "model"> & { others?: Factory }): Factory<unknown> {
  const { others, ...vlm } = o;
  return async (ctx) => {
    if (ctx.record.provides.some((c) => c === "vision.ask" || c === "vision.caption")) return endpointVlm({ ...vlm, model: ctx.record.source.modelId ?? ctx.record.id });
    if (others) return others(ctx);
    throw new Error(`${ctx.record.id}: the vision endpoint runs vision records; pass others for the rest`);
  };
}
