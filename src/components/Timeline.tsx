import { useLayoutEffect, useRef, useState } from 'react';
import { actions, getState, projectDuration, setState, useStore } from '../store';
import { useT } from '../i18n';
import { player } from '../lib/player';
import { clipDuration, formatTime, sourceLength } from '../lib/timing';
import type { Layer, MediaAsset } from '../types';
import { Icon } from './ui';

const LABEL_W = 132;
const ROW_H = 34;

type ClipDrag = { layerId: string; kind: 'move' | 'left' | 'right'; x0: number; start: number; duration: number; trimIn: number; moved: boolean };

export function seekTo(t: number) {
  actions.seek(t);
  if (getState().playing) player.rebase(getState().currentTime);
}

function niceStep(pps: number): number {
  const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  return steps.find((s) => s * pps >= 70) ?? 3600;
}

export default function Timeline() {
  const t = useT();
  const project = useStore((s) => s.project);
  const assets = useStore((s) => s.assets);
  const time = useStore((s) => s.currentTime);
  const selectedId = useStore((s) => s.selectedId);
  const zoomSetting = useStore((s) => s.timelineZoom);
  const D = projectDuration();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [drag, setDrag] = useState<ClipDrag | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  useLayoutEffect(() => {
    const el = scrollRef.current!;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el); setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const fitPps = Math.max(0.01, (width - LABEL_W - 24) / Math.max(1, D));
  const pps = zoomSetting > 0 ? zoomSetting : fitPps;
  // Width covers the project plus any clip that extends past it.
  const maxEnd = Math.max(D, ...project.layers.map((l) => l.start + clipDuration(l, D)));
  const contentW = Math.max(width - LABEL_W, maxEnd * pps + 60);
  const step = niceStep(pps);

  const setZoom = (z: number) => setState({ timelineZoom: Math.max(0.01, Math.min(400, z)) });

  // Rows: each visual layer, plus an audio row for every layer that carries sound.
  type Row = { layer: Layer; asset: MediaAsset | undefined; audioRow: boolean };
  const rows: Row[] = [];
  for (const l of project.layers) {
    const a = assets[l.assetId];
    if (l.type !== 'audio') rows.push({ layer: l, asset: a, audioRow: false });
  }
  for (const l of project.layers) {
    const a = assets[l.assetId];
    if (l.type === 'audio' || (a && a.kind === 'video' && a.hasAudio)) rows.push({ layer: l, asset: a, audioRow: true });
  }

  const xToTime = (clientX: number) => {
    const r = scrollRef.current!.getBoundingClientRect();
    return (clientX - r.left - LABEL_W + scrollRef.current!.scrollLeft) / pps;
  };

  const snapTargets = () => {
    const s = [0, getState().currentTime, D];
    for (const l of getState().project.layers) { s.push(l.start, l.start + clipDuration(l, D)); }
    return s;
  };
  const snap = (v: number, exclude: Layer) => {
    const tol = 6 / pps;
    let best = v, bd = tol;
    for (const x of snapTargets()) {
      if (x === exclude.start || x === exclude.start + clipDuration(exclude, D)) continue;
      const d = Math.abs(x - v);
      if (d < bd) { bd = d; best = x; }
    }
    return best;
  };

  const onClipDown = (e: React.PointerEvent, layer: Layer, kind: ClipDrag['kind']) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setState({ selectedId: layer.id });
    setDrag({ layerId: layer.id, kind, x0: e.clientX, start: layer.start, duration: clipDuration(layer, D), trimIn: layer.trimIn, moved: false });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (scrubbing) { seekTo(xToTime(e.clientX)); return; }
    if (!drag) return;
    const layer = getState().project.layers.find((l) => l.id === drag.layerId);
    if (!layer) return;
    const asset = getState().assets[layer.assetId];
    const dt = (e.clientX - drag.x0) / pps;
    if (Math.abs(e.clientX - drag.x0) > 2) drag.moved = true;
    if (drag.kind === 'move') {
      const ns = Math.max(0, snap(drag.start + dt, layer));
      actions.setClip(layer.id, { start: ns });
    } else if (drag.kind === 'right') {
      const end = snap(drag.start + drag.duration + dt, layer);
      actions.setClip(layer.id, { duration: Math.max(0.05, end - drag.start) });
    } else {
      // Left edge: trims the source in-point for media, shifts start for stills.
      let d = dt;
      const isTimed = asset && asset.kind !== 'image';
      const newStart = snap(drag.start + d, layer);
      d = newStart - drag.start;
      if (isTimed) d = Math.max(-drag.trimIn, d);
      d = Math.max(-drag.start, Math.min(drag.duration - 0.05, d));
      actions.setClip(layer.id, {
        start: drag.start + d,
        trimIn: isTimed ? drag.trimIn + d : 0,
        duration: drag.duration - d,
      });
    }
  };

  const onPointerUp = () => { setDrag(null); setScrubbing(false); };

  const ticks: number[] = [];
  for (let x = 0; x <= maxEnd + step; x += step) ticks.push(x);

  return (
    <div className="flex h-full min-h-0 flex-col bg-ink-900">
      <div className="flex items-center gap-2 border-b border-ink-700 px-3 py-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{t('timeline')}</h3>
        <span className="ml-2 font-mono text-xs tabular-nums text-slate-300">{formatTime(time, true)} / {formatTime(D, true)}</span>
        <div className="ml-auto flex items-center gap-0.5">
          <button className="rounded p-1.5 hover:bg-ink-700" title={t('zoomOut')} onClick={() => setZoom(pps / 1.5)}><Icon name="zoomOut" /></button>
          <input type="range" className="w-24" min={0} max={1} step={0.001}
            value={Math.log(pps / 0.01) / Math.log(400 / 0.01)}
            onChange={(e) => setZoom(0.01 * Math.pow(400 / 0.01, parseFloat(e.target.value)))} aria-label={t('zoomIn')} />
          <button className="rounded p-1.5 hover:bg-ink-700" title={t('zoomIn')} onClick={() => setZoom(pps * 1.5)}><Icon name="zoomIn" /></button>
          <button className="rounded p-1.5 hover:bg-ink-700" title={t('zoomFit')} onClick={() => setState({ timelineZoom: 0 })}><Icon name="fit" /></button>
        </div>
      </div>

      <div ref={scrollRef} className="scroll-thin relative min-h-0 flex-1 overflow-auto select-none"
        onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        <div className="relative" style={{ width: LABEL_W + contentW, minHeight: '100%' }}>
          {/* Ruler */}
          <div className="sticky top-0 z-20 flex h-6 bg-ink-900">
            <div className="sticky left-0 z-30 shrink-0 border-r border-ink-700 bg-ink-900" style={{ width: LABEL_W }} />
            <div className="relative flex-1 cursor-pointer border-b border-ink-700"
              onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); setScrubbing(true); seekTo(xToTime(e.clientX)); }}>
              {ticks.map((x) => (
                <div key={x} className="absolute top-0 h-full border-l border-ink-600 pl-1 text-[10px] leading-6 text-slate-500" style={{ left: x * pps }}>
                  {formatTime(x)}
                </div>
              ))}
              <div className="absolute top-0 h-full bg-white/5" style={{ left: D * pps, right: 0 }} />
            </div>
          </div>

          {/* Rows */}
          {rows.map(({ layer, asset, audioRow }) => {
            const len = clipDuration(layer, D);
            const seg = sourceLength(layer, asset);
            const natural = Math.min(len, seg);
            const selected = selectedId === layer.id;
            const isBg = layer.type === 'background';
            const color = audioRow ? 'bg-emerald-700/80' : isBg ? 'bg-slate-600/90' : asset?.kind === 'image' ? 'bg-violet-600/80' : 'bg-accent/80';
            const label = audioRow ? (layer.type === 'audio' ? t('layerAudio') : `${t('originalAudio')} · ${layer.type === 'background' ? t('layerBg') : t('layerVideo')}`)
              : isBg ? t('layerBg') : asset?.kind === 'image' ? t('layerImage') : t('layerVideo');
            const muted = layer.muted || !layer.visible;
            return (
              <div key={layer.id + (audioRow ? ':a' : '')} className="flex border-b border-ink-800" style={{ height: ROW_H }}>
                <div className={`sticky left-0 z-10 flex shrink-0 items-center gap-1 border-r border-ink-700 bg-ink-900 px-2 text-[11px] ${selected ? 'text-slate-100' : 'text-slate-400'}`}
                  style={{ width: LABEL_W }} onClick={() => setState({ selectedId: layer.id })}>
                  <Icon name={audioRow ? 'music' : asset?.kind === 'image' ? 'image' : 'film'} size={13} />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  {audioRow ? (
                    <button className="rounded p-0.5 hover:bg-ink-700" title={layer.muted ? t('mute') : t('volume')}
                      onClick={(e) => { e.stopPropagation(); actions.updateLayer(layer.id, { muted: !layer.muted }); }}>
                      <Icon name={layer.muted ? 'mute' : 'volume'} size={13} />
                    </button>
                  ) : (
                    <button className="rounded p-0.5 hover:bg-ink-700" title={layer.visible ? t('hide') : t('show')}
                      onClick={(e) => { e.stopPropagation(); actions.updateLayer(layer.id, { visible: !layer.visible }); }}>
                      <Icon name={layer.visible ? 'eye' : 'eyeOff'} size={13} />
                    </button>
                  )}
                </div>
                <div className="relative flex-1" onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); setScrubbing(true); seekTo(xToTime(e.clientX)); }}>
                  <div
                    className={`absolute top-1 bottom-1 flex cursor-grab items-center overflow-hidden rounded-md text-[11px] text-white/95 ${color} ${selected ? 'ring-2 ring-white/80' : ''} ${muted ? 'opacity-40' : ''}`}
                    style={{ left: layer.start * pps, width: Math.max(4, len * pps) }}
                    onPointerDown={(e) => onClipDown(e, layer, 'move')}>
                    {isFinite(seg) && natural < len && (
                      <div className="hatch absolute top-0 bottom-0" style={{ left: natural * pps, right: 0 }}
                        title={t(layer.endBehavior === 'loop' ? 'end_loop' : 'end_hold')} />
                    )}
                    {layer.endBehavior === 'loop' && isFinite(seg) && seg > 0 && Array.from({ length: Math.min(200, Math.floor(len / seg)) }, (_, k) => (
                      <div key={k} className="absolute top-0 bottom-0 border-l border-white/40" style={{ left: (k + 1) * seg * pps }} />
                    ))}
                    <span className="pointer-events-none relative truncate px-2">{layer.name}{asset && asset.kind !== 'image' ? ` · ${formatTime(len)}` : ''}</span>
                    {!audioRow && layer.keyframes.map((k) => (
                      <div key={k.id} className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 text-amber-300" style={{ left: k.t * pps }}>
                        <Icon name="diamond" size={10} />
                      </div>
                    ))}
                    <div className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-white/0 hover:bg-white/30" onPointerDown={(e) => onClipDown(e, layer, 'left')} />
                    <div className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/0 hover:bg-white/30" onPointerDown={(e) => onClipDown(e, layer, 'right')} />
                  </div>
                </div>
              </div>
            );
          })}

          {/* Project end + playhead */}
          <div className="pointer-events-none absolute top-0 bottom-0 z-10 border-l border-dashed border-amber-400/60" style={{ left: LABEL_W + D * pps }} />
          <div className="pointer-events-none absolute top-0 bottom-0 z-20" style={{ left: LABEL_W + time * pps }}>
            <div className="absolute top-0 bottom-0 w-px bg-red-400" />
            <div className="absolute -left-1.5 top-0 h-3 w-3 rotate-45 rounded-sm bg-red-400" />
          </div>
        </div>
      </div>
    </div>
  );
}
