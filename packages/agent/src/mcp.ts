/**
 * An MCP client over the Streamable HTTP transport, written from the Model
 * Context Protocol specification: JSON-RPC 2.0 posted to one endpoint, the
 * answer as a JSON body or as server sent events, the `Mcp-Session-Id` the
 * server hands out kept on later requests. `connectMcp` initializes, lists
 * the server's tools (following `nextCursor`) and turns each into an agent
 * {@link Tool} whose positional arguments map onto the tool's input schema
 * in property order. A browser page can reach a server only when the server
 * allows its origin (CORS) and exposes the `Mcp-Session-Id` header.
 */

import { ToolError, type Tool } from "./tools.js";

/** The protocol version this client asks for; the server may answer with another it supports. */
export const MCP_PROTOCOL = "2025-06-18";

/** Options for {@link connectMcp}. */
export interface McpOptions {
  /** Extra request headers, such as an `Authorization` bearer for the server. */
  headers?: Record<string, string>;
  /** The fetch to use. Default: globalThis.fetch. */
  fetch?: typeof fetch;
  /** Stops the connect. */
  signal?: AbortSignal;
  /** The name and version this client gives the server. Default `@hackbuild/agent`. */
  client?: { name: string; version: string };
  /** A tool result longer than this is cut, so a small model's context holds it. Default 2000 characters. */
  maxChars?: number;
}

/** One tool as the server lists it. */
export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: { type?: string; properties?: Record<string, { type?: string; description?: string }>; required?: string[] };
}

/** A live connection: the server's name, the agreed protocol, its tools as agent tools, a direct call and close. */
export interface McpConnection {
  readonly url: string;
  readonly server: { name: string; version: string };
  readonly protocol: string;
  /** The server's tools, listed at connect. */
  readonly listed: McpToolInfo[];
  /** The same tools as agent tools. */
  readonly tools: Tool[];
  /** Calls a tool with named arguments; resolves to its text, throws ToolError when the server marks the result an error. */
  call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string>;
  /** Ends the session on the server where it keeps one. */
  close(): Promise<void>;
}

/** An MCP request the server refused or could not answer, with the JSON-RPC code when there is one. */
export class McpError extends Error {
  constructor(message: string, readonly code: number | null = null) {
    super(message);
    this.name = "McpError";
  }
}

type RpcMessage = { jsonrpc: "2.0"; id?: number | string; result?: unknown; error?: { code: number; message: string }; method?: string };

/** The JSON-RPC messages in a server sent events body: each event's data lines joined. */
export function sseMessages(body: string): RpcMessage[] {
  const out: RpcMessage[] = [];
  for (const block of body.replace(/\r\n/g, "\n").split("\n\n")) {
    const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
    if (!data) continue;
    try {
      const m = JSON.parse(data) as RpcMessage | RpcMessage[];
      out.push(...(Array.isArray(m) ? m : [m]));
    } catch {
      // a keep alive or a partial event carries no message
    }
  }
  return out;
}

/** Positional string arguments onto an input schema, each cast to its property's type. */
export function argsFor(info: McpToolInfo, args: readonly string[]): Record<string, unknown> {
  const props = Object.entries(info.inputSchema?.properties ?? {});
  const out: Record<string, unknown> = {};
  props.forEach(([name, s], i) => {
    const v = args[i];
    if (v === undefined || v === "") return;
    if (s.type === "number" || s.type === "integer") {
      const n = Number(v);
      out[name] = Number.isFinite(n) ? (s.type === "integer" ? Math.round(n) : n) : v;
    } else if (s.type === "boolean") out[name] = /^(true|yes|1)$/i.test(v);
    else if (s.type === "object" || s.type === "array") {
      try {
        out[name] = JSON.parse(v);
      } catch {
        out[name] = v;
      }
    } else out[name] = v;
  });
  return out;
}

/** A tool result's content as text: text parts joined, other parts named. */
export function resultText(result: unknown, maxChars = 2000): { text: string; isError: boolean } {
  const r = (result ?? {}) as { content?: { type?: string; text?: string; mimeType?: string; resource?: { uri?: string; text?: string } }[]; structuredContent?: unknown; isError?: boolean };
  const parts = (r.content ?? []).map((c) => {
    if (c.type === "text") return c.text ?? "";
    if (c.type === "resource") return c.resource?.text ?? `(resource ${c.resource?.uri ?? ""})`;
    return `(${c.type ?? "part"}${c.mimeType ? ` ${c.mimeType}` : ""})`;
  });
  let text = parts.join("\n").trim();
  if (!text && r.structuredContent !== undefined) text = JSON.stringify(r.structuredContent);
  if (text.length > maxChars) text = `${text.slice(0, maxChars)} (cut at ${maxChars} characters)`;
  return { text: text || "(no content)", isError: !!r.isError };
}

/** Connects to an MCP server over Streamable HTTP and lists its tools. */
export async function connectMcp(url: string, o: McpOptions = {}): Promise<McpConnection> {
  const f = o.fetch ?? globalThis.fetch.bind(globalThis);
  const maxChars = o.maxChars ?? 2000;
  let session: string | null = null;
  let protocol = MCP_PROTOCOL;
  let nextId = 1;
  let agreed = false; // after initialize every request names the protocol version

  const headers = (): Record<string, string> => ({
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...(session ? { "mcp-session-id": session } : {}),
    ...(agreed ? { "mcp-protocol-version": protocol } : {}),
    ...(o.headers ?? {}),
  });

  async function post(body: object, signal?: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await f(url, { method: "POST", headers: headers(), body: JSON.stringify(body), ...(signal ? { signal } : {}) });
    } catch (e) {
      if ((e as Error)?.name === "AbortError") throw e;
      throw new McpError(`the mcp server at ${url} did not answer. it may be down, or it does not allow this page's origin (cors).`);
    }
    const sid = res.headers.get("mcp-session-id");
    if (sid) session = sid;
    return res;
  }

  async function request(method: string, params: object, signal?: AbortSignal): Promise<unknown> {
    const id = nextId++;
    const res = await post({ jsonrpc: "2.0", id, method, params }, signal);
    if (res.status === 404 && session) throw new McpError("the mcp session ended on the server. connect again.");
    if (!res.ok) throw new McpError(`the mcp server answered ${res.status} to ${method}.`);
    const type = res.headers.get("content-type") ?? "";
    const text = await res.text();
    const messages = type.includes("text/event-stream") ? sseMessages(text) : [JSON.parse(text) as RpcMessage];
    const m = messages.find((x) => x.id === id);
    if (!m) throw new McpError(`the mcp server sent no answer to ${method}.`);
    if (m.error) throw new McpError(`the mcp server refused ${method}: ${m.error.message}`, m.error.code);
    return m.result;
  }

  const init = (await request(
    "initialize",
    { protocolVersion: MCP_PROTOCOL, capabilities: {}, clientInfo: o.client ?? { name: "@hackbuild/agent", version: "0" } },
    o.signal,
  )) as { protocolVersion?: string; serverInfo?: { name?: string; version?: string } };
  if (init?.protocolVersion) protocol = init.protocolVersion;
  agreed = true;
  await post({ jsonrpc: "2.0", method: "notifications/initialized" }, o.signal);

  const listed: McpToolInfo[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r = (await request("tools/list", cursor ? { cursor } : {}, o.signal)) as { tools?: McpToolInfo[]; nextCursor?: string };
    listed.push(...(r?.tools ?? []));
    cursor = r?.nextCursor;
    if (!cursor) break;
  }

  async function call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    const r = resultText(await request("tools/call", { name, arguments: args }, signal), maxChars);
    if (r.isError) throw new ToolError(`${name} failed: ${r.text}`);
    return r.text;
  }

  const tools: Tool[] = listed.map((info) => ({
    name: info.name,
    description: (info.description ?? `the ${info.name} tool of the mcp server`).split("\n")[0]!.slice(0, 200),
    parameters: { type: "object", properties: info.inputSchema?.properties ?? {}, required: info.inputSchema?.required ?? [] },
    run: (args, ctx) => call(info.name, argsFor(info, args), ctx.signal),
  }));

  return {
    url,
    server: { name: init?.serverInfo?.name ?? "mcp", version: init?.serverInfo?.version ?? "" },
    get protocol() {
      return protocol;
    },
    listed,
    tools,
    call,
    async close() {
      if (!session) return;
      try {
        await f(url, { method: "DELETE", headers: headers() });
      } catch {
        // the server may be gone; the session ends with it
      }
      session = null;
    },
  };
}
