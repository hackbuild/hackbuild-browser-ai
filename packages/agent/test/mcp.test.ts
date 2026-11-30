import { describe, expect, test } from "vitest";
import { ToolError } from "@hackbuild/agent";
import { argsFor, connectMcp, resultText, sseMessages, type McpToolInfo } from "@hackbuild/agent/mcp";
import { maskKey, webSearchTool } from "@hackbuild/agent/search";

type Call = { method: string; headers: Record<string, string>; body: { id?: number; method?: string; params?: Record<string, unknown> } | null };

/** A fake Streamable HTTP server: answers by method, as JSON or as server sent events, with a session id. */
function server(o: { sse?: boolean; pages?: number; error?: boolean } = {}) {
  const calls: Call[] = [];
  const tools: McpToolInfo[] = [
    { name: "search_notes", description: "search the notes\nsecond line", inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer" } }, required: ["query"] } },
    { name: "flip", inputSchema: { type: "object", properties: { on: { type: "boolean" } } } },
  ];
  const f = async (_url: string, init: RequestInit) => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method: init.method ?? "GET", headers, body });
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    if (!body.id) return new Response(null, { status: 202 });
    let result: unknown;
    if (body.method === "initialize") result = { protocolVersion: "2025-03-26", serverInfo: { name: "notes", version: "1.2" }, capabilities: { tools: {} } };
    else if (body.method === "tools/list") {
      const page = body.params?.cursor ? Number(body.params.cursor) : 0;
      const last = page + 1 >= (o.pages ?? 1);
      result = { tools: o.pages ? [tools[page % 2]!] : tools, ...(last ? {} : { nextCursor: String(page + 1) }) };
    } else if (body.method === "tools/call") {
      const p = body.params as { name: string; arguments: Record<string, unknown> };
      result = o.error ? { content: [{ type: "text", text: "no such note" }], isError: true } : { content: [{ type: "text", text: `${p.name} ${JSON.stringify(p.arguments)}` }, { type: "image", mimeType: "image/png", data: "" }] };
    }
    const msg = JSON.stringify({ jsonrpc: "2.0", id: body.id, result });
    const h = { "mcp-session-id": "s-1", "content-type": o.sse ? "text/event-stream" : "application/json" };
    return new Response(o.sse ? `event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\n\nevent: message\ndata: ${msg}\n\n` : msg, { status: 200, headers: h });
  };
  return { calls, fetch: f as unknown as typeof fetch };
}

describe("mcp client", () => {
  test("initializes, keeps the session, names the agreed protocol, lists tools and calls one with typed arguments", async () => {
    const s = server();
    const c = await connectMcp("http://127.0.0.1:7428/mcp", { fetch: s.fetch, headers: { authorization: "Bearer t" } });
    expect(c.server).toEqual({ name: "notes", version: "1.2" });
    expect(c.protocol).toBe("2025-03-26");
    expect(c.tools.map((t) => t.name)).toEqual(["search_notes", "flip"]);
    expect(c.tools[0]!.description).toBe("search the notes");
    expect(s.calls.map((x) => x.body?.method)).toEqual(["initialize", "notifications/initialized", "tools/list"]);
    expect(s.calls[0]!.headers["mcp-session-id"]).toBeUndefined();
    expect(s.calls[0]!.headers["mcp-protocol-version"]).toBeUndefined();
    expect(s.calls[2]!.headers).toMatchObject({ "mcp-session-id": "s-1", "mcp-protocol-version": "2025-03-26", authorization: "Bearer t", accept: "application/json, text/event-stream" });
    const out = await c.tools[0]!.run(["brass", "3"], { signal: new AbortController().signal, heard: null });
    expect(out).toBe('search_notes {"query":"brass","limit":3}\n(image image/png)');
    await c.close();
    expect(s.calls.at(-1)!.method).toBe("DELETE");
  });

  test("reads answers sent as server sent events and follows nextCursor", async () => {
    const s = server({ sse: true, pages: 3 });
    const c = await connectMcp("http://x/mcp", { fetch: s.fetch });
    expect(c.listed.map((t) => t.name)).toEqual(["search_notes", "flip", "search_notes"]);
    expect(s.calls.filter((x) => x.body?.method === "tools/list").map((x) => x.body!.params)).toEqual([{}, { cursor: "1" }, { cursor: "2" }]);
  });

  test("a result marked isError throws ToolError for the model to read", async () => {
    const c = await connectMcp("http://x/mcp", { fetch: server({ error: true }).fetch });
    await expect(c.call("search_notes", { query: "x" })).rejects.toThrow(ToolError);
    await expect(c.call("search_notes", { query: "x" })).rejects.toThrow("search_notes failed: no such note");
  });

  test("an unreachable server is named with the cors hint", async () => {
    const f = (async () => { throw new TypeError("Failed to fetch") }) as unknown as typeof fetch;
    await expect(connectMcp("http://127.0.0.1:1/mcp", { fetch: f })).rejects.toThrow(/did not answer.*cors/);
  });

  test("helpers: sse parsing, argument casting, result text and its cut", () => {
    expect(sseMessages(': ping\n\ndata: {"jsonrpc":"2.0","id":4,"result":{}}\r\n\r\n').map((m) => m.id)).toEqual([4]);
    const info: McpToolInfo = { name: "t", inputSchema: { properties: { n: { type: "number" }, b: { type: "boolean" }, o: { type: "object" }, s: { type: "string" } } } };
    expect(argsFor(info, ["2.5", "yes", '{"a":1}', ""])).toEqual({ n: 2.5, b: true, o: { a: 1 } });
    expect(resultText({ content: [{ type: "text", text: "x".repeat(30) }] }, 10).text).toBe("xxxxxxxxxx (cut at 10 characters)");
    expect(resultText({ structuredContent: { ok: 1 } }).text).toBe('{"ok":1}');
  });
});

describe("web search", () => {
  const ctx = { signal: new AbortController().signal, heard: null };
  test("posts the query with the key as a bearer and returns the answer and results", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ answer: "PETG prints at 230 C.", results: [{ title: "PETG guide", url: "https://e.x/petg", content: "  nozzle 230 to 250\n C " }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const tool = webSearchTool({ key: () => "tvly-abcdefgh1234", fetch: f, maxResults: 3 });
    expect(await tool.run(["petg nozzle temperature"], ctx)).toBe("answer: PETG prints at 230 C.\nPETG guide (https://e.x/petg): nozzle 230 to 250 C");
    expect(seen[0]!.url).toBe("https://api.tavily.com/search");
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer tvly-abcdefgh1234");
    expect(JSON.parse(String(seen[0]!.init.body))).toMatchObject({ query: "petg nozzle temperature", max_results: 3 });
  });

  test("names a missing key, a refused key and an empty query in first person", async () => {
    const r401 = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
    await expect(webSearchTool({ key: "", fetch: r401 }).run(["x"], ctx)).rejects.toThrow(/no key/);
    await expect(webSearchTool({ key: "tvly-1", fetch: r401 }).run(["x"], ctx)).rejects.toThrow(/refused the key/);
    await expect(webSearchTool({ key: "tvly-1", fetch: r401 }).run([""], ctx)).rejects.toThrow(/nothing to search/);
    expect(maskKey("tvly-abcdefgh1234")).toBe("tvly...1234");
    expect(maskKey("short")).toBe("*****");
  });
});
