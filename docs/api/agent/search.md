# search

## Interfaces

### WebSearchOptions

Options for [webSearchTool](#websearchtool).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-fetch"></a> `fetch?` | (`input`, `init?`) => `Promise`\<`Response`\> | The fetch to use. Default: globalThis.fetch. |
| <a id="property-key"></a> `key` | `string` \| (() => `string`) | The Tavily API key, or a function that reads it when the tool runs. |
| <a id="property-maxchars"></a> `maxChars?` | `number` | The whole result is cut to this many characters. Default 2400. |
| <a id="property-maxresults"></a> `maxResults?` | `number` | Results to ask for, 1 to 10. Default 5. |
| <a id="property-name"></a> `name?` | `string` | The tool name the model calls. Default `web_search`. |

## Variables

### TAVILY\_URL

```ts
const TAVILY_URL: "https://api.tavily.com/search" = "https://api.tavily.com/search";
```

The Tavily search endpoint.

## Functions

### maskKey()

```ts
function maskKey(key): string;
```

A key shown as its first 4 and last 4 characters.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `key` | `string` |

#### Returns

`string`

***

### webSearchTool()

```ts
function webSearchTool(o): Tool;
```

A tool that searches the web for current information through Tavily.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `o` | [`WebSearchOptions`](#websearchoptions) |

#### Returns

[`Tool`](index.md#tool)
