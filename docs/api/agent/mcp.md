# mcp

## Classes

### McpError

An MCP request the server refused or could not answer, with the JSON-RPC code when there is one.

#### Extends

- `Error`

#### Constructors

##### Constructor

```ts
new McpError(message, code?): McpError;
```

###### Parameters

| Parameter | Type | Default value |
| ------ | ------ | ------ |
| `message` | `string` | `undefined` |
| `code?` | `number` \| `null` | `null` |

###### Returns

[`McpError`](#mcperror)

###### Overrides

`Error.constructor`

#### Properties

| Property | Modifier | Type | Default value |
| ------ | ------ | ------ | ------ |
| <a id="property-code"></a> `code` | `readonly` | `number` \| `null` | `null` |

## Interfaces

### McpConnection

A live connection: the server's name, the agreed protocol, its tools as agent tools, a direct call and close.

#### Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="property-listed"></a> `listed` | `readonly` | [`McpToolInfo`](#mcptoolinfo)[] | The server's tools, listed at connect. |
| <a id="property-protocol"></a> `protocol` | `readonly` | `string` | - |
| <a id="property-server"></a> `server` | `readonly` | `object` | - |
| `server.name` | `public` | `string` | - |
| `server.version` | `public` | `string` | - |
| <a id="property-tools"></a> `tools` | `readonly` | [`Tool`](index.md#tool)[] | The same tools as agent tools. |
| <a id="property-url"></a> `url` | `readonly` | `string` | - |

#### Methods

##### call()

```ts
call(
   name, 
   args, 
   signal?
): Promise<string>;
```

Calls a tool with named arguments; resolves to its text, throws ToolError when the server marks the result an error.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `name` | `string` |
| `args` | `Record`\<`string`, `unknown`\> |
| `signal?` | `AbortSignal` |

###### Returns

`Promise`\<`string`\>

##### close()

```ts
close(): Promise<void>;
```

Ends the session on the server where it keeps one.

###### Returns

`Promise`\<`void`\>

***

### McpOptions

Options for [connectMcp](#connectmcp).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-client"></a> `client?` | `object` | The name and version this client gives the server. Default `@hackbuild/agent`. |
| `client.name` | `string` | - |
| `client.version` | `string` | - |
| <a id="property-fetch"></a> `fetch?` | (`input`, `init?`) => `Promise`\<`Response`\> | The fetch to use. Default: globalThis.fetch. |
| <a id="property-headers"></a> `headers?` | `Record`\<`string`, `string`\> | Extra request headers, such as an `Authorization` bearer for the server. |
| <a id="property-maxchars"></a> `maxChars?` | `number` | A tool result longer than this is cut, so a small model's context holds it. Default 2000 characters. |
| <a id="property-signal"></a> `signal?` | `AbortSignal` | Stops the connect. |

***

### McpToolInfo

One tool as the server lists it.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-description"></a> `description?` | `string` |
| <a id="property-inputschema"></a> `inputSchema?` | `object` |
| `inputSchema.properties?` | `Record`\<`string`, \{ `description?`: `string`; `type?`: `string`; \}\> |
| `inputSchema.required?` | `string`[] |
| `inputSchema.type?` | `string` |
| <a id="property-name"></a> `name` | `string` |

## Variables

### MCP\_PROTOCOL

```ts
const MCP_PROTOCOL: "2025-06-18" = "2025-06-18";
```

The protocol version this client asks for; the server may answer with another it supports.

## Functions

### argsFor()

```ts
function argsFor(info, args): Record<string, unknown>;
```

Positional string arguments onto an input schema, each cast to its property's type.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `info` | [`McpToolInfo`](#mcptoolinfo) |
| `args` | readonly `string`[] |

#### Returns

`Record`\<`string`, `unknown`\>

***

### connectMcp()

```ts
function connectMcp(url, o?): Promise<McpConnection>;
```

Connects to an MCP server over Streamable HTTP and lists its tools.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `url` | `string` |
| `o?` | [`McpOptions`](#mcpoptions) |

#### Returns

`Promise`\<[`McpConnection`](#mcpconnection)\>

***

### resultText()

```ts
function resultText(result, maxChars?): object;
```

A tool result's content as text: text parts joined, other parts named.

#### Parameters

| Parameter | Type | Default value |
| ------ | ------ | ------ |
| `result` | `unknown` | `undefined` |
| `maxChars?` | `number` | `2000` |

#### Returns

`object`

| Name | Type |
| ------ | ------ |
| `isError` | `boolean` |
| `text` | `string` |

***

### sseMessages()

```ts
function sseMessages(body): RpcMessage[];
```

The JSON-RPC messages in a server sent events body: each event's data lines joined.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `body` | `string` |

#### Returns

`RpcMessage`[]
