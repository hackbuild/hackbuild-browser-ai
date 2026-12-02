import { describe, expect, it } from "vitest";
import { tjsProvider, type TjsModule } from "@hackbuild/devices";
import { createHub, createRegistry } from "@hackbuild/models";
import { ENDPOINT_RECORDS, PICKER_RECORDS, ask, attachVision, endpointBody, endpointVisionProvider, endpointVlm, ensureRecord, imageUrl, janusLoader, vlmLoader } from "@hackbuild/vision";

const env = { webgpu: true, f16: true, adapter: null, maxBufferBytes: null, isolated: false, protocol: "https", opfs: true, cacheStorage: true, indexedDB: true, threads: 1, deviceMemoryGB: 8, promptApi: false, notes: [] } as const;

describe("qwen3.5, janus-pro and gemma 4 records", () => {
  it("lists qwen3.5 and janus-pro in the tab, and the larger builds on an endpoint, each with a licence", () => {
    const ids = PICKER_RECORDS.map((r) => r.id);
    for (const id of ["qwen3.5-0.8b-vision", "qwen3.5-2b-vision", "janus-pro-1b-vision", "gemma-4-e2b-vision"]) expect(ids).toContain(id);
    expect(ENDPOINT_RECORDS.map((r) => r.source.modelId)).toEqual(["janus-pro-7b", "gemma4:e4b", "qwen3.5:9b"]);
    for (const r of [...PICKER_RECORDS, ...ENDPOINT_RECORDS]) expect(r.licence.length).toBeGreaterThan(3);
    for (const r of ENDPOINT_RECORDS) expect([r.provider, r.ladder[0]!.device]).toEqual(["remote", "remote"]);
    const janus = PICKER_RECORDS.find((r) => r.id === "janus-pro-1b-vision")!;
    expect(janus.ladder[0]!.options!.loader).toBe("vision.janus");
    expect(janus.licence).toMatch(/DeepSeek/);
    // the registry's own checks (verdict length, sizes, ladders) pass for every one
    expect(() => createRegistry().add(...PICKER_RECORDS, ...ENDPOINT_RECORDS)).not.toThrow();
  });
});

describe("janus loader", () => {
  it("asks in the janus chat format and decodes only the new tokens", async () => {
    const seen: unknown[] = [];
    let sliced: unknown[] = [];
    const tjs: TjsModule = {
      env: {},
      RawImage: { read: async (x: unknown) => ({ raw: x }) },
      AutoProcessor: {
        from_pretrained: async () =>
          Object.assign(
            async (conv: unknown) => {
              seen.push(conv);
              return { input_ids: { data: [1, 2, 3], dims: [1, 3] } };
            },
            { batch_decode: () => [" a dev board on a table "] },
          ),
      },
      MultiModalityCausalLM: {
        from_pretrained: async (_id: string, o: Record<string, unknown>) => {
          seen.push(o);
          return { generate: async () => ({ data: [], dims: [1, 9], slice: (...a: unknown[]) => ((sliced = a), {}) }) };
        },
      },
    };
    const rec = PICKER_RECORDS.find((r) => r.id === "janus-pro-1b-vision")!;
    const vlm = await janusLoader({ tjs, record: rec, options: { device: { language_model: "webgpu" } } } as unknown as Parameters<typeof janusLoader>[0]);
    expect(await vlm.ask("img.png", "what is on the table")).toBe("a dev board on a table");
    expect(seen[0]).toEqual({ device: { language_model: "webgpu" } });
    expect(seen[1]).toEqual([{ role: "<|User|>", content: "<image_placeholder>\nwhat is on the table", images: [{ raw: "img.png" }] }]);
    expect(sliced).toEqual([null, [3, null]]);
  });

  it("is reached through the hub by the record's named loader", async () => {
    let loaded = "";
    const tjs = tjsProvider({
      runtime: async () =>
        ({
          env: {},
          RawImage: { read: async (x: unknown) => x },
          AutoProcessor: { from_pretrained: async () => Object.assign(async () => ({ input_ids: { data: [1], dims: [1, 1] } }), { batch_decode: () => ["ok"] }) },
          MultiModalityCausalLM: { from_pretrained: async (id: string) => ((loaded = id), { generate: async () => ({ data: [], dims: [1, 2] }) }) },
        }) as TjsModule,
    });
    const hub = createHub({ env });
    attachVision(hub, tjs);
    hub.provide("tjs", tjs.factory);
    ensureRecord(hub, "janus-pro-1b-vision");
    expect(await ask(hub, "img.png", "what", { model: "janus-pro-1b-vision" })).toBe("ok");
    expect(loaded).toBe("onnx-community/Janus-Pro-1B-ONNX");
  });
});

describe("endpoint vision", () => {
  it("posts one image_url part with the question and reads the reply", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ choices: [{ message: { content: " a mug on the bench " } }] }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const vlm = endpointVlm({ base: "http://localhost:11434/v1/", model: "gemma4:e4b", apiKey: "sk-test-1234567890", fetch });
    expect(await vlm.ask("data:image/jpeg;base64,AAAA", "what is there")).toBe("a mug on the bench");
    expect(calls[0]!.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(endpointBody("gemma4:e4b", "data:image/jpeg;base64,AAAA", "what is there", 128));
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer sk-test-1234567890");
  });

  it("names the status and never the key when the endpoint refuses", async () => {
    // a proxy that echoes the request headers back in its error
    const fetch = (async (_u: string, init: RequestInit) => new Response(`model not found; you sent ${(init.headers as Record<string, string>).authorization}`, { status: 404 })) as unknown as typeof globalThis.fetch;
    const vlm = endpointVlm({ base: "http://h.test/v1", model: "janus-pro-7b", apiKey: "sk-secret-abcdefgh", fetch });
    const err = await vlm.ask("http://h.test/a.png").catch((e: Error) => e.message);
    expect(err).toBe("vision endpoint 404: model not found; you sent Bearer [key]");
    expect(err).not.toMatch(/secret/);
  });

  it("serves the endpoint records through the hub", async () => {
    const asked: string[] = [];
    const fetch = (async (_u: string, init: RequestInit) => {
      asked.push(JSON.parse(String(init.body)).model);
      return new Response(JSON.stringify({ choices: [{ message: { content: [{ type: "text", text: "two cubes" }] } }] }));
    }) as unknown as typeof globalThis.fetch;
    const hub = createHub({ env });
    attachVision(hub);
    hub.provide("remote", endpointVisionProvider({ base: "http://h.test/v1", fetch }));
    ensureRecord(hub, "qwen3.5-9b-endpoint");
    expect(await ask(hub, "http://h.test/a.png", "how many", { model: "qwen3.5-9b-endpoint" })).toBe("two cubes");
    expect(asked).toEqual(["qwen3.5:9b"]);
  });

  it("sends other remote records to the hub's other remote factory", async () => {
    const hub = createHub({ env });
    const others: string[] = [];
    hub.registry.add({ ...ENDPOINT_RECORDS[1]!, id: "chat-endpoint", provides: ["chat"], verdict: "chat on endpoint" });
    hub.provide("remote", endpointVisionProvider({ base: "http://h.test/v1", others: async (ctx) => (others.push(ctx.record.id), { chat: true }) }));
    expect((await hub.use("chat")).value).toEqual({ chat: true });
    expect(others).toEqual(["chat-endpoint"]);
  });

  it("turns strings and blobs into urls", async () => {
    expect(await imageUrl("https://h.test/a.png")).toBe("https://h.test/a.png");
    expect(await imageUrl(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }))).toBe("data:image/png;base64,AQID");
    await expect(imageUrl({})).rejects.toThrow(/pass a url, a blob/);
  });
});

describe("qwen3.5 image size", () => {
  it("resizes a large picture to the record's longest side before the processor, and passes the signal", async () => {
    const sizes: number[][] = [];
    const tjs: TjsModule = {
      env: {},
      RawImage: { read: async () => ({ width: 4000, height: 3000, resize: async (w: number, h: number) => ({ width: w, height: h }) }) },
      AutoProcessor: {
        from_pretrained: async () =>
          Object.assign(
            async (_t: unknown, imgs: { width: number; height: number }[]) => {
              sizes.push([imgs[0]!.width, imgs[0]!.height]);
              return { input_ids: { data: [1], dims: [1, 1] } };
            },
            { apply_chat_template: () => "t", batch_decode: () => ["ok"] },
          ),
      },
      AutoModelForImageTextToText: { from_pretrained: async () => ({ generate: async () => ({ data: [], dims: [1, 2] }) }) },
    };
    const rec = PICKER_RECORDS.find((r) => r.id === "qwen3.5-0.8b-vision")!;
    const vlm = await vlmLoader({ tjs, record: rec, options: {} } as unknown as Parameters<typeof vlmLoader>[0]);
    await vlm.ask("photo.jpg", "what");
    expect(sizes).toEqual([[768, 576]]);
    // the hub passes the caller's signal into the model's ask
    let got: AbortSignal | undefined;
    const hub = createHub({ env });
    hub.registry.add({ ...rec, id: "fake-vlm", provider: "fake", ladder: [{ device: "webgpu" }] });
    hub.provide("fake", async () => ({ ask: async (_i: unknown, _q: unknown, o: { signal?: AbortSignal }) => ((got = o.signal), "seen") }));
    const ac = new AbortController();
    expect(await ask(hub, "img", "what", { model: "fake-vlm", signal: ac.signal })).toBe("seen");
    expect(got).toBe(ac.signal);
  });
});
