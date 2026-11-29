import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny';
import { translate } from '../i18n';
import { actions, getState, projectDuration, setState, toast } from '../store';
import type { Corners, Vec2 } from '../types';
import { buildEdgeMap, detectQuad, quadScore, refineQuad, type EdgeMap, type FitResult } from './autofit';
import { imageBitmaps } from './media';
import { resolveCorners, sourceTimeAt, stageSize, transformAt } from './timing';

const tr = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate(getState().lang, k, v);

let cache: { key: string; map: EdgeMap } | null = null;

/** Edge map of the background as it looks at the current playhead. */
async function backgroundEdges(): Promise<EdgeMap | null> {
  const st = getState();
  const bg = st.project.layers.find((l) => l.type === 'background');
  const asset = bg && st.assets[bg.assetId];
  if (!bg || !asset) return null;
  if (asset.kind === 'image') {
    const key = asset.id;
    if (cache?.key === key) return cache.map;
    const bmp = imageBitmaps.get(asset.id);
    if (!bmp) return null;
    const map = buildEdgeMap(bmp, bmp.width, bmp.height);
    cache = { key, map };
    return map;
  }
  const t = sourceTimeAt(bg, asset, st.currentTime, projectDuration()) ?? 0;
  const key = `${asset.id}@${t.toFixed(2)}`;
  if (cache?.key === key) return cache.map;
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(asset.file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const wc = await new CanvasSink(track).getCanvas(t);
    if (!wc) return null;
    const map = buildEdgeMap(wc.canvas, wc.canvas.width, wc.canvas.height);
    cache = { key, map };
    return map;
  } finally { input.dispose?.(); }
}

export type AutoFitMode = 'snap' | 'detect';

export async function autoFit(layerId: string, mode: AutoFitMode): Promise<boolean> {
  const st = getState();
  const layer = st.project.layers.find((l) => l.id === layerId);
  if (!layer || layer.type !== 'overlay') return false;
  if (!st.project.layers.some((l) => l.type === 'background')) { toast('error', tr('autoFitNoBg')); return false; }
  setState({ autoFitBusy: true });
  try {
    // Let the spinner paint before the synchronous analysis.
    await new Promise((r) => setTimeout(r, 30));
    const e = await backgroundEdges();
    if (!e) { toast('error', tr('autoFitNoBg')); return false; }
    const stage = stageSize(st.project, st.assets);
    const before = resolveCorners(transformAt(layer, st.currentTime), stage.w / stage.h);
    const toE = (p: Vec2) => ({ x: p.x * e.w, y: p.y * e.h });
    const quad = before.map(toE);
    const hint = mode === 'detect' ? toE({ x: (before[0].x + before[2].x) / 2, y: (before[0].y + before[2].y) / 2 }) : null;
    let res: FitResult | null;
    if (mode === 'snap') {
      // Local snap, cross-checked against a global detection near the rough quad: keep whichever
      // lies on stronger, more continuous edges (guards against snapping to lines inside the slide).
      const cands: FitResult[] = [];
      const local = refineQuad(e, quad);
      if (local) cands.push(local);
      const c = { x: (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4, y: (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4 };
      const glob = detectQuad(e, c);
      const size = Math.min(Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y), Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y));
      if (glob && glob.corners.every((p, i) => Math.hypot(p.x - quad[i].x, p.y - quad[i].y) < size * 0.35)) cands.push(glob);
      res = cands.length ? cands.reduce((a, b) => (quadScore(e, b.corners) > quadScore(e, a.corners) ? b : a)) : null;
    } else res = detectQuad(e, hint);
    if (!res && mode === 'detect') res = detectQuad(e, null);
    if (!res) { toast('warn', tr(mode === 'snap' ? 'autoFitFailSnap' : 'autoFitFailDetect')); return false; }
    const corners = res.corners.map((p) => ({ x: p.x / e.w, y: p.y / e.h })) as Corners;
    setState({ autoFitUndo: { layerId, corners: before.map((p) => ({ ...p })) as Corners, time: st.currentTime } });
    actions.updateTransform(layerId, (ts) => ({ ...ts, corners, rotation: 0, scale: 1 }));
    const pct = Math.round(res.confidence * 100);
    if (res.weakSides > 0) toast('warn', tr('autoFitWeak', { n: res.weakSides, pct }));
    else toast('info', tr('autoFitDone', { pct }));
    return true;
  } catch (err) {
    toast('error', tr('autoFitFailDetect') + ' ' + (err as Error).message);
    return false;
  } finally {
    setState({ autoFitBusy: false });
  }
}

export function undoAutoFit() {
  const u = getState().autoFitUndo;
  if (!u) return;
  actions.seek(u.time);
  actions.updateTransform(u.layerId, (ts) => ({ ...ts, corners: u.corners, rotation: 0, scale: 1 }));
  setState({ autoFitUndo: null });
}
