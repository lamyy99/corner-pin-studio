import {
  ALL_FORMATS, AudioBufferSource, BlobSource, BufferTarget, CanvasSink, CanvasSource, Input, Mp4OutputFormat, Output,
  StreamTarget, canEncodeAudio, canEncodeVideo, type AudioCodec, type WrappedCanvas,
} from 'mediabunny';
import type { Layer, MediaAsset, Project } from '../types';
import { composeFrame } from './compose';
import { imageBitmaps } from './media';
import { Renderer } from './renderer';
import { computeProjectDuration, outputSize, sourceTimeAt } from './timing';
import { LayerAudioReader, mixChunk, type AudioLayerJob } from './audioMix';

export const AUDIO_RATE = 48000;

/** Sequential frame access for one video layer. Decodes forward only; restarts on loop/backward jump. */
class VideoFrameProvider {
  private sink: CanvasSink;
  private iter: AsyncGenerator<WrappedCanvas> | null = null;
  private cur: WrappedCanvas | null = null;
  private next: WrappedCanvas | null = null;
  constructor(private input: Input, sink: CanvasSink) { this.sink = sink; }

  static async open(file: File): Promise<VideoFrameProvider> {
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error(`NO_VIDEO_TRACK:${file.name}`);
    if (!(await track.canDecode())) throw new Error(`VIDEO_DECODE_UNSUPPORTED:${file.name}`);
    // Pool of 3: we hold `cur` and `next` while the third is being drawn.
    return new VideoFrameProvider(input, new CanvasSink(track, { poolSize: 3 }));
  }

  private async restart(t: number) {
    await this.iter?.return(undefined);
    this.iter = this.sink.canvases(Math.max(0, t));
    const a = await this.iter.next();
    this.cur = a.done ? null : a.value;
    const b = await this.iter.next();
    this.next = b.done ? null : b.value;
  }

  async get(t: number): Promise<WrappedCanvas | null> {
    const eps = 1e-4;
    if (!this.iter || !this.cur || t < this.cur.timestamp - 0.05 || (this.next && t > this.next.timestamp + 2)) await this.restart(t);
    while (this.next && this.next.timestamp <= t + eps) {
      this.cur = this.next;
      const r = await this.iter!.next();
      this.next = r.done ? null : r.value;
    }
    return this.cur;
  }

  async close() { await this.iter?.return(undefined); this.input.dispose?.(); }
}

export interface ExportOptions {
  project: Project;
  assets: Record<string, MediaAsset>;
  target: { kind: 'memory' } | { kind: 'file'; writable: FileSystemWritableFileStream };
  signal: AbortSignal;
  onProgress: (p: { frame: number; frames: number; time: number; duration: number; phase: 'render' | 'finalize' }) => void;
}

export interface ExportResult {
  blob: Blob | null;
  width: number; height: number; fps: number;
  duration: number;
  audioCodec: AudioCodec | null;
  hadAudio: boolean;
}

export interface Preflight {
  width: number; height: number; duration: number; frames: number;
  videoOk: boolean;
  audioCodec: AudioCodec | null; // null = cannot encode audio
  hasAudioLayers: boolean;
  estBytes: number;
  webcodecs: boolean;
}

function audioJobsFor(project: Project, assets: Record<string, MediaAsset>) {
  return project.layers.filter((l) => {
    const a = assets[l.assetId];
    return a && a.kind !== 'image' && a.hasAudio && l.visible && !l.muted && l.volume > 0;
  });
}

export async function preflight(project: Project, assets: Record<string, MediaAsset>): Promise<Preflight> {
  const { w, h } = outputSize(project, assets);
  const duration = computeProjectDuration(project, assets);
  const fps = project.output.fps;
  const webcodecs = typeof VideoEncoder !== 'undefined';
  const bitrate = project.output.bitrateMbps * 1e6;
  const videoOk = webcodecs && await canEncodeVideo('avc', { width: w, height: h, bitrate });
  const hasAudioLayers = audioJobsFor(project, assets).length > 0;
  let audioCodec: AudioCodec | null = null;
  if (webcodecs) {
    const opt = { numberOfChannels: 2, sampleRate: AUDIO_RATE, bitrate: project.output.audioKbps * 1000 };
    if (await canEncodeAudio('aac', opt)) audioCodec = 'aac';
    else if (await canEncodeAudio('opus', opt)) audioCodec = 'opus';
  }
  const estBytes = (duration * (bitrate + (hasAudioLayers ? project.output.audioKbps * 1000 : 0))) / 8;
  return { width: w, height: h, duration, frames: Math.max(1, Math.round(duration * fps)), videoOk, audioCodec, hasAudioLayers, estBytes, webcodecs };
}

export async function exportMp4(opts: ExportOptions): Promise<ExportResult> {
  const { project, assets, signal } = opts;
  const pf = await preflight(project, assets);
  if (!pf.webcodecs) throw new Error('WEBCODECS_UNSUPPORTED');
  if (!pf.videoOk) throw new Error('AVC_UNSUPPORTED');
  const { width: W, height: H, duration: D, frames: N } = pf;
  const fps = project.output.fps;

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const renderer = new Renderer(canvas, { preserve: true });

  const target = opts.target.kind === 'file' ? new StreamTarget(opts.target.writable as unknown as WritableStream, { chunked: true }) : new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
  const videoSource = new CanvasSource(canvas, {
    codec: 'avc', bitrate: project.output.bitrateMbps * 1e6, keyFrameInterval: 2, sizeChangeBehavior: 'deny',
  });
  output.addVideoTrack(videoSource, { frameRate: fps });

  // ---- audio setup ----
  const audioLayers = pf.audioCodec ? audioJobsFor(project, assets) : [];
  const jobs: AudioLayerJob[] = [];
  const audioInputs: Input[] = [];
  for (const layer of audioLayers) {
    const asset = assets[layer.assetId];
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(asset.file) });
    audioInputs.push(input);
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) continue;
    jobs.push({ layer, asset, reader: new LayerAudioReader(track) });
  }
  let audioSource: AudioBufferSource | null = null;
  if (jobs.length && pf.audioCodec) {
    audioSource = new AudioBufferSource({ codec: pf.audioCodec, bitrate: project.output.audioKbps * 1000 });
    output.addAudioTrack(audioSource);
  }

  // ---- video providers ----
  const providers = new Map<string, VideoFrameProvider>();
  const visual = project.layers.filter((l) => l.type !== 'audio' && l.visible && assets[l.assetId]?.hasVideo);
  for (const l of visual) {
    const a = assets[l.assetId];
    if (a.kind === 'video') providers.set(l.id, await VideoFrameProvider.open(a.file));
  }

  const totalSamples = Math.round(D * AUDIO_RATE);
  let audioSamplesDone = 0;
  const pushAudioUntil = async (tUntil: number) => {
    if (!audioSource) return;
    const until = Math.min(totalSamples, Math.round(tUntil * AUDIO_RATE));
    while (audioSamplesDone < until) {
      const n = Math.min(AUDIO_RATE, until - audioSamplesDone); // ≤ 1 s per chunk
      const [L, R] = await mixChunk(jobs, audioSamplesDone / AUDIO_RATE, n, AUDIO_RATE, D);
      const buf = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: AUDIO_RATE });
      buf.copyToChannel(L as Float32Array<ArrayBuffer>, 0);
      buf.copyToChannel(R as Float32Array<ArrayBuffer>, 1);
      await audioSource.add(buf);
      audioSamplesDone += n;
    }
  };

  const cleanup = async () => {
    for (const p of providers.values()) await p.close().catch(() => {});
    for (const j of jobs) await j.reader.close().catch(() => {});
    for (const i of audioInputs) i.dispose?.();
    renderer.dispose();
  };

  try {
    await output.start();
    for (let i = 0; i < N; i++) {
      if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const t = i / fps;
      // Fetch every active layer's frame for this timestamp (in parallel).
      const frames = new Map<string, WrappedCanvas | null>();
      await Promise.all(visual.map(async (l: Layer) => {
        const p = providers.get(l.id);
        if (!p) return;
        const st = sourceTimeAt(l, assets[l.assetId], t, D);
        if (st === null) return;
        frames.set(l.id, await p.get(st));
      }));
      const frame = composeFrame(project, assets, t, D, W, H, (layer, asset) => {
        if (asset.kind === 'image') return { source: imageBitmaps.get(asset.id) ?? null, dynamic: false, w: asset.width, h: asset.height };
        const wc = frames.get(layer.id);
        return { source: wc?.canvas ?? null, dynamic: true, w: wc?.canvas.width ?? asset.width, h: wc?.canvas.height ?? asset.height };
      });
      renderer.render(frame);
      await videoSource.add(t, 1 / fps);
      // Keep audio ~1 s ahead of video so the muxer can interleave without buffering everything.
      await pushAudioUntil(t + 1);
      if (i % 3 === 0 || i === N - 1) opts.onProgress({ frame: i + 1, frames: N, time: t, duration: D, phase: 'render' });
    }
    await pushAudioUntil(D);
    if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
    opts.onProgress({ frame: N, frames: N, time: D, duration: D, phase: 'finalize' });
    videoSource.close();
    audioSource?.close();
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    await cleanup();
    throw e;
  }
  await cleanup();
  const blob = target instanceof BufferTarget && target.buffer ? new Blob([target.buffer], { type: 'video/mp4' }) : null;
  return { blob, width: W, height: H, fps, duration: D, audioCodec: audioSource ? pf.audioCodec : null, hadAudio: !!audioSource };
}

/** Reads the exported file back and reports what its metadata says (duration, tracks, codecs). */
export async function verifyFile(file: Blob) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const duration = await input.computeDuration();
    const v = await input.getPrimaryVideoTrack();
    const a = await input.getPrimaryAudioTrack();
    const videoDuration = v ? await v.computeDuration() : 0;
    const audioDuration = a ? await a.computeDuration() : 0;
    return {
      duration, videoDuration, audioDuration,
      width: v?.displayWidth ?? 0, height: v?.displayHeight ?? 0,
      videoCodec: v?.codec ?? null, audioCodec: a?.codec ?? null,
      size: file.size,
    };
  } finally { input.dispose?.(); }
}
