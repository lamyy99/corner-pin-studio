import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { actions, getState, setState, useStore } from '../store';
import { useT } from '../i18n';
import { player } from '../lib/player';
import { isConvexQuad } from '../lib/homography';
import { centroid, outputSize, resolveCorners, stageRect, stageSize, transformAt } from '../lib/timing';
import { importFiles } from '../lib/importer';
import type { Corners, Vec2 } from '../types';
import { Icon } from './ui';
import AutoFitButtons from './AutoFitButtons';
import { autoFit } from '../lib/autofitAction';

type Drag =
  | { kind: 'corner'; idx: number; layerId: string; start: Corners; px: number; py: number }
  | { kind: 'move'; layerId: string; start: Corners; px: number; py: number }
  | { kind: 'rscale'; layerId: string; idx: number; startScale: number; c: Vec2; d0: number }
  | { kind: 'rotate'; layerId: string; startRot: number; c: Vec2; a0: number }
  | { kind: 'pan'; px: number; py: number; ox: number; oy: number };

const LOUPE = 132;

export default function Preview() {
  const t = useT();
  const vpRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const [vp, setVp] = useState({ w: 800, h: 450 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [loupe, setLoupe] = useState<{ x: number; y: number } | null>(null);
  const [dropping, setDropping] = useState(false);
  const [glOk, setGlOk] = useState(true);
  const spaceHeld = useRef(false);
  const spaceUsedForPan = useRef(false);
  const pinch = useRef<{ pts: Map<number, { x: number; y: number }>; d0: number; z0: number } | null>(null);

  const project = useStore((s) => s.project);
  const assets = useStore((s) => s.assets);
  const selectedId = useStore((s) => s.selectedId);
  const selectedCorner = useStore((s) => s.selectedCorner);
  const time = useStore((s) => s.currentTime);
  const mode = useStore((s) => s.editMode);
  const hasLayers = project.layers.length > 0;
  const hasBgLayer = project.layers.some((l) => l.type === 'background');

  // Canvas ↔ player
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    try { player.attach(cv); setGlOk(true); } catch { setGlOk(false); }
    return () => player.detach(cv);
  }, []);

  useLayoutEffect(() => {
    const el = vpRef.current!;
    const ro = new ResizeObserver(() => setVp({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setVp({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // ---------- geometry ----------
  const out = outputSize(project, assets);
  const stage = stageSize(project, assets);
  const rect = stageRect(stage, out, project.output.fit);
  const pad = 28;
  const fitK = Math.min((vp.w - pad * 2) / out.w, (vp.h - pad * 2) / out.h);
  const baseW = Math.max(10, out.w * fitK), baseH = Math.max(10, out.h * fitK);
  const frameW = baseW * zoom, frameH = baseH * zoom;
  const frameX = (vp.w - frameW) / 2 + pan.x, frameY = (vp.h - frameH) / 2 + pan.y;

  // Render resolution: on-screen pixels, capped by the export size.
  useEffect(() => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const k = Math.min(1, (frameW * dpr) / out.w, 4096 / out.w, 4096 / out.h);
    player.setViewport(Math.max(2, Math.round(out.w * k)), Math.max(2, Math.round(out.h * k)));
  }, [frameW, out.w, out.h]);

  const toView = (p: Vec2) => ({ x: frameX + (rect.x + p.x * rect.w) * frameW, y: frameY + (rect.y + p.y * rect.h) * frameH });
  const stagePx = { w: rect.w * frameW, h: rect.h * frameH }; // on-screen size of 1.0 stage unit
  const aspect = stage.w / stage.h;

  const overlays = project.layers.filter((l) => l.type === 'overlay' && l.visible && assets[l.assetId]?.hasVideo);
  const sel = overlays.find((l) => l.id === selectedId) ?? null;
  const selTs = sel ? transformAt(sel, time) : null;
  const selCorners = selTs ? resolveCorners(selTs, aspect) : null;

  const localPt = (e: { clientX: number; clientY: number }) => {
    const r = vpRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /** Bakes rotation/scale into corners so direct corner editing stays WYSIWYG. */
  const bake = (layerId: string): Corners => {
    const l = getState().project.layers.find((x) => x.id === layerId)!;
    const ts = transformAt(l, getState().currentTime);
    const c = resolveCorners(ts, aspect);
    if (ts.rotation !== 0 || ts.scale !== 1) actions.updateTransform(layerId, (x) => ({ ...x, corners: c, rotation: 0, scale: 1 }));
    return c.map((p) => ({ ...p })) as Corners;
  };

  // ---------- pointer handling ----------
  const onCornerDown = (e: React.PointerEvent, idx: number) => {
    if (!sel) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = localPt(e);
    setState({ selectedCorner: idx });
    if (mode === 'rigid') {
      const ts = transformAt(sel, getState().currentTime);
      const c = centroid(ts.corners);
      const cv = toView(c);
      setDrag({ kind: 'rscale', layerId: sel.id, idx, startScale: ts.scale, c, d0: Math.hypot(p.x - cv.x, p.y - cv.y) || 1 });
    } else {
      setDrag({ kind: 'corner', idx, layerId: sel.id, start: bake(sel.id), px: p.x, py: p.y });
    }
    setLoupe(p);
  };

  const onBodyDown = (e: React.PointerEvent, layerId: string) => {
    if (spaceHeld.current || e.button === 1) return;
    e.stopPropagation();
    if (selectedId !== layerId) { setState({ selectedId: layerId, selectedCorner: null }); }
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = localPt(e);
    const l = getState().project.layers.find((x) => x.id === layerId)!;
    const ts = transformAt(l, getState().currentTime);
    setDrag({ kind: 'move', layerId, start: ts.corners.map((q) => ({ ...q })) as Corners, px: p.x, py: p.y });
  };

  const onRotateDown = (e: React.PointerEvent) => {
    if (!sel) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = localPt(e);
    const ts = transformAt(sel, getState().currentTime);
    const c = centroid(ts.corners);
    const cv = toView(c);
    setDrag({ kind: 'rotate', layerId: sel.id, startRot: ts.rotation, c, a0: Math.atan2(p.y - cv.y, p.x - cv.x) });
  };

  const onVpDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') {
      const pts = pinch.current?.pts ?? new Map();
      pts.set(e.pointerId, localPt(e));
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch.current = { pts, d0: Math.hypot(a.x - b.x, a.y - b.y), z0: zoom };
        setDrag(null);
        return;
      }
      pinch.current = { pts, d0: 0, z0: zoom };
    }
    if (e.button === 1 || spaceHeld.current || zoom > 1 || e.pointerType === 'touch') {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      const p = localPt(e);
      spaceUsedForPan.current = true;
      setDrag({ kind: 'pan', px: p.x, py: p.y, ox: pan.x, oy: pan.y });
      e.preventDefault();
    }
  };

  const onMove = (e: React.PointerEvent) => {
    const p = localPt(e);
    if (pinch.current && pinch.current.pts.has(e.pointerId)) {
      pinch.current.pts.set(e.pointerId, p);
      if (pinch.current.pts.size === 2 && pinch.current.d0 > 0) {
        const [a, b] = [...pinch.current.pts.values()];
        setZoom(Math.max(0.25, Math.min(16, pinch.current.z0 * Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.d0)));
        return;
      }
    }
    if (!drag) return;
    if (drag.kind === 'pan') { setPan({ x: drag.ox + p.x - drag.px, y: drag.oy + p.y - drag.py }); return; }
    if (drag.kind === 'corner') {
      const dx = (p.x - drag.px) / stagePx.w, dy = (p.y - drag.py) / stagePx.h;
      const c = drag.start.map((q) => ({ ...q })) as Corners;
      c[drag.idx] = { x: drag.start[drag.idx].x + dx, y: drag.start[drag.idx].y + dy };
      if (mode === 'perspective') {
        // Keystone: partner on the same horizontal edge mirrors the horizontal motion, shares the vertical one.
        const partner = [1, 0, 3, 2][drag.idx];
        c[partner] = { x: drag.start[partner].x - dx, y: drag.start[partner].y + dy };
      }
      actions.updateTransform(drag.layerId, (ts) => ({ ...ts, corners: c }));
      setLoupe(p);
      return;
    }
    if (drag.kind === 'move') {
      const dx = (p.x - drag.px) / stagePx.w, dy = (p.y - drag.py) / stagePx.h;
      actions.updateTransform(drag.layerId, (ts) => ({ ...ts, corners: drag.start.map((q) => ({ x: q.x + dx, y: q.y + dy })) as Corners }));
      return;
    }
    if (drag.kind === 'rscale') {
      const cv = toView(drag.c);
      const k = Math.hypot(p.x - cv.x, p.y - cv.y) / drag.d0;
      actions.updateTransform(drag.layerId, (ts) => ({ ...ts, scale: Math.max(0.02, drag.startScale * k) }));
      setLoupe(p);
      return;
    }
    if (drag.kind === 'rotate') {
      const cv = toView(drag.c);
      let deg = drag.startRot + ((Math.atan2(p.y - cv.y, p.x - cv.x) - drag.a0) * 180) / Math.PI;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      actions.updateTransform(drag.layerId, (ts) => ({ ...ts, rotation: Math.round(deg * 10) / 10 }));
    }
  };

  const onUp = (e: React.PointerEvent) => {
    if (pinch.current) { pinch.current.pts.delete(e.pointerId); if (pinch.current.pts.size === 0) pinch.current = null; }
    setDrag(null);
    setLoupe(null);
  };

  // Wheel zoom around cursor
  useEffect(() => {
    const el = vpRef.current!;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) && zoom <= 1) return;
      e.preventDefault();
      const p = localPt(e);
      if (!(e.ctrlKey || e.metaKey)) { setPan((o) => ({ x: o.x - e.deltaX, y: o.y - e.deltaY })); return; }
      const nz = Math.max(0.25, Math.min(16, zoom * Math.exp(-e.deltaY * 0.0015)));
      const k = nz / zoom;
      // keep the point under the cursor fixed
      const cx = vp.w / 2 + pan.x, cy = vp.h / 2 + pan.y;
      setPan({ x: pan.x + (p.x - cx) * (1 - k), y: pan.y + (p.y - cy) * (1 - k) });
      setZoom(nz);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  // Keyboard: space (play / hold to pan), arrows nudge the selected corner
  useEffect(() => {
    const isField = (e: KeyboardEvent) => { const tg = e.target as HTMLElement; return tg && (tg.tagName === 'INPUT' || tg.tagName === 'SELECT' || tg.tagName === 'TEXTAREA'); };
    const down = (e: KeyboardEvent) => {
      if (isField(e)) return;
      if (e.key === 'f' || e.key === 'F') {
        const st0 = getState();
        const l0 = st0.project.layers.find((x) => x.id === st0.selectedId && x.type === 'overlay');
        if (l0 && !st0.autoFitBusy && !e.ctrlKey && !e.metaKey) { e.preventDefault(); void autoFit(l0.id, e.shiftKey ? 'detect' : 'snap'); }
        return;
      }
      if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) { spaceHeld.current = true; spaceUsedForPan.current = false; } return; }
      const st = getState();
      if (e.key.startsWith('Arrow') && st.selectedId && st.selectedCorner !== null) {
        e.preventDefault();
        const l = st.project.layers.find((x) => x.id === st.selectedId);
        if (!l) return;
        const stepPx = e.shiftKey ? 10 : 1; // in stage (background) pixels
        const dx = (e.key === 'ArrowLeft' ? -stepPx : e.key === 'ArrowRight' ? stepPx : 0) / stage.w;
        const dy = (e.key === 'ArrowUp' ? -stepPx : e.key === 'ArrowDown' ? stepPx : 0) / stage.h;
        const c = bake(l.id);
        c[st.selectedCorner] = { x: c[st.selectedCorner].x + dx, y: c[st.selectedCorner].y + dy };
        actions.updateTransform(l.id, (ts) => ({ ...ts, corners: c }));
      }
    };
    const up = (e: KeyboardEvent) => {
      if (isField(e)) return;
      if (e.code === 'Space') {
        spaceHeld.current = false;
        if (!spaceUsedForPan.current) player.toggle();
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  });

  // Loupe drawing
  useEffect(() => {
    const lc = loupeRef.current, src = canvasRef.current;
    if (!loupe || !lc || !src) return;
    const ctx = lc.getContext('2d')!;
    const sx = ((loupe.x - frameX) / frameW) * src.width, sy = ((loupe.y - frameY) / frameH) * src.height;
    const span = (src.width / frameW) * (LOUPE / 4);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, LOUPE, LOUPE);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(src, sx - span / 2, sy - span / 2, span, span, 0, 0, LOUPE, LOUPE);
    ctx.strokeStyle = '#5b8cff'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(LOUPE / 2, 0); ctx.lineTo(LOUPE / 2, LOUPE); ctx.moveTo(0, LOUPE / 2); ctx.lineTo(LOUPE, LOUPE / 2); ctx.stroke();
  });

  const fitView = () => { setZoom(1); setPan({ x: 0, y: 0 }); };
  const zoomBy = (k: number) => setZoom((z) => Math.max(0.25, Math.min(16, z * k)));

  const cornerNames = [t('corner_tl'), t('corner_tr'), t('corner_br'), t('corner_bl')];
  const poly = (c: Vec2[]) => c.map((q) => { const v = toView(q); return `${v.x},${v.y}`; }).join(' ');
  const convex = selCorners ? isConvexQuad(selCorners) : true;

  // rotation knob position: above the top edge midpoint
  let knob: { x: number; y: number; mx: number; my: number } | null = null;
  if (sel && selCorners && mode === 'rigid') {
    const a = toView(selCorners[0]), b = toView(selCorners[1]), cc = toView(centroid(selCorners));
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const dx = mx - cc.x, dy = my - cc.y, len = Math.hypot(dx, dy) || 1;
    knob = { x: mx + (dx / len) * 28, y: my + (dy / len) * 28, mx, my };
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div ref={vpRef}
        className={`relative min-h-0 flex-1 overflow-hidden bg-ink-950 ${drag?.kind === 'pan' ? 'cursor-grabbing' : zoom > 1 ? 'cursor-grab' : ''}`}
        style={{ touchAction: 'none' }}
        onPointerDown={onVpDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onDragOver={(e) => { e.preventDefault(); setDropping(true); }}
        onDragLeave={() => setDropping(false)}
        onDrop={(e) => { e.preventDefault(); setDropping(false); if (e.dataTransfer.files.length) void importFiles(e.dataTransfer.files, 'auto'); }}>
        <div className="checker absolute" style={{ left: frameX, top: frameY, width: frameW, height: frameH }}>
          <canvas ref={canvasRef} className="block h-full w-full" />
        </div>

        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
          {overlays.filter((l) => l.id !== selectedId).map((l) => {
            const c = resolveCorners(transformAt(l, time), aspect);
            return <polygon key={l.id} points={poly(c)} fill="transparent" stroke="#ffffff55" strokeDasharray="4 4" strokeWidth={1}
              className="pointer-events-auto cursor-pointer" onPointerDown={(e) => onBodyDown(e, l.id)} />;
          })}
          {sel && selCorners && (
            <g>
              <polygon points={poly(selCorners)} fill="rgba(91,140,255,0.06)" stroke={convex ? '#5b8cff' : '#f87171'} strokeWidth={1.5}
                className="pointer-events-auto cursor-move" onPointerDown={(e) => onBodyDown(e, sel.id)} />
              {knob && (
                <g className="pointer-events-auto">
                  <line x1={knob.mx} y1={knob.my} x2={knob.x} y2={knob.y} stroke="#5b8cff" strokeWidth={1.5} />
                  <circle cx={knob.x} cy={knob.y} r={8} fill="#11141b" stroke="#5b8cff" strokeWidth={2} className="cursor-grab"
                    onPointerDown={onRotateDown} />
                </g>
              )}
              {selCorners.map((q, i) => {
                const v = toView(q);
                const active = selectedCorner === i;
                return (
                  <g key={i} className="pointer-events-auto" onPointerDown={(e) => onCornerDown(e, i)}>
                    <title>{cornerNames[i]}</title>
                    <circle cx={v.x} cy={v.y} r={18} fill="transparent" className="cursor-crosshair" />
                    {mode === 'rigid'
                      ? <rect x={v.x - 6} y={v.y - 6} width={12} height={12} fill={active ? '#5b8cff' : '#fff'} stroke="#5b8cff" strokeWidth={2} className="cursor-nwse-resize" />
                      : <circle cx={v.x} cy={v.y} r={7} fill={active ? '#5b8cff' : '#fff'} stroke="#5b8cff" strokeWidth={2} className="cursor-crosshair" />}
                    <circle cx={v.x} cy={v.y} r={1.5} fill="#0b0d12" />
                  </g>
                );
              })}
            </g>
          )}
        </svg>

        {loupe && (
          <div className="pointer-events-none absolute overflow-hidden rounded-full border-2 border-accent shadow-xl"
            style={{ left: Math.min(vp.w - LOUPE - 8, loupe.x + 24), top: Math.max(8, loupe.y - LOUPE - 24), width: LOUPE, height: LOUPE }}>
            <canvas ref={loupeRef} width={LOUPE} height={LOUPE} />
          </div>
        )}

        {!hasLayers && <EmptyState />}
        {dropping && <div className="pointer-events-none absolute inset-3 rounded-xl border-2 border-dashed border-accent bg-accent/10" />}
        {!glOk && <div className="absolute inset-x-0 top-3 mx-auto w-fit rounded bg-red-500/20 px-3 py-1.5 text-xs text-red-200">{t('errWebGL')}</div>}
        {sel && hasBgLayer && <div className="absolute left-1/2 top-2 z-10 -translate-x-1/2" onPointerDown={(e) => e.stopPropagation()}><AutoFitButtons layerId={sel.id} compact /></div>}
        {sel && !convex && <div className="absolute left-3 top-14 rounded bg-red-500/20 px-2.5 py-1 text-xs text-red-200">{t('convexWarn')}</div>}

        <div className="absolute bottom-2 right-2 flex items-center gap-0.5 rounded-md bg-ink-900/90 p-0.5 text-xs shadow">
          <button className="rounded p-1.5 hover:bg-ink-700" title={t('zoomOut')} onClick={() => zoomBy(1 / 1.25)}><Icon name="zoomOut" /></button>
          <span className="w-11 text-center tabular-nums text-slate-400">{Math.round(zoom * 100)}%</span>
          <button className="rounded p-1.5 hover:bg-ink-700" title={t('zoomIn')} onClick={() => zoomBy(1.25)}><Icon name="zoomIn" /></button>
          <button className="rounded p-1.5 hover:bg-ink-700" title={t('zoomFit')} onClick={fitView}><Icon name="fit" /></button>
        </div>
        <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-ink-900/80 px-2 py-1 text-[11px] tabular-nums text-slate-400">
          {out.w}×{out.h}
        </div>
      </div>
    </div>
  );
}

function EmptyState() {
  const t = useT();
  return (
    <div className="absolute inset-0 flex items-center justify-center p-6">
      <div className="max-w-sm rounded-xl border border-dashed border-ink-600 bg-ink-900/80 p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-accent/15 text-accent"><Icon name="image" size={24} /></div>
        <div className="mb-1 text-sm font-semibold text-slate-100">{t('emptyTitle')}</div>
        <p className="mb-2 text-xs text-slate-400">{t('emptyBody')}</p>
        <p className="text-[11px] text-slate-500">{t('dropHint')} · {t('dropFormats')}</p>
      </div>
    </div>
  );
}
