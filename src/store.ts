import { useSyncExternalStore } from 'react';
import type { Corners, DurationMode, EditMode, Effects, Keyframe, Layer, LayerType, MediaAsset, Project, TransformState } from './types';
import { computeProjectDuration, sourceLength, stageSize, transformAt } from './lib/timing';
import { uid } from './lib/util';

export interface Toast { id: string; kind: 'info' | 'warn' | 'error'; text: string }

export interface State {
  project: Project;
  assets: Record<string, MediaAsset>;
  selectedId: string | null;
  selectedCorner: number | null;
  currentTime: number;
  playing: boolean;
  editMode: EditMode;
  lang: 'vi' | 'en';
  timelineZoom: number; // px per second
  durationModeTouched: boolean;
  toasts: Toast[];
  exportOpen: boolean;
  autoFitBusy: boolean;
  autoFitUndo: { layerId: string; corners: Corners; time: number } | null;
  save: { status: 'off' | 'saving' | 'saved' | 'error'; at: number | null; message?: string };
}

export const DEFAULT_EFFECTS: Effects = {
  brightness: 1, contrast: 1, saturation: 1, blur: 0, blend: 'normal',
  flipH: false, flipV: false, crop: { l: 0, t: 0, r: 0, b: 0 },
};

const savedLang = (() => { try { return localStorage.getItem('cps-lang'); } catch { return null; } })();

export const freshProject = (): Project => ({
  layers: [],
  durationMode: 'overlay',
  customDuration: 30,
  output: { aspect: 'source', resolution: 1080, fps: 30, bitrateMbps: 10, audioKbps: 192, fit: 'cover' },
});

let state: State = {
  project: freshProject(),
  assets: {},
  selectedId: null,
  selectedCorner: null,
  currentTime: 0,
  playing: false,
  editMode: 'corners',
  lang: savedLang === 'en' ? 'en' : 'vi',
  timelineZoom: 0,
  durationModeTouched: false,
  toasts: [],
  exportOpen: false,
  autoFitBusy: false,
  autoFitUndo: null,
  save: { status: 'off', at: null },
};

const listeners = new Set<() => void>();
export const getState = () => state;
export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state), () => sel(state));
}

// ---------- derived ----------
export const projectDuration = (s: State = state) => computeProjectDuration(s.project, s.assets);

// ---------- helpers ----------
function setProject(fn: (p: Project) => Project) {
  setState((s) => ({ project: fn(s.project) }));
  clampTime();
}
function mapLayer(id: string, fn: (l: Layer) => Layer) {
  setProject((p) => ({ ...p, layers: p.layers.map((l) => (l.id === id ? fn(l) : l)) }));
}
function clampTime() {
  const d = projectDuration();
  if (state.currentTime > d) setState({ currentTime: d });
}

export function toast(kind: Toast['kind'], text: string) {
  const t = { id: uid(), kind, text };
  setState((s) => ({ toasts: [...s.toasts.slice(-4), t] }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) })), kind === 'error' ? 9000 : 5000);
}

/** Default quad: overlay aspect preserved, centered, ~60% of the stage. */
export function defaultCorners(asset: MediaAsset | undefined, s: State = state): Corners {
  const st = stageSize(s.project, s.assets);
  const ar = asset && asset.width && asset.height ? asset.width / asset.height : 16 / 9;
  let w = 0.6, h = (w * st.w) / ar / st.h;
  if (h > 0.6) { h = 0.6; w = (h * st.h * ar) / st.w; }
  const x0 = (1 - w) / 2, y0 = (1 - h) / 2;
  return [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }];
}

const FULL: Corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

function newLayer(type: LayerType, asset: MediaAsset): Layer {
  const isStill = asset.kind === 'image';
  const len = isStill ? 0 : asset.duration;
  return {
    id: uid(), type, assetId: asset.id, name: asset.name,
    start: 0,
    duration: len,
    // Stills follow the project length; background video follows it too (with hold/loop).
    autoLength: isStill || type === 'background',
    trimIn: 0, trimOut: null,
    endBehavior: type === 'background' ? 'hold' : 'stop',
    volume: 1, muted: false, visible: true,
    transform: { corners: type === 'background' ? FULL : defaultCorners(asset), opacity: 1, rotation: 0, scale: 1 },
    keyframes: [],
    effects: { ...DEFAULT_EFFECTS, crop: { ...DEFAULT_EFFECTS.crop } },
  };
}

function autoDurationMode() {
  if (state.durationModeTouched) return;
  const bg = state.project.layers.find((l) => l.type === 'background');
  const bgAsset = bg && state.assets[bg.assetId];
  const mode: DurationMode = bgAsset && bgAsset.kind === 'video' ? 'longest' : 'overlay';
  if (state.project.durationMode !== mode) setProject((p) => ({ ...p, durationMode: mode }));
}

// ---------- actions ----------
export const actions = {
  registerAsset(a: MediaAsset) {
    setState((s) => ({ assets: { ...s.assets, [a.id]: a } }));
  },

  setBackground(asset: MediaAsset) {
    const old = state.project.layers.find((l) => l.type === 'background');
    if (old) {
      // Keep layer settings (volume, mute...), refresh timing for the new media.
      mapLayer(old.id, (l) => ({
        ...l, assetId: asset.id, name: asset.name, trimIn: 0, trimOut: null,
        duration: asset.kind === 'image' ? 0 : asset.duration, autoLength: true,
      }));
    } else {
      const l = newLayer('background', asset);
      setProject((p) => ({ ...p, layers: [l, ...p.layers] }));
      // Re-center existing overlays only if they still have the default quad for the old stage? Keep as is:
      // corners are stored in normalized stage space so they stay on the same relative surface.
    }
    autoDurationMode();
  },

  addOverlay(asset: MediaAsset) {
    const l = newLayer(asset.kind === 'audio' ? 'audio' : 'overlay', asset);
    setProject((p) => {
      const layers = [...p.layers];
      if (l.type === 'audio') layers.push(l);
      else {
        const firstAudio = layers.findIndex((x) => x.type === 'audio');
        layers.splice(firstAudio < 0 ? layers.length : firstAudio, 0, l);
      }
      return { ...p, layers };
    });
    setState({ selectedId: l.id });
    autoDurationMode();
  },

  /** Replace the media of a layer, keeping corners, effects, keyframes, volume. */
  replaceLayerAsset(layerId: string, asset: MediaAsset) {
    const layer = state.project.layers.find((l) => l.id === layerId);
    if (!layer) return;
    if (layer.type === 'background') return actions.setBackground(asset);
    mapLayer(layerId, (l) => ({
      ...l, assetId: asset.id, name: asset.name, trimIn: 0, trimOut: null,
      duration: asset.kind === 'image' ? 0 : asset.duration,
      autoLength: asset.kind === 'image' ? true : l.autoLength && l.endBehavior !== 'stop',
    }));
    autoDurationMode();
  },

  removeLayer(id: string) {
    setProject((p) => ({ ...p, layers: p.layers.filter((l) => l.id !== id) }));
    if (state.selectedId === id) setState({ selectedId: null });
    autoDurationMode();
  },

  moveLayer(id: string, dir: -1 | 1) {
    setProject((p) => {
      const layers = [...p.layers];
      const i = layers.findIndex((l) => l.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= layers.length) return p;
      if (layers[j].type !== layers[i].type) return p;
      [layers[i], layers[j]] = [layers[j], layers[i]];
      return { ...p, layers };
    });
  },

  updateLayer(id: string, patch: Partial<Layer>) { mapLayer(id, (l) => ({ ...l, ...patch })); },

  updateEffects(id: string, patch: Partial<Effects>) { mapLayer(id, (l) => ({ ...l, effects: { ...l.effects, ...patch } })); },

  /** Keyframe-aware transform edit at the current playhead. */
  updateTransform(id: string, fn: (ts: TransformState) => TransformState) {
    const t = state.currentTime;
    mapLayer(id, (l) => {
      if (!l.keyframes.length) return { ...l, transform: fn(l.transform) };
      const local = t - l.start;
      const near = l.keyframes.find((k) => Math.abs(k.t - local) < 1 / 120);
      const pick = (x: TransformState): TransformState => ({ corners: x.corners, opacity: x.opacity, rotation: x.rotation, scale: x.scale });
      if (near) return { ...l, keyframes: l.keyframes.map((k) => (k === near ? { ...pick(fn(pick(k))), id: k.id, t: k.t } : k)) };
      const cur = pick(transformAt(l, t));
      const kf: Keyframe = { ...pick(fn(cur)), id: uid(), t: Math.max(0, local) };
      return { ...l, keyframes: [...l.keyframes, kf].sort((a, b) => a.t - b.t) };
    });
  },

  addKeyframe(id: string) {
    const l = state.project.layers.find((x) => x.id === id);
    if (!l) return;
    const local = Math.max(0, state.currentTime - l.start);
    if (l.keyframes.some((k) => Math.abs(k.t - local) < 1 / 120)) return;
    const cur = transformAt(l, state.currentTime);
    const kf: Keyframe = { id: uid(), t: local, corners: cur.corners.map((p) => ({ ...p })) as Corners, opacity: cur.opacity, rotation: cur.rotation, scale: cur.scale };
    mapLayer(id, (x) => ({ ...x, keyframes: [...x.keyframes, kf].sort((a, b) => a.t - b.t) }));
  },

  removeKeyframe(id: string, kfId: string) {
    mapLayer(id, (l) => {
      const keyframes = l.keyframes.filter((k) => k.id !== kfId);
      // When the last keyframe goes away, keep its pose as the static transform.
      const last = l.keyframes.find((k) => k.id === kfId);
      return { ...l, keyframes, transform: keyframes.length || !last ? l.transform : { corners: last.corners, opacity: last.opacity, rotation: last.rotation, scale: last.scale } };
    });
  },

  clearKeyframes(id: string) {
    const l = state.project.layers.find((x) => x.id === id);
    if (!l) return;
    const cur = transformAt(l, state.currentTime);
    mapLayer(id, (x) => ({ ...x, keyframes: [], transform: { ...cur } }));
  },

  resetCorners(id: string) {
    const l = state.project.layers.find((x) => x.id === id);
    if (!l) return;
    const c = defaultCorners(state.assets[l.assetId]);
    actions.updateTransform(id, (ts) => ({ ...ts, corners: c, rotation: 0, scale: 1 }));
  },

  setDurationMode(mode: DurationMode) {
    setState({ durationModeTouched: true });
    setProject((p) => ({ ...p, durationMode: mode }));
  },
  setCustomDuration(sec: number) {
    setState({ durationModeTouched: true });
    setProject((p) => ({ ...p, durationMode: 'custom', customDuration: Math.max(0.1, sec) }));
  },
  setOutput(patch: Partial<Project['output']>) {
    setProject((p) => ({ ...p, output: { ...p.output, ...patch } }));
  },

  /** Trim helpers used by timeline drags; all values in seconds. */
  setClip(id: string, patch: { start?: number; duration?: number; trimIn?: number }) {
    mapLayer(id, (l) => {
      const asset = state.assets[l.assetId];
      const n = { ...l, ...patch };
      n.start = Math.max(0, n.start);
      n.trimIn = Math.max(0, Math.min(n.trimIn, asset && asset.kind !== 'image' ? asset.duration - 0.05 : 0));
      if (patch.duration !== undefined) {
        n.autoLength = false;
        const max = l.endBehavior === 'stop' ? sourceLength(n, asset) : Infinity;
        n.duration = Math.max(0.05, Math.min(n.duration, max));
      }
      return n;
    });
  },

  seek(t: number) {
    const d = projectDuration();
    setState({ currentTime: Math.max(0, Math.min(d, t)) });
  },
};

if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__cps = { getState, setState, actions };
