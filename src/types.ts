export type Vec2 = { x: number; y: number };
/** Order: TL, TR, BR, BL. Coordinates are normalized to the stage (background) space: 0..1. */
export type Corners = [Vec2, Vec2, Vec2, Vec2];

export type MediaKind = 'image' | 'video' | 'audio';

export interface MediaAsset {
  id: string;
  file: File;
  name: string;
  kind: MediaKind;
  url: string;
  width: number;
  height: number;
  /** Exact duration in seconds read from container metadata (0 for images). */
  duration: number;
  hasAudio: boolean;
  hasVideo: boolean;
}

export type LayerType = 'background' | 'overlay' | 'audio';
/** What happens when the timeline clip is longer than the source segment. */
export type EndBehavior = 'stop' | 'loop' | 'hold';

export type BlendMode =
  | 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'
  | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light'
  | 'difference' | 'exclusion' | 'add';

export const BLEND_MODES: BlendMode[] = [
  'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
  'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'add',
];

export interface TransformState {
  corners: Corners;
  opacity: number; // 0..1
  rotation: number; // degrees, around quad centroid
  scale: number; // multiplier around quad centroid
}

export interface Keyframe extends TransformState {
  id: string;
  /** Time relative to the layer start, seconds. */
  t: number;
}

export interface Effects {
  brightness: number; // 1 = unchanged (CSS-like multiplier)
  contrast: number; // 1 = unchanged
  saturation: number; // 1 = unchanged
  blur: number; // px, in source texture pixels
  blend: BlendMode;
  flipH: boolean;
  flipV: boolean;
  crop: { l: number; t: number; r: number; b: number }; // fractions 0..1 removed from each side
}

export interface Layer {
  id: string;
  type: LayerType;
  assetId: string;
  name: string;
  /** Start on timeline (s). */
  start: number;
  /** Clip length on timeline (s). Ignored while autoLength is true. */
  duration: number;
  /** Clip automatically spans to the end of the project (used by still images). */
  autoLength: boolean;
  /** Source in/out points (s). trimOut null = end of source. */
  trimIn: number;
  trimOut: number | null;
  endBehavior: EndBehavior;
  volume: number; // 0..2
  muted: boolean;
  visible: boolean;
  transform: TransformState;
  keyframes: Keyframe[];
  effects: Effects;
}

export type DurationMode = 'overlay' | 'background' | 'longest' | 'custom';
export type AspectMode = 'source' | '16:9' | '9:16' | '1:1';
export type FitMode = 'cover' | 'contain';

export interface OutputSettings {
  aspect: AspectMode;
  resolution: 720 | 1080 | 1440 | 2160;
  fps: 24 | 25 | 30 | 60;
  bitrateMbps: number;
  audioKbps: number;
  fit: FitMode;
}

export interface Project {
  layers: Layer[]; // background first (if any), then overlays bottom→top, then audio
  durationMode: DurationMode;
  customDuration: number;
  output: OutputSettings;
}

export type EditMode = 'corners' | 'rigid' | 'perspective';
