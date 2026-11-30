/**
 * Image generation records. Licences are the model cards' as of
 * 2026-11-22; check them before shipping a product. Sizes inferred.
 *
 * Each record carries a `form`: what the generate form shows for it, so a
 * model select can reshape the form (steps range and default, guidance and
 * a negative prompt only where the model takes them, the sizes its graphs
 * accept) and the load button can name the size.
 */

import type { ModelRecord } from "@hackbuild/models";
import type { Spacing } from "./schedule.js";
import type { XlIo } from "./xl.js";

/** What the generate form shows for a model: step range, guidance, negative prompt, sizes, spacing, a note, the tokenizer and the graph names. */
export interface ImageForm {
  steps: { min: number; max: number; default: number };
  /** Classifier free guidance; null when the model takes none and the field is hidden. */
  guidance: { min: number; max: number; default: number; step: number } | null;
  /** Show a negative prompt field. Only models run with guidance use one. */
  negative: boolean;
  /** Output sides in pixels the graphs accept, the default first. */
  sizes: number[];
  spacing: Spacing;
  /** One line under the select saying what the model is. */
  note: string;
  /** CLIP tokenizer the caller loads, transformers.js model id. */
  tokenizer: string;
  /** Session keys of the graphs in the loaded ort model; `textEncoder2` for SDXL. */
  graphs: { textEncoder: string; textEncoder2?: string; unet: string; vaeDecoder: string };
  /** "sdxl" runs `generateXl` (two encoders, pooled embeddings, time ids); "sd" (default) runs `generate`. */
  pipeline?: "sd" | "sdxl";
  /** Input and output names and dtypes for the SDXL pipeline, over `XL_IO`. */
  xl?: Partial<XlIo>;
}

/** A models hub record with the {@link ImageForm} for its model. */
export type ImagegenRecord = ModelRecord & { form: ImageForm };

const graphs = { textEncoder: "text_encoder", unet: "unet", vaeDecoder: "vae_decoder" };
const files = [{ path: "text_encoder/model.onnx" }, { path: "unet/model.onnx" }, { path: "vae_decoder/model.onnx" }];
// fixed free dimensions for a 512 pixel image at batch 1; ort ignores names a graph lacks
const free512 = {
  freeDimensionOverrides: { batch_size: 1, num_channels: 4, height: 64, width: 64, sequence_length: 77, num_channels_latent: 4, height_latent: 64, width_latent: 64 },
};

/** The image models {@link attachImagegen} registers: SD-Turbo and SD 1.5, each with its licence, size and form. */
export const IMAGEGEN_RECORDS: ImagegenRecord[] = [
  {
    id: "sd-turbo",
    label: "sd-turbo 512",
    speed: "fast",
    verdict: "fast, built in",
    group: "start here",
    provides: ["imagegen"],
    provider: "ort",
    source: { repo: "schmuell/sd-turbo-ort-web", files },
    // text encoder 681.4, unet 1733.4, vae decoder 99.1 MB in the hub listing (vendor, 2026-11-25), in MiB
    sizeMB: 2397,
    sizeSource: "vendor",
    ladder: [{ device: "webgpu", ort: { executionProviders: ["webgpu"] }, options: free512 }],
    licence: "Stability AI Non-Commercial Research Community License (the LICENSE in schmuell/sd-turbo-ort-web; upstream stabilityai/sd-turbo moved to the Community License in July 2024, this export did not)",
    commercial: false,
    place: "gpu",
    runtime: "onnxruntime-web@1.27.0",
    notes: [
      "webgpu only, no wasm floor",
      "tokenizer: Xenova/clip-vit-base-patch16 through transformers.js (CLIP weights MIT)",
      "graph file paths inferred, not checked against the repo",
    ],
    form: {
      steps: { min: 1, max: 4, default: 2 },
      guidance: null,
      negative: false,
      sizes: [512],
      spacing: "trailing",
      note: "distilled from sd 2.1. 1 to 4 steps, no negative prompt. the fastest path.",
      tokenizer: "Xenova/clip-vit-base-patch16",
      graphs,
    },
  },
  {
    id: "sd-1.5",
    label: "stable diffusion 1.5",
    speed: "slow",
    verdict: "classic, takes negatives",
    group: "good",
    provides: ["imagegen"],
    provider: "ort",
    source: { repo: "microsoft/stable-diffusion-v1.5-webnn", files },
    // fp16 text encoder 246.5, unet 1719.4, vae 99.1 MB in the hub listing, no safety checker (vendor, 2026-11-25), in MiB
    sizeMB: 1969,
    sizeSource: "vendor",
    ladder: [{ device: "webgpu", ort: { executionProviders: ["webgpu"] }, options: free512 }],
    licence: "CreativeML OpenRAIL-M (use restrictions in its attachment A)",
    commercial: true,
    place: "gpu",
    runtime: "onnxruntime-web@1.27.0",
    notes: [
      "about 2 GB (vendor); the repo, its file paths and its input dtypes are inferred and not checked",
      "runs the unet twice a step for guidance, so a step costs about twice an sd-turbo step (inferred)",
      "tokenizer: Xenova/clip-vit-base-patch16 through transformers.js (CLIP weights MIT)",
    ],
    form: {
      steps: { min: 5, max: 40, default: 22 },
      guidance: { min: 1, max: 12, default: 7.5, step: 0.5 },
      negative: true,
      sizes: [512],
      spacing: "leading",
      note: "classic sd, openrail-m licence. 20 to 30 steps with guidance, takes a negative prompt. slower per image.",
      tokenizer: "Xenova/clip-vit-base-patch16",
      graphs,
    },
  },
];

/** The form for a record, or null for a record without one (a stub). */
export function formOf(rec: ModelRecord | undefined): ImageForm | null {
  const f = (rec as Partial<ImagegenRecord> | undefined)?.form;
  return f ?? null;
}

/** The load button label: names the model and its download size with the size's source. */
export function loadLabel(rec: ModelRecord): string {
  const name = rec.label ?? rec.id;
  if (rec.sizeMB === null) return `load ${name}, size unknown`;
  if (rec.sizeMB === 0) return `load ${name}, no download`;
  const size = rec.sizeMB >= 1000 ? `${(rec.sizeMB / 1000).toFixed(1)} gb` : `${rec.sizeMB} mb`;
  return `load ${name}, about ${size} (${rec.sizeSource})`;
}

/**
 * Listed for pickers, not registered by attachImagegen, so routing by
 * capability keeps SD-Turbo: SDXL-Turbo runs on `generateXl`. The
 * export's input and output names and dtypes were read from the end of
 * each onnx file (2026-11-29, measured); the pipeline has not run on the
 * real weights. `loadImagegen(hub, { id:
 * "sdxl-turbo" })` adds it and loads it.
 */
export const IMAGEGEN_PICKER_RECORDS: ImagegenRecord[] = [
  {
    id: "sdxl-turbo",
    label: "sdxl-turbo 512",
    speed: "steady",
    verdict: "not run yet",
    unrunnable: "not run yet. the graph names and dtypes are read from the export's files (measured); the pipeline has not run on them.",
    group: "good",
    provides: ["imagegen"],
    provider: "ort",
    source: {
      repo: "webnn/sdxl-turbo",
      files: [
        { path: "onnx/text_encoder_model_q4f16.onnx" },
        { path: "onnx/text_encoder_2_model_q4f16.onnx" },
        { path: "onnx/unet_model_q4f16.onnx" },
        { path: "onnx/vae_decoder_model_q4f16.onnx" },
      ],
    },
    // text encoder 124433929, text encoder 2 483677630, unet 1965607674, vae decoder 97617257 bytes in the hub listing
    // (vendor, 2026-11-25, https://huggingface.co/webnn/sdxl-turbo/tree/main/onnx), 2548 MiB
    sizeMB: 2548,
    sizeSource: "vendor",
    ladder: [{ device: "webgpu", ort: { executionProviders: ["webgpu"] }, options: free512 }],
    licence: "Stability AI Community License (named in the card text; the repo has no licence field)",
    commercial: "unknown",
    place: "gpu",
    runtime: "onnxruntime-web@1.27.0",
    notes: [
      "two text encoders, pooled embeddings and time ids, on generateXl",
      "fp16 edges and a float16 timestep; input_ids int32 for the first encoder and int64 for the second (measured from the graphs)",
      "the highest quality of the three image models",
    ],
    form: {
      steps: { min: 1, max: 4, default: 1 },
      guidance: null,
      negative: false,
      sizes: [512],
      spacing: "trailing",
      note: "distilled from sdxl. 1 to 4 steps, no negative prompt. the best looking of the three.",
      tokenizer: "Xenova/clip-vit-base-patch16",
      graphs: { textEncoder: "text_encoder_model_q4f16", textEncoder2: "text_encoder_2_model_q4f16", unet: "unet_model_q4f16", vaeDecoder: "vae_decoder_model_q4f16" },
      pipeline: "sdxl",
      xl: { io: "float16", timestep: "float16", ids2: "int64" },
    },
  },
];
