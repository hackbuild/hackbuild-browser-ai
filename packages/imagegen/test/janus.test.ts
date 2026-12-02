import { describe, expect, test } from "vitest";
import { tjsProvider, type TjsModule } from "@hackbuild/devices";
import { createHub, createRegistry } from "@hackbuild/models";
import { IMAGEGEN_PICKER_RECORDS, attachImagegen, formOf, loadImagegen, rgbaOf } from "@hackbuild/imagegen";

const env = { webgpu: true, f16: true, adapter: null, maxBufferBytes: null, isolated: false, protocol: "https" as const, opfs: true, cacheStorage: true, indexedDB: true, threads: 1, deviceMemoryGB: 8, promptApi: false, notes: [] };

describe("janus-pro text to image", () => {
  test("lists janus-pro 1b for pickers with its licence and the janus pipeline", () => {
    const r = IMAGEGEN_PICKER_RECORDS.find((x) => x.id === "janus-pro-1b")!;
    expect(r.licence).toMatch(/DeepSeek Model License/);
    expect(formOf(r)!.pipeline).toBe("janus");
    expect(formOf(r)!.sizes).toEqual([384]);
    expect(r.ladder[0]!.options!.loader).toBe("imagegen.janus");
    expect(() => createRegistry().add(...IMAGEGEN_PICKER_RECORDS)).not.toThrow();
  });

  test("draws through the hub with the text_to_image template and every image token", async () => {
    const calls: Record<string, unknown>[] = [];
    let loadedId = "";
    const tjs = tjsProvider({
      runtime: async () =>
        ({
          env: {},
          AutoProcessor: {
            from_pretrained: async () =>
              Object.assign(
                async (conv: unknown, o: Record<string, unknown>) => {
                  calls.push({ conv, o });
                  return { input_ids: [1, 2] };
                },
                { num_image_tokens: 576 },
              ),
          },
          MultiModalityCausalLM: {
            from_pretrained: async (id: string) => {
              loadedId = id;
              return {
                generate_images: async (o: Record<string, unknown>) => {
                  calls.push(o);
                  // the runtime puts the prompt once, then each token
                  const s = o.streamer as { put(): void } | undefined;
                  for (let i = 0; i < 4; i++) s?.put();
                  return [{ width: 2, height: 1, channels: 3, data: new Uint8Array([10, 20, 30, 40, 50, 60]) }];
                },
              };
            },
          },
        }) as unknown as TjsModule,
    });
    const hub = createHub({ env });
    attachImagegen(hub, tjs);
    hub.provide("tjs", tjs.factory);
    const gen = await loadImagegen(hub, { id: "janus-pro-1b" });
    const steps: number[] = [];
    const out = await gen.generate(null as never, { prompt: "a dev board on a workbench", onStep: (p) => steps.push(p.step) });
    expect(loadedId).toBe("onnx-community/Janus-Pro-1B-ONNX");
    expect(calls[0]).toEqual({ conv: [{ role: "<|User|>", content: "a dev board on a workbench" }], o: { chat_template: "text_to_image" } });
    expect(calls[1]).toMatchObject({ input_ids: [1, 2], min_new_tokens: 576, max_new_tokens: 576, do_sample: true });
    expect([out.width, out.height, ...out.rgba]).toEqual([2, 1, 10, 20, 30, 255, 40, 50, 60, 255]);
    expect(steps).toEqual([1, 2, 3]);
    expect([out.seed, out.seeded]).toEqual([0, false]);
    gen.release();
  });

  test("stops between tokens when the signal aborts", async () => {
    const ac = new AbortController();
    let tokens = 0;
    const tjs = tjsProvider({
      runtime: async () =>
        ({
          env: {},
          AutoProcessor: { from_pretrained: async () => Object.assign(async () => ({ input_ids: [1] }), { num_image_tokens: 576 }) },
          MultiModalityCausalLM: {
            from_pretrained: async () => ({
              generate_images: async (o: Record<string, unknown>) => {
                const s = o.streamer as { put(): void };
                for (let i = 0; i < 577; i++) {
                  s.put();
                  if (++tokens === 3) ac.abort();
                }
                return [{ width: 1, height: 1, channels: 3, data: [0, 0, 0] }];
              },
            }),
          },
        }) as unknown as TjsModule,
    });
    const hub = createHub({ env });
    attachImagegen(hub, tjs);
    hub.provide("tjs", tjs.factory);
    const gen = await loadImagegen(hub, { id: "janus-pro-1b" });
    await expect(gen.generate(null as never, { prompt: "x", signal: ac.signal })).rejects.toThrow(/abort/i);
    expect(tokens).toBe(3);
    gen.release();
  });

  test("keeps four channel pixels as they are", () => {
    expect([...rgbaOf({ width: 1, height: 1, channels: 4, data: [1, 2, 3, 4] })]).toEqual([1, 2, 3, 4]);
  });
});
