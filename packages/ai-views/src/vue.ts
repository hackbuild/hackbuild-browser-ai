/**
 * @hackbuild/ai-views/vue: the views as Vue 3 components. Each one mounts
 * the same function the custom element does on a host that shows as
 * `.hb-view` (display contents), so the look is one code path; props in, events out.
 * Vue is an optional peer: only this entry imports it.
 */

import { defineComponent, h, onBeforeUnmount, onMounted, ref, shallowRef, watch, type PropType } from "vue";
import type { Env } from "@hackbuild/ai-env";
import type { Mounted } from "./dom.js";
import type { ChatList as ChatListState, ChatThread } from "./chat.js";
import type { Job } from "./jobs.js";
import { useModelPick, type JobsPick, type Loader, type ModelPick } from "./pick.js";
import type { TranscribeQueue as Queue } from "./transcribe.js";
import type { FrameResults } from "./frame.js";
import { mountModelJobs, mountModelSelect } from "./mount-model.js";
import { mountChatList, mountChatPane, mountComposer, mountContextMeter } from "./mount-chat.js";
import { mountExportMenu, mountTranscribeDrop, mountTranscribeQueue, mountTranscriptExports, mountTranscriptView, type TranscribeDropHandle } from "./mount-transcribe.js";
import { mountMemoryPane, mountPersonaRack, mountSessionMenu, mountSourcesDrop, mountVoiceClone, mountVoiceRow, type MemoryLike, type MemoryPaneHandle, type MemoryPaneOptions, type SourcesDropOptions } from "./mount-talk.js";
import type { Speaker } from "./speaker.js";
import type { PersonaRack as PersonaState, VoiceRow as VoiceState } from "./talk.js";
import { mountMaskRack, mountMaskStudio, mountMaskTools, mountMaskVerbs, type MaskModels, type MaskStudio as Studio } from "./mount-mask.js";
import { mountMemoryInspector, type RecallLike } from "./memory.js";
import { mountCameraFeed, mountFrameView, type CameraFeed as Feed, type FrameView as View } from "./mount-frame.js";

// .hb-view of hackbuild-ui: display contents, so the parts sit in the layout region
const contents = { class: "hb-view" };

/** A component whose host runs `mount` once it is in the document, and again when `deps` change. */
type Emit = (e: any, ...a: unknown[]) => void;
function hosted<P>(setupMount: (host: HTMLElement, props: P, emit: Emit) => Mounted, deps: (props: P) => unknown[] = () => []) {
  return (props: P, { emit }: { emit: Emit }) => {
    const el = ref<HTMLElement | null>(null);
    let m: Mounted | null = null;
    const run = () => {
      m?.dispose();
      if (el.value) m = setupMount(el.value, props, emit);
    };
    onMounted(run);
    watch(() => deps(props), run);
    onBeforeUnmount(() => m?.dispose());
    return () => h("div", { ...contents, ref: el });
  };
}

/** Vue component for a model picker of one job; emits `pick`, `choose`, `loaded` and `failed`. */
export const ModelSelect = defineComponent({
  name: "ModelSelect",
  props: {
    /** The job to pick for when no pick is passed: chat, voice, transcribe, detect and the rest. */
    job: { type: String as PropType<Job>, default: "chat" },
    /** A picker made with useModelPick, shared with the code that uses the model. Without one the view makes its own and emits it as `pick`. */
    pick: { type: Object as PropType<ModelPick>, default: undefined },
    variant: { type: String as PropType<"line" | "chip">, default: "line" },
    go: { type: Boolean, default: true },
    /** What this machine can run, from probe(); rows it cannot run say why. Used only when no pick is passed. */
    env: { type: Object as PropType<Env>, default: undefined },
    /** Fetches and starts the chosen model, such as jobLoader(job). Used only when no pick is passed. */
    loader: { type: Function as PropType<Loader>, default: undefined },
  },
  emits: ["choose", "pick", "loaded", "failed"],
  setup: hosted<{ job: Job; pick?: ModelPick | undefined; variant: "line" | "chip"; go: boolean; env?: Env | undefined; loader?: Loader | undefined }>(
    (host, p, emit) => {
      const pick = p.pick ?? useModelPick(p.job, { ...(p.env ? { env: p.env } : {}), ...(p.loader ? { loader: p.loader } : {}) });
      emit("pick", pick);
      const was = new Map(pick.snapshot().rows.map((r) => [r.id, r.state]));
      const off = pick.subscribe((s) => {
        emit("choose", s.chosen);
        for (const r of s.rows) {
          if (was.get(r.id) === "loading" && r.state === "loaded") emit("loaded", r.id, pick.result(r.id));
          if (was.get(r.id) === "loading" && r.state === "error") emit("failed", r.id, pick.error(r.id));
          was.set(r.id, r.state);
        }
      });
      const m = mountModelSelect(host, pick, { variant: p.variant, go: p.go });
      return { dispose: () => (off(), m.dispose()) };
    },
    (p) => [p.job, p.pick, p.variant, p.go],
  ),
});

/** Vue component for the turns of a chat thread. */
export const ChatPane = defineComponent({
  name: "ChatPane",
  props: {
    /** The thread to draw, from chatThread or a chatList's thread. */
    thread: { type: Object as PropType<ChatThread>, required: true },
    /** The reply's name in its head. */
    name: { type: String, default: "reply" },
    /** The empty state's line, shown until the first turn. */
    emptyName: { type: String, default: "what are we working on?" },
    /** A plain note under the empty state's line. */
    emptyNote: { type: String, default: "" },
  },
  setup: hosted<{ thread: ChatThread; name: string; emptyName: string; emptyNote: string }>(
    (host, p) => mountChatPane(host, p.thread, { name: p.name, emptyName: p.emptyName, emptyNote: p.emptyNote }),
    (p) => [p.thread],
  ),
});

/** Vue component for the message box of a chat thread. */
export const Composer = defineComponent({
  name: "Composer",
  props: {
    /** The thread a message goes to. */
    thread: { type: Object as PropType<ChatThread>, required: true },
    /** The box's placeholder. */
    placeholder: { type: String, default: "say something" },
  },
  setup: hosted<{ thread: ChatThread; placeholder: string }>((host, p) => mountComposer(host, p.thread, { placeholder: p.placeholder }), (p) => [p.thread]),
});

/** Vue component for the drop zone that becomes the transcript; emits `sample` and `drop` (the handle, whose `pick` opens the file picker). */
export const TranscribeDrop = defineComponent({
  name: "TranscribeDrop",
  props: {
    /** The queue from transcribeQueue: files, their transcripts, edits and undo. */
    queue: { type: Object as PropType<Queue>, required: true },
    /** The file types the picker offers; a drop takes any audio or video. */
    accept: { type: String, default: "audio/*,video/*" },
    /** A sample button's label; empty hides it. A press emits `sample` for the page to queue one. */
    sampleLabel: { type: String, default: "" },
    /** The zone's line before anything is dropped. */
    title: { type: String, default: "" },
    /** A plain note under the line. */
    note: { type: String, default: "" },
    /** Add a "choose a folder" button; a dropped folder is read whole either way. */
    folders: { type: Boolean, default: false },
    /** Show the lines the cleanup dropped (repeats, phantom text), struck through. */
    showDropped: { type: Boolean, default: false },
  },
  emits: ["sample", "drop"],
  setup: hosted<{ queue: Queue; accept: string; sampleLabel: string; title: string; note: string; folders: boolean; showDropped: boolean }>(
    (host, p, emit) => {
      const d: TranscribeDropHandle = mountTranscribeDrop(host, p.queue, {
        accept: p.accept,
        folders: p.folders,
        showDropped: p.showDropped,
        ...(p.title ? { title: p.title } : {}),
        ...(p.note ? { note: p.note } : {}),
        ...(p.sampleLabel ? { sampleLabel: p.sampleLabel, onSample: () => emit("sample") } : {}),
      });
      emit("drop", d);
      return d;
    },
    (p) => [p.queue, p.showDropped],
  ),
});

/** Vue component for the export menu of a transcribe queue: four formats, copy, all as zip, undo and redo. */
export const ExportMenu = defineComponent({
  name: "ExportMenu",
  props: {
    /** The queue from transcribeQueue: files, their transcripts, edits and undo. */
    queue: { type: Object as PropType<Queue>, required: true },
    /** The tool name written into an export's header and the zip manifest. */
    tool: { type: String, default: "" },
    /** Make the main export button the pink action. */
    go: { type: Boolean, default: false },
  },
  setup: hosted<{ queue: Queue; tool: string; go: boolean }>((host, p) => mountExportMenu(host, p.queue, { go: p.go, ...(p.tool ? { tool: p.tool } : {}) }), (p) => [p.queue, p.go]),
});

/** Vue component for a memory pane over a store; emits `pane` with the handle (refresh, used). */
export const MemoryPane = defineComponent({
  name: "MemoryPane",
  props: {
    /** The store to show: a @hackbuild/memory store or anything with the same list, edit and forget calls. */
    memory: { type: Object as PropType<MemoryLike>, required: true },
    /** The pane's heading. */
    name: { type: String, default: "memory" },
    by: { type: String as PropType<"source" | "kind">, default: "source" },
    kinds: { type: Object as PropType<Record<string, string>>, default: undefined },
    exportLabel: { type: String, default: "export" },
    acts: { type: Array as PropType<MemoryPaneOptions["acts"]>, default: undefined },
  },
  emits: ["pane", "change", "act"],
  setup: hosted<{ memory: MemoryLike; name: string; by: "source" | "kind"; kinds?: Record<string, string> | undefined; exportLabel: string; acts?: MemoryPaneOptions["acts"] | undefined }>(
    (host, p, emit) => {
      const m: MemoryPaneHandle = mountMemoryPane(host, p.memory, { name: p.name, by: p.by, exportLabel: p.exportLabel, onChange: () => emit("change"), onAct: (id) => emit("act", id), ...(p.kinds ? { kinds: p.kinds } : {}), ...(p.acts ? { acts: p.acts } : {}) });
      emit("pane", m);
      return m;
    },
    (p) => [p.memory],
  ),
});

/** Vue component for a sources drop: files and folders into memory through `ingest`. */
export const SourcesDrop = defineComponent({
  name: "SourcesDrop",
  props: {
    /** @hackbuild/memory `ingest(mem, files, o)` bound to a store; resolves to the files and parts read. */
    ingest: { type: Function as PropType<SourcesDropOptions["ingest"]>, required: true },
    /** The file types the picker offers; empty takes text, markdown, csv, json, html, pdf, docx, zip and eml. */
    accept: { type: String, default: "" },
  },
  setup: hosted<{ ingest: SourcesDropOptions["ingest"]; accept: string }>((host, p) => mountSourcesDrop(host, { ingest: p.ingest, ...(p.accept ? { accept: p.accept } : {}) }), (p) => [p.ingest]),
});

/** Vue component for a persona rack. */
export const PersonaRack = defineComponent({
  name: "PersonaRack",
  props: {
    /** The persona state from personaRack: name, prompt, presets and saved ones. */
    rack: { type: Object as PropType<PersonaState>, required: true },
  },
  setup: hosted<{ rack: PersonaState }>((host, p) => mountPersonaRack(host, p.rack), (p) => [p.rack]),
});

/** Vue component for a voice row. */
export const VoiceRow = defineComponent({
  name: "VoiceRow",
  props: {
    /** The voice state from voiceRow: voice, rate, pitch and auto speak. */
    row: { type: Object as PropType<VoiceState>, required: true },
    /** The line the test button reads; empty uses the row's own. */
    test: { type: String, default: "" },
  },
  setup: hosted<{ row: VoiceState; test: string }>((host, p) => mountVoiceRow(host, p.row, p.test ? { test: p.test } : {}), (p) => [p.row]),
});

/** Vue component for the voice clone row of a speaker; `can` says the loaded voice clones. */
export const VoiceClone = defineComponent({
  name: "VoiceClone",
  props: {
    /** The speaker from speaker(): its engine takes the reference clip. */
    speaker: { type: Object as PropType<Speaker>, required: true },
    /** Whether the loaded voice can clone; when false the row says to load one that can. */
    can: { type: Boolean, default: true },
    /** How many seconds the microphone records. */
    seconds: { type: Number, default: 10 },
    /** A plain line under the row. */
    hint: { type: String, default: "" },
  },
  setup: hosted<{ speaker: Speaker; can: boolean; seconds: number; hint: string }>((host, p) => mountVoiceClone(host, p.speaker, { seconds: p.seconds, can: () => p.can, ...(p.hint ? { hint: p.hint } : {}) }), (p) => [p.speaker, p.can]),
});

/** Vue component for the session menu of a chat list; emits `import` with the number of chats. */
export const SessionMenu = defineComponent({
  name: "SessionMenu",
  props: {
    /** The chat list to export, import and clear. */
    list: { type: Object as PropType<ChatListState>, required: true },
  },
  emits: ["import"],
  setup: hosted<{ list: ChatListState }>((host, p, emit) => mountSessionMenu(host, p.list, { onImport: (n) => emit("import", n) }), (p) => [p.list]),
});

/** Vue component for the selected transcript, or its export buttons when `exports` is set. */
export const TranscriptView = defineComponent({
  name: "TranscriptView",
  props: {
    /** The queue from transcribeQueue: files, their transcripts, edits and undo. */
    queue: { type: Object as PropType<Queue>, required: true },
    /** Show the export buttons for the selected file instead of its lines. */
    exports: { type: Boolean, default: false },
  },
  setup: hosted<{ queue: Queue; exports: boolean }>((host, p) => (p.exports ? mountTranscriptExports(host, p.queue) : mountTranscriptView(host, p.queue)), (p) => [p.queue, p.exports]),
});

/**
 * Vue component for a mask studio; emits `studio` with the mounted studio, `sample` when the
 * sample button is pressed, and with `demand` set, `want` when a tool needs a model not loaded yet.
 */
export const MaskStudio = defineComponent({
  name: "MaskStudio",
  props: {
    /** The models it may use: a click segment and a segment everything. With none, the hand tools still work. */
    models: { type: Object as PropType<MaskModels>, default: () => ({}) },
    /** A sample button's label; empty hides it. A press emits `sample` for the page to set an image. */
    sampleLabel: { type: String, default: "" },
    /** Show the model tools before their models load; using one emits `want` so the page loads it. */
    demand: { type: Boolean, default: false },
  },
  emits: ["studio", "sample", "want"],
  setup(props, { emit }) {
    const el = ref<HTMLElement | null>(null);
    const studio = shallowRef<Studio | null>(null);
    onMounted(() => {
      studio.value = mountMaskStudio(el.value!, { models: props.models, ...(props.sampleLabel ? { sampleLabel: props.sampleLabel, onSample: () => emit("sample") } : {}), ...(props.demand ? { onWant: (k: "segment" | "everything") => emit("want", k) } : {}) });
      emit("studio", studio.value);
    });
    watch(
      () => props.models,
      (m) => studio.value?.setModels(m),
    );
    onBeforeUnmount(() => {
      studio.value?.dispose();
    });
    // a page places the rail and verbs with MaskTools on the studio the studio event hands it
    return () => h("div", { ...contents, ref: el });
  },
});

/** Vue component for the tool rail of a mask studio. */
export const MaskTools = defineComponent({
  name: "MaskTools",
  props: {
    /** The studio from mountMaskStudio, or the one MaskStudio emits as `studio`. */
    studio: { type: Object as PropType<Studio>, required: true },
  },
  setup: hosted<{ studio: Studio }>((host, p) => mountMaskTools(host, p.studio), (p) => [p.studio]),
});

/** Vue component for the undo, redo and zoom row of a mask studio. */
export const MaskVerbs = defineComponent({
  name: "MaskVerbs",
  props: {
    /** The studio from mountMaskStudio, or the one MaskStudio emits as `studio`. */
    studio: { type: Object as PropType<Studio>, required: true },
  },
  setup: hosted<{ studio: Studio }>((host, p) => mountMaskVerbs(host, p.studio), (p) => [p.studio]),
});

/** Vue component for one rack part of a mask studio: found, mask, saved or export. */
export const MaskRack = defineComponent({
  name: "MaskRack",
  props: {
    /** The studio from mountMaskStudio, or the one MaskStudio emits as `studio`. */
    studio: { type: Object as PropType<Studio>, required: true },
    /** Which panel: the found objects, the mask tools, saved masks or the exports. */
    part: { type: String as PropType<"found" | "mask" | "saved" | "export">, default: "found" },
    /** The exported files' name, without extension. */
    name: { type: String, default: "mask" },
  },
  setup: hosted<{ studio: Studio; part: "found" | "mask" | "saved" | "export"; name: string }>((host, p) => mountMaskRack(host, p.studio, p.part, { name: p.name }), (p) => [p.studio, p.part]),
});

/** Vue component for a jobs rack: a line per job, presets and load all. */
export const ModelJobs = defineComponent({
  name: "ModelJobs",
  props: {
    /** The rack made with useJobsPick: one picker per job, presets and load all. */
    jobs: { type: Object as PropType<JobsPick>, required: true },
    /** Draw the pink load all. Off on a gate, whose own button is the pink action. */
    go: { type: Boolean, default: true },
  },
  setup: hosted<{ jobs: JobsPick; go: boolean }>((host, p) => mountModelJobs(host, p.jobs, { go: p.go }), (p) => [p.jobs, p.go]),
});

/** Vue component for the file list of a transcribe queue. */
export const TranscribeQueue = defineComponent({
  name: "TranscribeQueue",
  props: {
    /** The queue from transcribeQueue: files, their transcripts, edits and undo. */
    queue: { type: Object as PropType<Queue>, required: true },
  },
  setup: hosted<{ queue: Queue }>((host, p) => mountTranscribeQueue(host, p.queue), (p) => [p.queue]),
});

/** Vue component that shows a recall trace as a table. */
export const MemoryInspector = defineComponent({
  name: "MemoryInspector",
  props: {
    /** The last recall from @hackbuild/memory: its query, mode, hits and the trace of each memory scored. */
    recall: { type: Object as PropType<RecallLike | null>, default: null },
  },
  setup(props) {
    const el = ref<HTMLElement | null>(null);
    let m: ReturnType<typeof mountMemoryInspector> | null = null;
    onMounted(() => (m = mountMemoryInspector(el.value!, props.recall)));
    watch(
      () => props.recall,
      (r) => m?.set(r),
    );
    onBeforeUnmount(() => m?.dispose());
    return () => h("div", { ...contents, ref: el });
  },
});

/** Vue component for the chat list rail of a `chatList`. */
export const ChatList = defineComponent({
  name: "ChatList",
  props: {
    /** The chats, from chatList: each a thread, one of them open. */
    list: { type: Object as PropType<ChatListState>, required: true },
    /** The rail's accessible name. */
    label: { type: String, default: "chats" },
  },
  setup: hosted<{ list: ChatListState; label: string }>((host, p) => mountChatList(host, p.list, { label: p.label }), (p) => [p.list]),
});

/** Vue component that shows what the next request carries against the context budget. */
export const ContextMeter = defineComponent({
  name: "ContextMeter",
  props: {
    /** The thread whose next request is measured. */
    thread: { type: Object as PropType<ChatThread>, required: true },
    /** The model's context window in tokens. */
    budget: { type: Number, default: 4096 },
    /** The system prompt that rides with every request. */
    system: { type: String, default: "" },
  },
  setup: hosted<{ thread: ChatThread; budget: number; system: string }>((host, p) => mountContextMeter(host, p.thread, { budget: () => p.budget, system: () => p.system }), (p) => [p.thread]),
});

/**
 * Vue component that draws a frame with boxes, landmarks and a caption; emits `view` with the
 * mounted view.
 */
export const FrameView = defineComponent({
  name: "FrameView",
  props: {
    /** The picture: a URL, an image, a live video or a canvas. */
    source: { type: [String, Object] as PropType<string | HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null>, default: null },
    /** What to draw on it, in image pixels: boxes, landmarks, a caption and a corner tag. */
    results: { type: Object as PropType<FrameResults>, default: () => ({}) },
    /** Flip it left to right, as a front camera reads. */
    mirror: { type: Boolean, default: false },
  },
  emits: ["view"],
  setup(props, { emit }) {
    const el = ref<HTMLElement | null>(null);
    let view: View | null = null;
    onMounted(() => {
      view = mountFrameView(el.value!, { mirror: props.mirror });
      emit("view", view);
      if (props.source) void view.setSource(props.source).then(() => view?.setResults(props.results));
      else view.setResults(props.results);
    });
    watch(
      () => props.source,
      (s) => void view?.setSource(s ?? null),
    );
    watch(
      () => props.results,
      (r) => view?.setResults(r),
    );
    watch(
      () => props.mirror,
      (m) => view?.setMirror(m),
    );
    onBeforeUnmount(() => view?.dispose());
    return () => h("div", { ...contents, ref: el });
  },
});

/** Vue component that opens the camera; emits `feed` with the feed and `frame` with the video at `fps`. */
export const CameraFeed = defineComponent({
  name: "CameraFeed",
  props: {
    /** How many times a second the video goes out as `frame` while live. */
    fps: { type: Number, default: 4 },
  },
  emits: ["feed", "frame"],
  setup: hosted<{ fps: number }>(
    (host, p, emit) => {
      const feed: Feed = mountCameraFeed(host, { fps: p.fps, onFrame: (v) => emit("frame", v) });
      emit("feed", feed);
      return feed;
    },
    (p) => [p.fps],
  ),
});
