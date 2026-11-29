import { getState, projectDuration, setState, subscribe } from '../store';
import type { Layer, MediaAsset } from '../types';
import { composeFrame } from './compose';
import { imageBitmaps } from './media';
import { Renderer } from './renderer';
import { sourceLength, sourceTimeAt } from './timing';

type MediaEl = HTMLVideoElement | HTMLAudioElement;
interface Slot { el: MediaEl; assetId: string; gain: GainNode | null; node: MediaElementAudioSourceNode | null }

/**
 * Real-time preview engine: one media element per timed layer, a wall-clock master clock,
 * drift correction, and a WebGL render every animation frame.
 */
class Player {
  renderer: Renderer | null = null;
  private slots = new Map<string, Slot>();
  private ctx: AudioContext | null = null;
  private playStartT = 0;
  private playStartWall = 0;
  private raf = 0;
  viewport = { w: 640, h: 360 };
  private dirty = true;

  constructor() {
    subscribe(() => { this.dirty = true; });
    const loop = () => { this.tick(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  private renderers = new WeakMap<HTMLCanvasElement, Renderer>();
  attach(canvas: HTMLCanvasElement) {
    // Reuse the renderer for the same canvas (React StrictMode mounts effects twice).
    let r = this.renderers.get(canvas);
    if (!r) { r = new Renderer(canvas, { preserve: true }); this.renderers.set(canvas, r); }
    this.renderer = r;
    this.dirty = true;
  }
  detach(canvas: HTMLCanvasElement) { if (this.renderer?.canvas === canvas) this.renderer = null; }
  setViewport(w: number, h: number) { this.viewport = { w, h }; this.dirty = true; }

  private ensureAudio() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { this.ctx = null; }
    for (const s of this.slots.values()) this.connect(s);
  }

  private connect(s: Slot) {
    if (!this.ctx || s.node) return;
    try {
      s.node = this.ctx.createMediaElementSource(s.el);
      s.gain = this.ctx.createGain();
      s.node.connect(s.gain).connect(this.ctx.destination);
    } catch { /* element already connected or unsupported: fall back to el.volume */ }
  }

  private slotFor(layer: Layer, asset: MediaAsset): Slot {
    let s = this.slots.get(layer.id);
    if (s && s.assetId !== asset.id) {
      // Asset replaced: swap the source but keep the audio graph.
      s.el.src = asset.url;
      s.assetId = asset.id;
    }
    if (!s) {
      const el = document.createElement(asset.kind === 'video' ? 'video' : 'audio') as MediaEl;
      el.preload = 'auto';
      (el as HTMLVideoElement).playsInline = true;
      el.crossOrigin = 'anonymous';
      el.src = asset.url;
      el.onseeked = () => { this.dirty = true; };
      el.onloadeddata = () => { this.dirty = true; };
      s = { el, assetId: asset.id, gain: null, node: null };
      this.slots.set(layer.id, s);
      this.connect(s);
    }
    return s;
  }

  play() {
    const st = getState();
    const d = projectDuration();
    this.ensureAudio();
    const t = st.currentTime >= d - 0.01 ? 0 : st.currentTime;
    this.playStartT = t;
    this.playStartWall = performance.now();
    setState({ playing: true, currentTime: t });
  }
  pause() {
    setState({ playing: false });
    for (const s of this.slots.values()) s.el.pause();
  }
  toggle() { if (getState().playing) this.pause(); else this.play(); }
  /** Called when the user seeks during playback. */
  rebase(t: number) { this.playStartT = t; this.playStartWall = performance.now(); }

  private tick() {
    const st = getState();
    const D = projectDuration(st);
    let t = st.currentTime;
    if (st.playing) {
      t = this.playStartT + (performance.now() - this.playStartWall) / 1000;
      if (t >= D) { t = D; this.pause(); }
      setState({ currentTime: t });
    }
    this.syncMedia(t, D, st.playing);
    if (st.playing || this.dirty) this.draw(t, D);
  }

  private syncMedia(t: number, D: number, playing: boolean) {
    const st = getState();
    const live = new Set<string>();
    for (const layer of st.project.layers) {
      const asset = st.assets[layer.assetId];
      if (!asset || asset.kind === 'image') continue;
      live.add(layer.id);
      const s = this.slotFor(layer, asset);
      const el = s.el;
      const src = sourceTimeAt(layer, asset, t, D);
      const audible = layer.visible && !layer.muted && asset.hasAudio;
      const vol = audible ? layer.volume : 0;
      if (s.gain) { s.gain.gain.value = vol; el.volume = 1; } else el.volume = Math.min(1, vol);
      el.muted = vol === 0;
      if (src === null) { if (!el.paused) el.pause(); continue; }
      const seg = sourceLength(layer, asset);
      const holding = layer.endBehavior === 'hold' && t - layer.start >= seg;
      if (playing && !holding) {
        if (el.paused) {
          if (Math.abs(el.currentTime - src) > 0.05) el.currentTime = src;
          void el.play().catch(() => {});
        } else if (Math.abs(el.currentTime - src) > 0.3) {
          el.currentTime = src;
        }
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - src) > 0.02 && !el.seeking) el.currentTime = src;
      }
    }
    for (const [id, s] of this.slots) {
      if (!live.has(id)) {
        s.el.pause(); s.el.removeAttribute('src'); s.el.load();
        s.node?.disconnect(); s.gain?.disconnect();
        this.slots.delete(id);
      }
    }
  }

  private draw(t: number, D: number) {
    const r = this.renderer;
    if (!r) return;
    this.dirty = false;
    const st = getState();
    const frame = composeFrame(st.project, st.assets, t, D, this.viewport.w, this.viewport.h, (layer, asset) => {
      if (asset.kind === 'image') {
        const b = imageBitmaps.get(asset.id) ?? null;
        return { source: b, dynamic: false, w: asset.width, h: asset.height };
      }
      const s = this.slots.get(layer.id);
      const el = s?.el as HTMLVideoElement | undefined;
      if (el && el.readyState < 2) this.dirty = true; // keep redrawing until the frame is decoded
      return { source: el ?? null, dynamic: true, w: el?.videoWidth || asset.width, h: el?.videoHeight || asset.height };
    });
    r.render(frame);
    r.prune(new Set([...(frame.background ? [frame.background.key] : []), ...frame.overlays.map((o) => o.key),
      ...st.project.layers.map((l) => `${l.id}:${l.assetId}`)]));
  }

  /** Releases every decoder-holding element (used during export to free memory/decoders). */
  suspendAll() { this.pause(); }

  destroy() { cancelAnimationFrame(this.raf); }
}

export const player = new Player();
