import type { Corners, Layer, MediaAsset, Project, TransformState, Vec2, AspectMode, FitMode } from '../types';

/** Fallback length when the project contains no timed media at all (only stills). */
export const STILL_ONLY_DEFAULT = 10;

export function sourceLength(layer: Layer, asset: MediaAsset | undefined): number {
  if (!asset || asset.kind === 'image') return Infinity;
  const out = layer.trimOut ?? asset.duration;
  return Math.max(0, out - layer.trimIn);
}

/**
 * The end time a layer contributes to the project length. Auto-length stills contribute nothing;
 * auto-length (looping/holding) videos contribute their natural trimmed source length.
 */
function naturalEnd(layer: Layer, asset: MediaAsset | undefined): number | null {
  if (!layer.autoLength) return layer.start + layer.duration;
  if (asset && asset.kind !== 'image') return layer.start + sourceLength(layer, asset);
  return null;
}

export function computeProjectDuration(project: Project, assets: Record<string, MediaAsset>): number {
  const endOf = (l: Layer) => naturalEnd(l, assets[l.assetId]);
  const ends = (ls: Layer[]) => ls.map(endOf).filter((x): x is number => x !== null);
  const isTimed = (l: Layer) => { const k = assets[l.assetId]?.kind; return k === 'video' || k === 'audio'; };
  const overlayEnds = ends(project.layers.filter((l) => l.type === 'overlay' && isTimed(l)));
  const bg = project.layers.find((l) => l.type === 'background' && isTimed(l));
  const longest = () => Math.max(0, ...ends(project.layers));
  let d = 0;
  switch (project.durationMode) {
    case 'custom':
      d = project.customDuration;
      break;
    case 'overlay':
      d = overlayEnds.length ? Math.max(...overlayEnds) : longest();
      break;
    case 'background':
      d = bg ? (endOf(bg) ?? 0) : (overlayEnds.length ? Math.max(...overlayEnds) : longest());
      break;
    case 'longest':
      d = longest();
      break;
  }
  if (!(d > 0)) d = STILL_ONLY_DEFAULT;
  return d;
}

export function clipDuration(layer: Layer, projectDuration: number): number {
  return layer.autoLength ? Math.max(0, projectDuration - layer.start) : layer.duration;
}

/**
 * Maps a timeline time to the layer's source media time.
 * Returns null when the layer is not visible/audible at that time.
 */
export function sourceTimeAt(layer: Layer, asset: MediaAsset | undefined, t: number, projectDuration: number): number | null {
  const local = t - layer.start;
  const len = clipDuration(layer, projectDuration);
  if (local < 0 || local >= len) return null;
  if (!asset || asset.kind === 'image') return 0;
  const seg = sourceLength(layer, asset);
  if (seg <= 0) return null;
  if (local < seg) return layer.trimIn + local;
  switch (layer.endBehavior) {
    case 'loop': return layer.trimIn + (local % seg);
    case 'hold': return layer.trimIn + Math.max(0, seg - 0.001);
    default: return null;
  }
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

export function transformAt(layer: Layer, t: number): TransformState {
  const kfs = layer.keyframes;
  if (!kfs.length) return layer.transform;
  const local = t - layer.start;
  const sorted = [...kfs].sort((a, b) => a.t - b.t);
  if (local <= sorted[0].t) return sorted[0];
  const last = sorted[sorted.length - 1];
  if (local >= last.t) return last;
  let i = 0;
  while (i < sorted.length - 1 && sorted[i + 1].t < local) i++;
  const a = sorted[i], b = sorted[i + 1];
  const k = (local - a.t) / Math.max(1e-9, b.t - a.t);
  return {
    corners: a.corners.map((p, j) => ({ x: lerp(p.x, b.corners[j].x, k), y: lerp(p.y, b.corners[j].y, k) })) as Corners,
    opacity: lerp(a.opacity, b.opacity, k),
    rotation: lerp(a.rotation, b.rotation, k),
    scale: lerp(a.scale, b.scale, k),
  };
}

export function centroid(c: Vec2[]): Vec2 {
  return { x: (c[0].x + c[1].x + c[2].x + c[3].x) / 4, y: (c[0].y + c[1].y + c[2].y + c[3].y) / 4 };
}

/** Final corners after applying rotation/scale. `aspect` = stage width/height (rotation happens in pixel space). */
export function resolveCorners(ts: TransformState, aspect: number): Corners {
  if (ts.rotation === 0 && ts.scale === 1) return ts.corners;
  const c = centroid(ts.corners);
  const r = (ts.rotation * Math.PI) / 180;
  const cos = Math.cos(r), sin = Math.sin(r);
  return ts.corners.map((p) => {
    const dx = (p.x - c.x) * aspect * ts.scale, dy = (p.y - c.y) * ts.scale;
    return { x: c.x + (dx * cos - dy * sin) / aspect, y: c.y + dx * sin + dy * cos };
  }) as Corners;
}

/** Stage (background) aspect ratio. Without background, the output aspect is used. */
export function stageSize(project: Project, assets: Record<string, MediaAsset>): { w: number; h: number } {
  const bg = project.layers.find((l) => l.type === 'background');
  const a = bg && assets[bg.assetId];
  if (a && a.width && a.height) return { w: a.width, h: a.height };
  const o = project.output;
  const r = aspectRatio(o.aspect) ?? 16 / 9;
  return { w: 1920, h: Math.round(1920 / r) };
}

export function aspectRatio(a: AspectMode): number | null {
  return a === '16:9' ? 16 / 9 : a === '9:16' ? 9 / 16 : a === '1:1' ? 1 : null;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Output frame size in pixels. `resolution` is the short side. */
export function outputSize(project: Project, assets: Record<string, MediaAsset>): { w: number; h: number } {
  const st = stageSize(project, assets);
  const r = aspectRatio(project.output.aspect) ?? st.w / st.h;
  const short = project.output.resolution;
  return r >= 1 ? { w: even(short * r), h: even(short) } : { w: even(short), h: even(short / r) };
}

/** Where the stage (background space 0..1) lands inside the output frame, in output-normalized coords. */
export function stageRect(stage: { w: number; h: number }, out: { w: number; h: number }, fit: FitMode) {
  const sr = stage.w / stage.h, or = out.w / out.h;
  let w = 1, h = 1;
  const wider = sr > or;
  if ((fit === 'contain') === wider) { w = 1; h = or / sr; } else { h = 1; w = sr / or; }
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

export function formatTime(sec: number, withMs = false): string {
  if (!isFinite(sec)) return '--:--';
  const neg = sec < 0; sec = Math.abs(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  const ms = Math.floor((sec % 1) * 100);
  const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
  const base = h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  return (neg ? '-' : '') + (withMs ? `${base}.${String(ms).padStart(2, '0')}` : base);
}

/** Accepts "90", "90.5", "1:30", "01:02:03", "1:02:03.5". Returns null if invalid. */
export function parseTime(input: string): number | null {
  const s = input.trim().replace(',', '.');
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s);
  const m = s.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (!m) return null;
  const h = m[1] ? parseInt(m[1]) : 0, mi = parseInt(m[2]), se = parseFloat(m[3]);
  if (mi >= 60 || se >= 60) return null;
  return h * 3600 + mi * 60 + se;
}
