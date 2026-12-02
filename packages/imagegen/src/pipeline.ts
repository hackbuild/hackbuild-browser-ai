/**
 * SD-Turbo text to image on onnxruntime-web: CLIP token ids into the text
 * encoder, the Euler loop over the UNet, the latent divided by 0.18215
 * into the VAE decoder, and the [-1, 1] NCHW output to RGBA. The caller
 * brings the ort module, the three sessions (weights through
 * @hackbuild/weights) and a tokenizer; the hub's run() wraps each graph
 * call so the gpu lock and frame budget apply.
 */

import { floatsOf } from "./half.js";
import { euler, eulerPlan, gaussian, mulberry32, type Rng, type Spacing } from "./schedule.js";

/** The part of the onnxruntime-web module {@link generate} calls: the Tensor constructor. */
export interface OrtLike {
  Tensor: new (type: string, data: Float32Array | Int32Array | BigInt64Array, dims: number[]) => unknown;
}
/** The part of an onnxruntime-web InferenceSession {@link generate} calls: `run` with named feeds. */
export interface SessionLike {
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number>; dims?: readonly number[] }>>;
}

/** The three graphs of a Stable Diffusion export: text encoder, UNet and VAE decoder. */
export interface Sessions {
  textEncoder: SessionLike;
  unet: SessionLike;
  vaeDecoder: SessionLike;
}

/** Prompt to CLIP ids, padded or cut to 77 (transformers.js AutoTokenizer for Xenova/clip-vit-base-patch16 fits). */
export type ClipTokenize = (prompt: string) => Promise<ArrayLike<number>> | ArrayLike<number>;

/** A {@link generate} request: prompt, steps, seed, size, guidance, spacing, abort signal, the graph call wrapper and a step callback. */
export interface GenerateOptions {
  prompt: string;
  /** Used only when guidance is above 1; the empty prompt when absent. */
  negative?: string;
  /**
   * Classifier free guidance scale. Above 1 the UNet runs twice a step,
   * on the negative and on the prompt, and the noise is
   * uncond + guidance * (cond - uncond). SD-Turbo takes none (default 1).
   */
  guidance?: number;
  /** Timestep spacing: "trailing" for SD-Turbo (default), "leading" for SD 1.5. */
  spacing?: Spacing;
  /** Token id the prompt is padded with after its end token, to 77. Default the end token itself, as CLIP ViT-L pads (SD 1.5); SD-Turbo's tokenizer pads with 0, the exclamation mark token. */
  pad?: number;
  /** SD-Turbo is distilled for 1 to 4 steps. Default 1, at most 50. */
  steps?: number;
  seed?: number;
  /** Replaces the seeded noise source. */
  rng?: Rng;
  /** Output side in pixels, a multiple of 8. Default 512. */
  size?: number;
  signal?: AbortSignal;
  /** Wraps each graph call, e.g. (fn) => hub.run(loaded, () => fn(), { frameBudgetMs: 12 }). */
  run?: <T>(fn: () => Promise<T>) => Promise<T>;
  onStep?: (p: { stage: "text" | "denoise" | "decode"; step: number; steps: number; ms: number }) => void;
  now?: () => number;
}

/** A generated image: RGBA pixels, its size, the seed used and the milliseconds spent in each stage. */
export interface Generated {
  width: number;
  height: number;
  /** RGBA, ready for new ImageData(rgba, width, height). */
  rgba: Uint8ClampedArray;
  seed: number;
  /** False when the model samples with its own random numbers (Janus): `seed` is 0 then and repeats nothing. */
  seeded?: boolean;
  ms: { text: number; unet: number; vae: number };
}

/** The latent scale of the Stable Diffusion VAE; the final latent is divided by it before decoding. */
export const VAE_SCALE = 0.18215;

/** NCHW floats in [-1, 1] to RGBA bytes. */
export function toRgba(nchw: ArrayLike<number>, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const plane = w * h;
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(((nchw[c * plane + i]! + 1) / 2) * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** CLIP token ids padded or cut to `n` (77), padded with `pad` or the last id. */
export function padIds(ids: ArrayLike<number>, n = 77, pad?: number): Int32Array {
  const out = new Int32Array(n);
  const last = ids.length ? ids[ids.length - 1]! : 0;
  out.fill(pad ?? last);
  for (let i = 0; i < Math.min(n, ids.length); i++) out[i] = ids[i]!;
  return out;
}

/** Text to image: encode the prompt, run the seeded Euler loop over the UNet, decode the latent with the VAE and return RGBA. Throws when `size` is not a multiple of 8. */
export async function generate(ort: OrtLike, s: Sessions, tokenize: ClipTokenize, o: GenerateOptions): Promise<Generated> {
  const now = o.now ?? (() => (globalThis.performance ? performance.now() : Date.now()));
  const run = o.run ?? (<T>(fn: () => Promise<T>) => fn());
  const steps = Math.max(1, Math.min(50, o.steps ?? 1));
  const guidance = o.guidance ?? 1;
  const cfg = guidance > 1;
  const seed = (o.seed ?? 0) >>> 0;
  const size = o.size ?? 512;
  if (size % 8) throw new Error("size must be a multiple of 8");
  const lw = size / 8;
  const n = 4 * lw * lw;
  const ms = { text: 0, unet: 0, vae: 0 };

  let t = now();
  const encode = async (text: string) => {
    const ids = padIds(await tokenize(text.length ? text : " "), 77, o.pad);
    const te = await run(() => s.textEncoder.run({ input_ids: new ort.Tensor("int32", ids, [1, 77]) }));
    const hidden = te.last_hidden_state ?? Object.values(te)[0]!;
    return new ort.Tensor("float32", floatsOf(hidden), [...(hidden.dims ?? [1, 77, hidden.data.length / 77])]);
  };
  const hiddenTensor = await encode(o.prompt);
  const uncondTensor = cfg ? await encode(o.negative ?? "") : null;
  ms.text = now() - t;
  o.onStep?.({ stage: "text", step: 0, steps, ms: ms.text });

  const plan = eulerPlan(steps, o.spacing);
  const randn = gaussian(o.rng ?? mulberry32(seed));
  const latent = new Float32Array(n);
  // diffusers scales the first noise by sigma for trailing spacing and by sqrt(sigma^2 + 1) for leading
  const s0 = plan.sigmas[0]!;
  const init = o.spacing === "leading" ? Math.sqrt(s0 * s0 + 1) : s0;
  for (let i = 0; i < n; i++) latent[i] = randn() * init;

  const final = await euler(
    latent,
    plan,
    async (scaled, timestep, step) => {
      const t0 = now();
      const unet = async (h: unknown) => {
        const u = await run(() =>
          s.unet.run({
            sample: new ort.Tensor("float32", scaled, [1, 4, lw, lw]),
            timestep: new ort.Tensor("int64", BigInt64Array.from([BigInt(timestep)]), [1]),
            encoder_hidden_states: h,
          }),
        );
        return floatsOf(u.out_sample ?? Object.values(u)[0]!);
      };
      const c = await unet(hiddenTensor);
      let e: ArrayLike<number> = c;
      if (uncondTensor) {
        // one sample per call, so exports fixed at batch 1 still run
        const u = await unet(uncondTensor);
        const g = new Float32Array(c.length);
        for (let i = 0; i < g.length; i++) g[i] = u[i]! + guidance * (c[i]! - u[i]!);
        e = g;
      }
      const d = now() - t0;
      ms.unet += d;
      o.onStep?.({ stage: "denoise", step: step + 1, steps, ms: d });
      return e;
    },
    o.signal,
  );

  t = now();
  const vin = new Float32Array(n);
  for (let i = 0; i < n; i++) vin[i] = final[i]! / VAE_SCALE;
  const v = await run(() => s.vaeDecoder.run({ latent_sample: new ort.Tensor("float32", vin, [1, 4, lw, lw]) }));
  ms.vae = now() - t;
  o.onStep?.({ stage: "decode", step: steps, steps, ms: ms.vae });
  return { width: size, height: size, rgba: toRgba(floatsOf(v.sample ?? Object.values(v)[0]!), size, size), seed, ms };
}
