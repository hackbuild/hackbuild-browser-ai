import { describe, expect, it } from "vitest";
import { samLoader, vlmLoader, yoloDetector, EmbeddingCache, promptSegmenter } from "@hackbuild/vision";

// a tensor that counts its disposes and, as onnxruntime's does, cannot be read once disposed
const T = (name: string, freed: string[], dims = [1, 1], data: ArrayLike<number> = [1]) => {
  let gone = false;
  return {
    name,
    dims,
    get data(): ArrayLike<number> {
      if (gone) throw new Error(`${name} read after dispose`);
      return data;
    },
    dispose: () => {
      gone = true;
      freed.push(name);
    },
    slice: () => T(name + ".slice", freed, dims, data),
  };
};
// the model output of a real SamModel is a class instance, which release does not walk on its own
class SamOutput {
  constructor(
    readonly pred_masks: unknown,
    readonly iou_scores: unknown,
  ) {}
}

describe("runtime tensors are freed once read", () => {
  it("a vision language answer frees the processor's inputs, the generated ids and their slice", async () => {
    const freed: string[] = [];
    const tjs = {
      env: {},
      RawImage: { read: async () => ({ width: 2, height: 2 }) },
      AutoProcessor: {
        from_pretrained: async () =>
          Object.assign(async () => ({ input_ids: T("input_ids", freed), pixel_values: T("pixel_values", freed), image_sizes: [[2, 2]] }), {
            apply_chat_template: () => "t",
            batch_decode: () => ["a dog"],
          }),
      },
      AutoModelForImageTextToText: { from_pretrained: async () => ({ generate: async () => T("ids", freed, [1, 3], [1, 2, 3]) }) },
    };
    const vlm = await vlmLoader({ tjs, record: { source: { modelId: "x" }, quirks: {} }, options: {} } as unknown as Parameters<typeof vlmLoader>[0]);
    expect(await vlm.ask("img.png", "what")).toBe("a dog");
    expect(freed.sort()).toEqual(["ids", "ids.slice", "input_ids", "pixel_values"]);
  });

  it("slimsam frees each prompt's tensors at once and the image embedding when it leaves the cache, never while a decode reads it", async () => {
    const freed: string[] = [];
    let n = 0;
    let hold: (() => void) | null = null;
    const tjs = {
      AutoProcessor: {
        from_pretrained: async () =>
          Object.assign(
            async (_raw: unknown, o?: Record<string, unknown>) =>
              o ? { input_boxes: T("prompt", freed), pixel_values: T("prompt.pixels", freed) } : { pixel_values: T("pixels", freed), original_sizes: [[1, 1]], reshaped_input_sizes: [[1, 1]] },
            { post_process_masks: async () => [T("masks", freed, [1, 1, 1, 1], [1])] },
          ),
      },
      SamModel: {
        from_pretrained: async () =>
          Object.assign(
            async () => {
              if (hold) await new Promise<void>((r) => (hold = r));
              return new SamOutput(T("pred", freed), T("iou", freed, [1, 1], [0.9]));
            },
            { get_image_embeddings: async () => ({ image_embeddings: T("emb" + n++, freed) }) },
          ),
      },
    };
    const sam = await samLoader({ tjs, record: { source: { modelId: "x" } }, options: {} } as unknown as Parameters<typeof samLoader>[0]);
    const box = { box: { x: 0, y: 0, w: 1, h: 1 } };
    const [m] = await sam.segment({ width: 1, height: 1 }, box, { key: "a" });
    expect(m!.score).toBe(0.9);
    // the processor's pixels after the encode; this prompt's inputs and outputs after the decode; the embedding stays
    expect(freed.sort()).toEqual(["iou", "masks", "pixels", "pred", "prompt", "prompt.pixels"]);
    freed.length = 0;
    // a decode on image b is held; four more images push b out of the cache meanwhile
    hold = () => {};
    const pending = sam.segment({ width: 1, height: 1 }, box, { key: "b" });
    await new Promise((r) => setTimeout(r, 0));
    const release = hold as () => void;
    hold = null;
    for (const k of ["c", "d", "e", "f"]) await sam.segment({ width: 1, height: 1 }, box, { key: k });
    await new Promise((r) => setTimeout(r, 0));
    // a went out (no decode on it); b went out too but its decode still reads it
    expect(freed).toContain("emb0");
    expect(freed).not.toContain("emb1");
    release();
    await pending;
    expect(freed).toContain("emb1");
    // disposing the segmenter frees what the cache still holds
    freed.length = 0;
    sam.dispose?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(freed.filter((f) => f.startsWith("emb")).sort()).toEqual(["emb2", "emb3", "emb4", "emb5"]);
  });

  it("an embedding cache reports what leaves it: pushed out, deleted, replaced, cleared", async () => {
    const out: number[] = [];
    const c = new EmbeddingCache<number>(2, (e) => out.push(e));
    c.set("a", 1);
    c.set("b", 2);
    c.set("c", 3);
    c.set("b", 22);
    c.delete("c");
    c.clear();
    await new Promise((r) => setTimeout(r, 0));
    expect(out.sort((x, y) => x - y)).toEqual([1, 2, 3, 22]);
    // a segmenter given its own cache leaves freeing to that cache's owner, and its dispose leaves that cache alone
    const theirs = new EmbeddingCache<number>(1);
    const seg = promptSegmenter<number>({ encode: async () => 7, decode: async () => [], release: () => out.push(-1), cache: theirs });
    await seg.segment({}, { points: [{ x: 0, y: 0 }] }, { key: "x" });
    await seg.segment({}, { points: [{ x: 0, y: 0 }] }, { key: "y" });
    seg.dispose?.();
    expect(out).not.toContain(-1);
    expect(theirs.size).toBe(1);
  });

  it("an embedding still held under some key is not reported as gone", async () => {
    const out: string[] = [];
    const c = new EmbeddingCache<string>(2, (e) => out.push(e));
    c.set("a", "e1");
    c.set("a", "e1");
    c.set("b", "e1");
    c.set("c", "e2");
    await new Promise((r) => setTimeout(r, 0));
    // a was pushed out, but b still holds the same embedding
    expect(out).toEqual([]);
    c.clear();
    await new Promise((r) => setTimeout(r, 0));
    expect(out.sort()).toEqual(["e1", "e2"]);
  });

  it("yolo frees its input tensor and every output", async () => {
    const freed: string[] = [];
    class Tensor {
      dims: number[];
      data: ArrayLike<number>;
      constructor(_t: string, data: ArrayLike<number>, dims: number[]) {
        this.data = data;
        this.dims = dims;
      }
      dispose() {
        freed.push("input");
      }
    }
    const model = {
      ort: { Tensor },
      session: { inputNames: ["images"], outputNames: ["output0"], run: async () => ({ output0: T("output0", freed, [1, 2, 6], new Float32Array(12)), extra: T("extra", freed) }) },
      dispose: () => {},
    };
    const det = yoloDetector(model as unknown as Parameters<typeof yoloDetector>[0], { size: 32 });
    expect(await det.detect({ width: 32, height: 32, data: new Uint8ClampedArray(32 * 32 * 4) })).toEqual([]);
    expect(freed.sort()).toEqual(["extra", "input", "output0"]);
  });
});
