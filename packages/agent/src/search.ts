/**
 * A web search tool on the Tavily search API. The request goes from the
 * page straight to api.tavily.com with the key the user typed; the key is
 * never logged, and {@link maskKey} shows only its first and last 4
 * characters. The tool returns Tavily's short answer, when it gives one,
 * and the top results as title, address and an excerpt, cut to fit a
 * small model's context.
 */

import { ToolError, type Tool } from "./tools.js";

/** Options for {@link webSearchTool}. */
export interface WebSearchOptions {
  /** The Tavily API key, or a function that reads it when the tool runs. */
  key: string | (() => string);
  /** The fetch to use. Default: globalThis.fetch. */
  fetch?: typeof fetch;
  /** Results to ask for, 1 to 10. Default 5. */
  maxResults?: number;
  /** The whole result is cut to this many characters. Default 2400. */
  maxChars?: number;
  /** The tool name the model calls. Default `web_search`. */
  name?: string;
}

/** The Tavily search endpoint. */
export const TAVILY_URL = "https://api.tavily.com/search";

/** A key shown as its first 4 and last 4 characters. */
export function maskKey(key: string): string {
  const k = key.trim();
  return k.length <= 8 ? "*".repeat(k.length) : `${k.slice(0, 4)}...${k.slice(-4)}`;
}

/** A tool that searches the web for current information through Tavily. */
export function webSearchTool(o: WebSearchOptions): Tool {
  const f = o.fetch ?? globalThis.fetch.bind(globalThis);
  const n = Math.max(1, Math.min(10, Math.round(o.maxResults ?? 5)));
  const maxChars = o.maxChars ?? 2400;
  return {
    name: o.name ?? "web_search",
    description: "search the web for current information that the memory and the other tools do not have",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    async run([query], ctx) {
      const q = (query ?? "").trim();
      if (!q) throw new ToolError("there is nothing to search for.");
      const key = (typeof o.key === "function" ? o.key() : o.key).trim();
      if (!key) throw new ToolError("web search has no key. the user adds a tavily key in the tools tab.");
      let res: Response;
      try {
        res = await f(TAVILY_URL, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
          body: JSON.stringify({ query: q, max_results: n, search_depth: "basic", include_answer: true }),
          signal: ctx.signal,
        });
      } catch (e) {
        if ((e as Error)?.name === "AbortError") throw e;
        throw new ToolError("the web search did not answer. the connection may be down.");
      }
      if (res.status === 401 || res.status === 403) throw new ToolError("the web search refused the key. check the tavily key.");
      if (res.status === 429 || res.status === 432) throw new ToolError("the web search is over its limit for this key. try later.");
      if (!res.ok) throw new ToolError(`the web search answered ${res.status}.`);
      const data = (await res.json()) as { answer?: string; results?: { title?: string; url?: string; content?: string }[] };
      const lines: string[] = [];
      if (data.answer) lines.push(`answer: ${data.answer}`);
      for (const r of data.results ?? []) lines.push(`${r.title ?? "(no title)"} (${r.url ?? ""}): ${(r.content ?? "").replace(/\s+/g, " ").trim()}`);
      if (!lines.length) throw new ToolError(`the web has nothing on ${q}.`);
      const text = lines.join("\n");
      return text.length > maxChars ? `${text.slice(0, maxChars)} (cut at ${maxChars} characters)` : text;
    },
  };
}
