/**
 * Janus-Pro through transformers.js (`MultiModalityCausalLM`, 3.1.0 and
 * later): image understanding as a {@link Vlm}. The conversation roles, the
 * image placeholder and the decode follow the model card's published usage
 * (onnx-community/Janus-Pro-1B-ONNX). Image generation lives in
 * @hackbuild/imagegen.
 */

import type { TjsLoadContext } from "@hackbuild/devices";
import { cls, toRaw, type TensorLike } from "./loaders.js";
import { release } from "./release.js";
import type { Vlm } from "./types.js";

interface JanusProcessor {
  (conversation: unknown[], o?: Record<string, unknown>): Promise<Record<string, unknown> & { input_ids: TensorLike }>;
  batch_decode(t: unknown, o: Record<string, unknown>): string[];
}

/** One user turn with an image, in the Janus chat format. */
export function janusTurn(question: string, image: unknown): { role: string; content: string; images: unknown[] } {
  return { role: "<|User|>", content: `<image_placeholder>\n${question}`, images: [image] };
}

/** The transformers.js loader for Janus records: its processor and `MultiModalityCausalLM` wrapped as a {@link Vlm}. */
export async function janusLoader(ctx: TjsLoadContext): Promise<Vlm> {
  const id = ctx.record.source.modelId!;
  const processor = (await cls(ctx.tjs, "AutoProcessor").from_pretrained(id)) as JanusProcessor;
  const model = (await cls(ctx.tjs, "MultiModalityCausalLM").from_pretrained(id, ctx.options)) as {
    generate(o: Record<string, unknown>): Promise<TensorLike>;
    dispose?: () => unknown;
  };
  const cap = ctx.record.quirks?.maxTokensAction ?? 96;
  return {
    async ask(image, question, o = {}) {
      const inputs = await processor([janusTurn(question ?? "Describe this image in one sentence.", await toRaw(ctx.tjs, image))]);
      const ids = await model.generate({ ...inputs, max_new_tokens: o.maxTokens ?? cap, do_sample: false });
      const start = inputs.input_ids.dims[inputs.input_ids.dims.length - 1]!;
      const gen = ids.slice ? ids.slice(null, [start, null]) : ids;
      try {
        return (processor.batch_decode(gen, { skip_special_tokens: true })[0] ?? "").trim();
      } finally {
        release(inputs, ids, gen);
      }
    },
    dispose: () => model.dispose?.(),
  };
}
