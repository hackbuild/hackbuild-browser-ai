# Changelog

Versions follow semver per package; each package is published to npm under @hackbuild.

## 0.1.0 (unreleased)

### vision 0.3.2, ai-views 0.1.21, 2026-12-03

- Review fixes to 0.3.1. SlimSAM's decode output is a class instance,
  which the tensor walk does not enter, so its masks and scores still
  leaked; they are freed by name now. An embedding cache no longer
  reports an embedding as gone while it is still held under some key
  (set twice, or under two keys), and a freed embedding put back is not
  freed again. A segmenter's dispose leaves a cache the caller handed
  in alone. The test tensors throw when read after dispose, as
  onnxruntime's do, and the SAM fake returns a class instance; the new
  cases fail on 0.3.1.
- ai-views takes vision 0.3.2.

### vision 0.3.1, ai-views 0.1.20, 2026-12-03

- vision frees runtime tensors once they are read (audit item: SlimSAM,
  vision language and YOLO tensors were never disposed). A caption or
  an answer frees the processor's inputs, the generated ids and their
  slice; Janus-Pro the same; YOLO its input and every output; SlimSAM
  the processor's pixels after the encode and each prompt's inputs,
  masks and scores after its decode. A cached image embedding is freed
  when it leaves the cache (`EmbeddingCache` takes an `onEvict`,
  `promptSegmenter` a `release`), and not while a decode still reads
  it; disposing the segmenter frees what the cache holds. Tests count
  each dispose with fake tensors and fail on the code before.
- ai-views takes vision 0.3.1.

### character 0.1.5, 2026-12-03

- Review fixes to the lorebook matcher of 0.1.4. A repeat around an
  empty group (`(?:){1000000000}`) made the compiler loop for seconds
  or for good; compile steps now have a budget too. The state limit
  goes from 20,000 to 1,000 (a key with 19,000 states took 19.9 s on
  20,000 characters; now the largest accepted key takes about 150 ms
  there, measured), and compiled keys are kept between calls. Each
  character comparison (a class, `\w` and its kin, a case
  insensitive literal) is one anchored character tested on the native
  engine and remembered per character, so case folding with and
  without u matches the engine exactly; 0.1.4 differed on 14 review
  cases such as `[\u00b5]` against mu and `\u0390` against U+1FD3.

### character 0.1.4, 2026-12-03

- Lorebook regular expression keys run on a linear time matcher
  (`compileLore`, a Thompson NFA run as a Pike VM) instead of the
  browser's backtracking engine, so a key from a stranger's card such
  as `(a+)+$` cannot stall the page: on 20,000 characters it returns
  at once where a backtracking engine runs for longer than anyone
  waits. It takes the JavaScript syntax cards use, with the Annex B
  escapes, simple case folding under u and the u and i word
  characters; a key using backreferences, lookaround or the v flag,
  or one over 20,000 states, matches nothing. Checked against the
  native engine: 15,920 random patterns on 60 texts each and the key
  list in the tests, no disagreement (measured).

### Janus-Pro, Gemma 4 and Qwen3.5, 2026-12-02

- vision 0.3.0: Qwen3.5 0.8B and 2B as picker records on the existing
  transformers.js VLM loader (Qwen publishes no separate Qwen3.5-VL;
  every Qwen3.5 takes images), with pictures resized to 768 px on the
  long side first (quirk `maxImageSide`; a 12 MP photo was about 11.8k
  image tokens, review). Janus-Pro 1B reads pictures through its own
  loader (`janusLoader`, MultiModalityCausalLM). `endpointVlm` and
  `endpointVisionProvider` ask an OpenAI style endpoint with image_url
  parts; `ENDPOINT_RECORDS` hold Janus-Pro-7B (llama-server with its
  vision projector; 7B is over 4 GB at q4, so it runs off the tab),
  gemma4:e4b and qwen3.5:9b (Ollama). The key never reaches an error
  message, a VideoFrame's display size is read, records that are not
  vision go to the hub's other remote factory, and ask and caption pass
  the caller's signal into the model (review).
- imagegen 0.3.0: Janus-Pro 1B draws 384 pixel pictures (pipeline
  "janus", `janusImageLoader`); it stops between tokens on the signal,
  counts only generated tokens and reports `seeded: false`, since the
  runtime samples on its own (review).
- models 0.2.5: Gemma 4 E2B on WebLLM (0.2.86 or later lists it) and as
  ggml-org's GGUF, Qwen3.5 0.8B and 2B on WebLLM and 0.8B as GGUF. The
  0.8B WebLLM record tries q4f32 first: q4f16 answered "im ... a
  soldering iron for junction?" on an Apple M1 (measured).
- ai-views 0.1.19: loads WebLLM 0.2.89, registers both Janus loaders,
  fetches no CLIP tokenizer for Janus, and a WebLLM rung's own build id
  wins, so the q4f32 fallback loads the q4f32 build (review).
- Real runs on an Apple M1, headless Chrome 150 (research probe
  new-models.mjs, measured): Qwen3.5 0.8B vision 22.9 s with the load,
  then 1.2 s; Janus-Pro 1B vision 76.9 s, then 21.2 s, and a picture in
  33.0 s after a 57.2 s load; Gemma 4 E2B vision 160.5 s, then 9.8 s;
  Gemma 4 E2B chat load 61.3 s, answer 9.0 s; Qwen3.5 2B chat load
  24.4 s, answer 4.5 s. The GGUF records and the endpoint records were
  not run against real weights or servers here.
- devices, embed, listen, notes, speak, stems, transcribe and
  ai-elements move pins.

### chat takes any newer WebLLM, 2026-12-01

- chat 0.1.4: the optional peer is `@mlc-ai/web-llm >=0.2.84`; 0.1.3
  pinned 0.2.84 exactly and refused 0.2.89 (ERESOLVE, measured). The
  model list comes from the caller's own WebLLM module, so model
  libraries match its runtime, and the cache layout webllmCache reads
  (database names, store, key) and the progress texts webllmPhase reads
  are the same in 0.2.84 and 0.2.89 (read from both packages). The peer
  test now keeps no exception. loadWebLLM asked for the IndexedDB cache
  with `useIndexedDBCache`, which neither release reads: WebLLM kept its
  files in the Cache API and webllmCache listed nothing (review). It now
  sets `cacheBackend: "indexeddb"`, which both read. structured 0.1.4, act 0.1.4, agent 0.1.6,
  ai-views 0.1.18 and ai-elements 0.2.13 move pins.

### speak takes any newer bellows, 2026-12-01

- speak 0.1.6: the optional peer is `bellows-voice >=0.7.3`, with no
  ceiling, and the `bellowsjs` peer is gone. speak imports neither (the
  bellows engine reads what your loader returns by shape) and
  bellows-voice declares its own bellowsjs range, but 0.1.5 pinned both
  exactly, so a page with the newest bellowsjs (0.5.2) met an npm peer
  conflict. The workspace tests now run on bellowsjs 0.5.2. A tool test
  keeps every peer outside @hackbuild a range, chat's WebLLM pin kept by
  name with its reason. ai-views 0.1.17 and ai-elements 0.2.12 move pins.

### Pinned image graphs, 2026-11-30

- models 0.2.4: `webnn/sdxl-turbo` (its four q4f16 graphs) and
  `microsoft/stable-diffusion-v1.5-webnn` (its three graphs) are pinned to
  a commit with each file's SHA-256 and size (vendor: the hub's LFS oids;
  sizes equal the records' listing). sdxl-turbo and sd-1.5 now load from
  that commit and are checked, where they read `main` unchecked before.
- The packages that pin models exactly move with it: ai-views 0.1.16,
  devices 0.1.6, embed 0.1.7, imagegen 0.2.5, listen 0.1.7, notes 0.1.5,
  speak 0.1.5, stems 0.1.6, transcribe 0.1.6, vision 0.2.4, ai-elements
  0.2.11. Their READMEs link the suite's current pages.

### Review cleanups, 2026-11-30

- ai-views 0.1.15: imports the split left unused are gone (one was a
  value import that stayed in the build) and so is an unused element
  lookup in the mask studio; ai-elements 0.2.10 moves its pin. weights
  drops an unused type import; its build is byte for byte 0.1.4, so it
  is not released again. The transcribe example's check keys each leg
  by the device asked for and reads the rung of the hub it ran on.

### One file per concern, 2026-11-30

- weights 0.1.4: the resumable range download leaves the store for
  `download.ts`, and the contract for `types.ts`. ai-views 0.1.14: the mask
  studio's types, pixel helpers, overlay paint, pinch and keys, and the
  rail, verb row and rack mounts each get a file. The public exports are
  the same. devices, embed, stems, transcribe, vision, listen and
  ai-elements move their pins.

### Agent tools from MCP servers and the web, 2026-11-30

- agent 0.1.4 to 0.1.5: `connectMcp` (Streamable HTTP MCP client, its
  tools as agent tools) and `webSearchTool` (Tavily, the key kept in the
  page, `maskKey`). Tested against fakes only.

### SDXL-Turbo runs, 2026-11-30

- imagegen 0.2.3 to 0.2.4: SDXL-Turbo made a picture on its real weights
  (Apple M1, headless Chrome, 1 step at 512 px in 9,966 ms, measured), so
  its picker record no longer carries `unrunnable`; SD-Turbo's first real
  run is recorded too (2 steps in 9,175 ms, measured). ai-views 0.1.13
  and ai-elements 0.2.8 move their pins; the ai-views test of a greyed
  row uses SD 1.5.

### Image model exports read, 2026-11-30

- imagegen 0.2.2 to 0.2.3: `floatsOf` decodes only `Uint16Array` half
  bits; onnxruntime-web 1.27 gives float16 outputs as a `Float16Array`
  of values where the browser has one, which it used to decode twice,
  and the SD pipeline reads its outputs through it too. The SD-Turbo
  export's tokenizer pads with id 0, so `ImageForm.pad` and
  `GenerateOptions.pad` were added and its form sets `pad: 0` (measured
  from its tokenizer files). The SD 1.5 record named folder paths its
  repo does not have; it now names the root files and carries
  `unrunnable`, since that UNet is fixed at batch 2 with fp16 inputs
  (measured from the graph). `XlIo.ids2` has its own doc comment; the
  README count of the SDXL-Turbo graph read is corrected to 13 inputs
  and outputs, 12 dtypes matched. ai-views 0.1.12 and ai-elements
  0.2.7 move their pins.

### SDXL-Turbo graph names, 2026-11-29

- imagegen 0.2.1 to 0.2.2: the four `webnn/sdxl-turbo` graphs were read
  (measured); the second text encoder takes int64 `input_ids`, so
  `XL_IO` gained `ids1` and `ids2` (default int32) and the record sets
  `ids2: "int64"`. ai-views 0.1.11 moves its imagegen pin with it, and ai-elements 0.2.6
  its ai-views pin.

### Explorer libraries, 2026-11-25

- models 0.2.1 to 0.2.2: `phi-4-mini-reasoning-gguf`, Phi-4 mini
  reasoning on five wllama shards (2349 MiB, vendor; MIT), pinned.
- vision 0.1.3 to 0.2.0: `detectAt(hub, image, "n" | "s" | "m")` over
  the YOLOv10 records with the end to end decode (`decodeYoloEnd2End`)
  and NMS; `segmentEverything` and `decodeFastSam` (prototype masks,
  class agnostic NMS) returning `Instance` rows, `instanceAt`; the
  `./select` subpath re-exports the hackbuild-ui wand, flood, lasso,
  polygon, rectangle and ellipse rasterisers as vision masks
  (hackbuild-ui 0.10 an optional peer); `edgeMask`, `thresholdMask`,
  `autoThresholdMask`, `colourClusters`, `clusterMask`; `exportInstances`
  writes cutout and mask PNGs and a JSON of boxes.
- imagegen 0.1.3 to 0.2.0: `generateXl` runs SDXL-Turbo (two encoders,
  pooled embeddings, time ids, fp16 edges); the `sdxl-turbo` record
  names the real `onnx/*_q4f16.onnx` files and loads by id through
  `loadImagegen`. It stays listed as not run yet.
- depth-mesh 0.1.2 to 0.2.0: `toThreeMf` writes multi colour 3MF in
  the Orca and Bambu dialect with an extruder per part; `reliefParts`
  cuts a relief by height bands or masks; `glbMesh`, `modelDepth` and
  `depthImage` give the photo path a depth map from a posed GLB.
- ai-views, devices, embed, listen, notes, speak, stems, transcribe: the
  models, vision and imagegen pins move with them.

### Planner no answer, 2026-11-24

- agent 0.1.1 to 0.1.2: the planner chain drops a tier whose every reply
  was empty with the new `DropReason` `no-answer` instead of `invalid`;
  `dropLine` reads "had no answer for that". Other reasons are unchanged.

### Sealed sinks, 2026-11-24

- memory 0.1.1 to 0.1.2: `sealedSink` wraps a `MemorySink` and seals
  item text and metadata, vectors and kv values with AES-GCM. The
  `./seal` subpath exports `makeLock`, `verifyLock`, `deriveKey`,
  `cachedKey`, `forgetKey`, `seal`, `open`, `sealBytes`, `openBytes`
  and `isSealed`: PBKDF2 SHA-256 at 210,000 iterations once per session,
  a fresh salt and iv on every write, Web Crypto only. There is no
  recovery for a lost password. The scope table write is awaited before
  `add` and `import` return.
- character 0.1.1 to 0.1.2: the profile gains an optional `lock`
  record (`algo`, `iterations`, `salt`, `hash`); `migrate` leaves it out
  when absent, so older files stay valid.
- act, agent, ai-elements, converse, embed: the memory pin moves to
  0.1.2.

### Patch releases, 2026-11-24

- every package 0.1.0 to 0.1.1: the tarball gains `how.ts`, the shared
  how to use record, and internal pins move to 0.1.1.
- ai-elements: the shadow root sheet keeps only the class layer rules the
  elements can match, written on every build by `tools/gen-hb-sheet.mjs`
  from the element sources. Main entry gzip 48,077 to 14,162 bytes,
  single file 51,187 to 17,208 bytes (measured). Generated from
  hackbuild-ui 0.9.3.

### Height sources and photo to relief, 2026-11-24

- depth-mesh: `HEIGHT_SOURCES` names depth, brightness and inflate
  silhouette, each with its params; `brightnessHeight`,
  `inflateHeight`, `depthHeight`; `photoRelief` takes a photo and a
  source and returns the closed solid with the relief bench's width,
  base, height, gamma, background cut, smoothing and invert, a relief
  mask, the erase and restore brushes and keep largest, falling back to
  brightness with a note when depth fails.

### Segment prompts, mask operations and export, 2026-11-24

- vision: `segment` takes a box and negative points; `EmbeddingCache`
  keeps one embedding per image, keyed by a caller hash or the image,
  and can be passed in to see and drop entries; `promptSegmenter` builds
  a cached segmenter from an encoder and a decoder; SlimSAM scores are
  clamped to 0 to 1.
- vision: mask operations (union, intersect, subtract, invert,
  threshold, feather, dilate, erode, largest piece) and export (grey PNG,
  cutout PNG with alpha, SVG outline, COCO run length JSON).

### Conversation core, 2026-11-24

- converse: new package. `createConversation` with send, stop, redo,
  edit, remove, speak, restore, clear, prewarm and an event stream;
  `buildMessages` with the history rules; `createChatStore` with the
  restored guard and a 600 ms debounce; the session schema.
- chat: the session schema moved to `@hackbuild/converse`; chat
  re-exports it for one version.

### Chat catalogue rows, 2026-11-24

- models: `CATALOG` gains 19 chat rows (9 WebLLM, 8 GGUF, 2
  transformers.js) and holds 26 chat rows; every chat row has a download
  size measured by HEAD requests, the owner's label as `badge` and a
  catalogue `group`. The abliterated and uncensored GGUF builds are kept
  with `censorship` set. Licences are the model card field or the design
  harvest's string, unverified.
- models: `suggestDefaults` offers downloads from the `START_GROUP`
  group when the catalogue has one.
- tools: `pin-weights.mjs` takes `[repo, regex]` entries and `--add`;
  the new GGUF and ONNX repos are pinned with the hub's SHA-256.

### Weights rows, failure copy, stats and sessions, 2026-11-24

- weights: `downloads()` and `onDownloads(fn)` for one row per
  download, `cancel(key)` for every waiter with parts kept, `persist()`
  and `persisted()`. Each download runs under a Web Lock per key, so two
  pages of one origin fetch a key once (row 60 of
  docs/browser-checks.md, now pass).
- models: `hub.onLoad(fn)` with fetch, compile, warm, ready and failed
  steps per model, `ctx.report` for factories; `suggestDefaults(env,
  input)` and `pickModel` with one reason per field.
- devices: `humanError(e)`, `humanError("mic", e)` and
  `humanError("camera", e)`; transformers.js progress reaches
  `hub.onLoad`.
- chat: `ChatResult.stats` (tokens with their source word, first token,
  tokens per second, total); `engine.prewarm(messages)` with a wllama
  zero token completion; the versioned session schema with import,
  export, history and markdown; `webllmPhase` and `webllmCache` in
  `@hackbuild/chat/webllm`.
- listen: the `CONVERSATION` machine preset (900 ms, vendor) and
  `dropWhileTalking`.

### Catalogue facts, 2026-11-24

- models: `ModelRecord` gains `params`, `quant`, `vramMB` with
  `vramSource`, `censorship`, `tags`, `tier`, `family` and `note`; the
  chat rows of `CATALOG` carry them, VRAM as the WebLLM catalogue states
  it (vendor). `budgetFor(env)`, `fitOf(record, env, estimate)`,
  `PRESETS` with `presetTotal` (phone, laptop, desktop; totals computed
  from the records) and `ggufFacts(fileName)`.

### Shared origin check, 2026-11-24

- tools: `check-origin.mjs` (`npm run check:origin`) serves two paths
  from one local host in headless Chrome. Measured: a store entry on
  opfs, idb and cache, a WebLLM `webllm/model` entry and a
  `transformersCache` put are each read from the other path; two pages
  asking for one key at once fetch it twice. Rows 58 to 60 of
  docs/browser-checks.md.

### hackbuild-ui pin, 2026-11-23

- examples: hackbuild-ui 0.4.3 to 0.5.0 at commit 5211c3a, pinned by
  hackbuild-ui `tools/pin-ui.mjs`; `tools/vendor/hackbuild-ui.pin` records
  version, commit and sha-256, and `npm run ui:check` (run in CI before
  `npm ci`) checks the tarball, SHA256SUMS, package.json and the lockfile
  against it.
- ai-elements: the shadow sheet regenerated from the 0.5.0 class layer:
  hover styles only on a fine pointer, 44 px segment buttons, fold
  summaries and check rows on phones and touch screens. The sheet carries
  the whole layer, minds classes included, so `dist/index.js` grows from
  21,471 to 23,538 bytes gzip (measured); the size budget is rewritten.

### Release readiness, 2026-11-23

- ci: `packages` job packs every package and runs the files allowlist,
  manifest, peer, publint, attw and gzip size budget checks
  (`tools/lint-packages.mjs`, `tools/size-budget.json`); README size
  tables are generated from the budget. `npm run build` now also writes
  the single file builds, so every tarball carries `dist/single/`, and
  unpkg and jsdelivr point at `dist/single/index.iife.js`. `browser` job
  loads all 33 single file builds from file:// in headless Chrome. The
  `unit` job summary names every skipped test, the two local fixture
  suites included. lint-authors requires authors in every Cargo.toml.
- Changesets for versions and package changelogs; `release.yml` runs on
  manual dispatch only, packs and uploads the tarballs, and publishes
  nothing.
- Verified on macOS 12: publint and attw clean on all 23 tarballs, 33 of
  33 single file builds load in headless Chrome. Not verified until the
  push: the Linux runner.

- repository scaffold: rules, hooks, voice and commit linters, CI.
- ai-env: capability probe, file:// safe ESM import, worker ladder.
- weights: one store over opfs, cache storage and indexeddb parts with resume, sha-256 and multi file repos.
- models: registry records with ladders, quirks and licences, a hub with a memory budget, gpu queue and stub mode.
- memory: rust wasm core for bm25, cosine and rrf with linear and organic scorers; indexeddb persistence, token budgeted assembly, prefix stable injection, recall trace, export.
- chat: one streaming engine over webllm, wllama, transformers.js, the prompt api and remote endpoints; role normalization, think stripping, schema fallback.
- structured: constrained, prompt, native, tags and lines modes with schema sanitizer, loose fallback, json repair, guards and a streaming tag parser.
- devices: rung builders and one hub factory each for onnxruntime-web and transformers.js, pinned runtime loading, progress merging.
- audio-dsp: rust wasm dsp core with native and wasm parity, a hysteresis gate, overlap add, and txt, srt, vtt, json, lrc, wav, midi and zip writers. Verified: the writers reproduce an earlier transcription tool's exports byte for byte on the owner's local fixtures only; CI has no fixtures and skips that suite.
- transcribe: the quiet speech front end, reels and source map, whisper and moonshine records, phantom filter matching the earlier tool's drops, live segmenter, web speech adapter.
- vision: depth, detection, segmentation, landmarks with a fallback chain, captions and questions through the hub; mediapipe and face-api providers, an external yolo decoder, a perception loop and result cache.
- depth-mesh: rust wasm core for point clouds, relief solids, surface nets, icp and silhouette carving with native and wasm parity; stl, obj and ply export.
- models: run scheduling (minimum interval, idle only, frame time budget, wait or skip) and a busy state, for models that share the gpu with a scene; vision and transcribe pass it through, vision adds a rate capped readback loop.
- stems: htdemucs fast and slow tiers through the hub with an own overlap add runner.
- notes: basic pitch runner on tfjs with a webgl to cpu ladder, note decoding and refinement, drums, tempo and grid fit.
- biosignal: rust wasm riemannian tangent space classifier with zero phase filters, leak free cross validation and json export, with native and wasm parity.
- media: audio decode at a target rate, keyframes by scene change, recording with a mime ladder.
- character: rust wasm core and native cli for character card v2 and v3 in json, png text chunks and charx, with upgrade, downgrade, validation and a versioned profile extension for avatar, voice and actions; native and wasm parity.
- single file builds per package entry (`npm run bundle`): an ESM file for http pages and an IIFE file for file:// pages, and the list of browser and model checks. Verified: 33 of 33 IIFE files load from file:// in Chrome 150 (measured).
- examples: ten pages published to GitHub Pages, each stating the weight licence before a model loads, with `npm run examples:check` driving them in Chrome. Verified: Chrome 150 on an Apple M1 only; Safari and Firefox not run.
- speak: the bellows voice (bellows-voice 0.8.0 on bellowsjs 0.5.x, MIT, no weights). Verified: same samples for one seed through the npm package (test); not listened to by a person.
- vision: Depth Anything in a worker for scenes, limited to registered depth records. Verified: a fake runtime in unit tests and one Chrome run; not looked at by a person.
- fixes after the 2026-11-23 audit: 44.1 kHz input resampled to 16 kHz, memory vector reuse, resume validator and shared aborts, pinned model commits with SHA-256, Kokoro's GPL phonemizer opt in, the Pocket build pinned and hashed, the inline worker rung opt in, the wasm toolchain pinned and built in CI, and the rest listed in the audit's fixed section. Verified: unit tests and CI; browser rows as docs/browser-checks.md says.
- embed: model2vec static embedder in plain typescript and a transformers.js minilm adapter, both with a fingerprint id, and hub records.
- speak: engine chain over kokoro, pocket tts and web speech with first clause streaming, gapless playback, a watchdog and text offsets for cues and lip sync.
- listen: vad state machine with silero and energy sources, a transcribe adapter and barge in by a threshold swap while speaking.
- act: speech timeline cues with names constrained per avatar, a strict resolver, a gbnf and json schema grammar, hybrid sentence inference and replay.
- agent: perceive, recall, decide, act, reflect turn with a forced json tool loop, escalation, a reflex brain, persistent goals, budgeted context and a plan cache.
- imagegen: sd-turbo on onnxruntime-web with a seeded euler scheduler on trailing timesteps.
- ai-elements: model picker, download bar, status pills, chat panel and memory inspector as web components registered by define().
- examples and ai-elements on the hack.build design system: the example pages load the hackbuild-ui 0.4.3 class layer and its inlined fonts from the vendored tarball (`tools/vendor`, sha-256 checked in CI) in place of their own theme, mobile first from a 360 px phone. The ai-elements shadow roots adopt the same layer as one constructable stylesheet with every token falling back to its hackbuild-ui value; `--hb-ok` and `--hb-warn` no longer shadow the design system's tokens, the 0.1.0 theme tokens and the dark theme are gone (the ai-elements README maps them).
