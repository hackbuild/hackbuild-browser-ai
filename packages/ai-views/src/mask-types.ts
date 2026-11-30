/**
 * The mask studio's contract: what a segment model returns, the models a
 * page passes, the studio's state, its methods and its options.
 */

import type { Mounted } from "./dom.js";
import type { MaskMode, MaskOutput, MaskPixels, MaskTool } from "@virgilvox/hackbuild-ui/vanilla";

/** One object a segment model found: a mask in image pixels (0 or 255), its word and score. */
export interface FoundMask {
  mask: Uint8Array;
  label: string;
  score: number;
  /** The box in image pixels, drawn in the found view when present. */
  box?: { x: number; y: number; w: number; h: number };
}

/** What the canvas shows: the picture with the mask, the mask alone, or every found object in its colour. */
export type StudioView = "composite" | "mask" | "instances";

/** Decode settings for a segment everything model (FastSAM): confidence, overlap, smallest area, sigmoid. */
export interface MaskEverythingOptions {
  confidence?: number;
  iou?: number;
  minArea?: number;
  sigmoid?: boolean;
}

/** The segment models a mask studio calls: a click segment for one point and a segment everything. */
export interface MaskModels {
  /** Click segment: the mask under one point, in image pixels. */
  segment?: (image: MaskPixels, point: { x: number; y: number }) => Promise<Uint8Array | null>;
  /** Segment everything: every object at once, with the decode settings when the model takes them. */
  everything?: (image: MaskPixels, o?: MaskEverythingOptions) => Promise<FoundMask[]>;
}

/** A mask studio tool: the click segment point or one of the hackbuild-ui mask tools. */
export type StudioTool = "point" | MaskTool;

/**
 * What a mask studio shows: tool, mode, sizes, undo state, coverage, zoom, found and saved masks,
 * image size and the last error.
 */
export interface StudioState {
  ready: boolean;
  tool: StudioTool;
  mode: MaskMode;
  size: number;
  tolerance: number;
  canUndo: boolean;
  canRedo: boolean;
  coverage: number;
  zoom: number;
  busy: string;
  /** The magic wand takes only touching pixels when true. */
  contiguous: boolean;
  view: StudioView;
  /** The found object under the pointer, or -1. */
  hover: number;
  found: (FoundMask & { on: boolean; colour: string; hidden: boolean })[];
  /** Masks put aside with a name and a small preview, newest first. */
  saved: { id: number; name: string; thumb: string; coverage: number }[];
  width: number;
  height: number;
  /** The last failure, in words. */
  error: string;
}

/**
 * A mounted mask studio: image, tools, undo, grow and shrink, saved masks, found objects, export,
 * and a subscription to its state.
 */
export interface MaskStudio extends Mounted {
  setImage(src: string | HTMLImageElement | HTMLCanvasElement | ImageBitmap | MaskPixels): Promise<void>;
  setTool(t: StudioTool): void;
  setMode(m: MaskMode): void;
  setSize(px: number): void;
  setTolerance(pct: number): void;
  undo(): void;
  redo(): void;
  invert(): void;
  clear(): void;
  /** Grow, shrink or round off the mask, one undo step each. */
  expand(px?: number): void;
  shrink(px?: number): void;
  smooth(r?: number): void;
  /** Put the current mask aside; restore puts it back as one undo step. */
  save(name?: string): void;
  restore(id: number): void;
  forget(id: number): void;
  /** The current mask as ImageData (alpha by default), null before an image. */
  mask(kind?: MaskOutput): ImageData | null;
  zoom(dir: 1 | -1 | 0): void;
  /** Set the zoom directly, 0.25 to 6, as a pinch does. */
  zoomTo(z: number): void;
  setView(v: StudioView): void;
  setContiguous(on: boolean): void;
  /** Replace the mask (0 or 255 per image pixel) as one undo step, as the no model modes do. */
  setMask(mask: ArrayLike<number>): void;
  /** Add objects to the found list (a model the page ran itself, or colour clusters). */
  addFound(list: FoundMask[]): void;
  /** Show or hide one found object in the found view. */
  showFound(index: number, on: boolean): void;
  removeFound(index: number): void;
  /** Put every shown found object into the mask, one undo step. */
  mergeFound(): void;
  clearFound(): void;
  /** The picture's pixels, null before an image. */
  pixels(): MaskPixels | null;
  /** Find every object with the segment everything model; asks for it through `onWant` when missing. */
  everything(o?: MaskEverythingOptions): Promise<void>;
  /** The click segment model at a point in image pixels, as a press with the point tool. */
  cutAt(x: number, y: number, mode?: MaskMode): Promise<void>;
  /** Add or take out one found object. */
  toggleFound(index: number): void;
  /** The mask, matte, cutout or inverse matte as a png Blob. */
  exportAs(kind: MaskOutput | "inverse"): Promise<Blob | null>;
  hasEverything: boolean;
  hasSegment: boolean;
  /** The page loads models on demand (`onWant`), so the model tools show before their models. */
  canWant: boolean;
  state(): StudioState;
  subscribe(fn: (s: StudioState) => void): () => void;
  setModels(m: MaskModels): void;
  /** Open the file picker. */
  pick(): void;
}

/**
 * Options for `mountMaskStudio`: the segment models, empty state words, a sample button and the
 * export file name.
 */
export interface MaskStudioOptions {
  models?: MaskModels;
  title?: string;
  note?: string;
  sampleLabel?: string;
  onSample?: () => void;
  /** Name of exported files, without extension. */
  name?: string;
  /**
   * A tool needs a model the studio does not have yet: the page loads it and calls setModels.
   * With this set, the point tool shows before its model loads.
   */
  onWant?: (kind: "segment" | "everything") => void;
}
