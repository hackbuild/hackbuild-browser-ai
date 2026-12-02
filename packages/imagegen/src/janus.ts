/**
 * Janus-Pro text to image through transformers.js (`MultiModalityCausalLM`
 * and its `generate_images`, 3.1.0 and later). The prompt format, the
 * `text_to_image` chat template and the token count follow the model card's
 * published usage (onnx-community/Janus-Pro-1B-ONNX). It draws 384 pixel
 * images token by token; transformers.js samples with its own random
 * numbers, so a seed does not repeat a picture.
 */

import type { ModelRecord } from "@hackbuild/models";
import type { Generated } from "./pipeline.js";

/** The parts of a transformers.js load context the Janus loader reads (the devices provider passes more). */
export interface JanusLoadContext {
  tjs: Record<string, unknown>;
  record: ModelRecord;
  options: Record<string, unknown>;
}

/** A loaded Janus model that draws from a prompt. */
export interface JanusModel {
  draw(prompt: string, o?: { signal?: AbortSignal; onToken?: (done: number, total: number) => void }): Promise<Generated>;
  dispose?(): unknown;
}

interface RawImageLike {
  width: number;
  height: number;
  channels: number;
  data: ArrayLike<number>;
}

/** RGB or RGBA pixels from transformers.js as RGBA. */
export function rgbaOf(img: RawImageLike): Uint8ClampedArray {
  const n = img.width * img.height;
  if (img.channels === 4) return new Uint8ClampedArray(img.data as ArrayLike<number>);
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    out[i * 4] = img.data[i * img.channels]!;
    out[i * 4 + 1] = img.data[i * img.channels + (img.channels > 1 ? 1 : 0)]!;
    out[i * 4 + 2] = img.data[i * img.channels + (img.channels > 2 ? 2 : 0)]!;
    out[i * 4 + 3] = 255;
  }
  return out;
}

type FromPretrained = { from_pretrained(id: string, o?: Record<string, unknown>): Promise<unknown> };

/** The transformers.js loader for Janus image records, registered by `attachImagegen(hub, tjs)` as "imagegen.janus". */
export async function janusImageLoader(ctx: JanusLoadContext): Promise<JanusModel> {
  const id = ctx.record.source.modelId!;
  const P = ctx.tjs.AutoProcessor as FromPretrained | undefined;
  const M = ctx.tjs.MultiModalityCausalLM as FromPretrained | undefined;
  if (!P || !M) throw new Error("janus needs transformers.js 3.1.0 or later (MultiModalityCausalLM)");
  const processor = (await P.from_pretrained(id)) as ((c: unknown[], o: Record<string, unknown>) => Promise<Record<string, unknown>>) & { num_image_tokens: number };
  const model = (await M.from_pretrained(id, ctx.options)) as { generate_images(o: Record<string, unknown>): Promise<RawImageLike[]>; dispose?: () => unknown };
  return {
    async draw(prompt, o = {}) {
      const t0 = performance.now();
      const inputs = await processor([{ role: "<|User|>", content: prompt }], { chat_template: "text_to_image" });
      const total = processor.num_image_tokens;
      o.signal?.throwIfAborted();
      // transformers.js puts the prompt once before the first token, then each token: skip the first,
      // and stop between tokens when the signal aborts
      let done = -1;
      const streamer = {
        put: () => {
          o.signal?.throwIfAborted();
          if (++done > 0) o.onToken?.(done, total);
        },
        end: () => {},
      };
      const t1 = performance.now();
      const [img] = await model.generate_images({ ...inputs, min_new_tokens: total, max_new_tokens: total, do_sample: true, streamer });
      if (!img) throw new Error("janus returned no image");
      const t2 = performance.now();
      return { width: img.width, height: img.height, rgba: rgbaOf(img), seed: 0, seeded: false, ms: { text: t1 - t0, unet: t2 - t1, vae: 0 } };
    },
    dispose: () => model.dispose?.(),
  };
}
