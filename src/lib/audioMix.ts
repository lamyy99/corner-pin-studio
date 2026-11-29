import { AudioBufferSink, type InputAudioTrack } from 'mediabunny';
import type { Layer, MediaAsset } from '../types';
import { clipDuration, sourceLength } from './timing';

interface Buf { data: Float32Array[]; start: number; rate: number; frames: number }

/**
 * Sequential, chunked reader over one layer's decoded audio. Keeps only ~1–2 s of decoded
 * audio in memory regardless of file length, and resamples to the output rate.
 */
export class LayerAudioReader {
  private sink: AudioBufferSink;
  private iter: AsyncGenerator<{ buffer: AudioBuffer; timestamp: number }> | null = null;
  private queue: Buf[] = [];
  private ended = false;

  constructor(track: InputAudioTrack) { this.sink = new AudioBufferSink(track); }

  private get qStart() { return this.queue.length ? this.queue[0].start : Infinity; }
  private get qEnd() { const b = this.queue[this.queue.length - 1]; return b ? b.start + b.frames / b.rate : -Infinity; }

  private async restart(t: number) {
    await this.iter?.return(undefined);
    this.iter = this.sink.buffers(Math.max(0, t - 0.05));
    this.queue = [];
    this.ended = false;
  }

  /** Mixes `n` samples starting at source time `srcStart` into out (L/R) at `offset`, scaled by gain. */
  async mixInto(out: [Float32Array, Float32Array], offset: number, srcStart: number, n: number, outRate: number, gain: number) {
    const srcEnd = srcStart + n / outRate;
    if (!this.iter || srcStart < this.qStart - 0.02 || srcStart > this.qEnd + 0.5) await this.restart(srcStart);
    while (!this.ended && this.qEnd < srcEnd + 0.01) {
      const r = await this.iter!.next();
      if (r.done) { this.ended = true; break; }
      const b = r.value.buffer;
      const data: Float32Array[] = [];
      for (let c = 0; c < Math.min(2, b.numberOfChannels); c++) data.push(b.getChannelData(c).slice());
      this.queue.push({ data, start: r.value.timestamp, rate: b.sampleRate, frames: b.length });
    }
    // Drop buffers that are fully in the past.
    while (this.queue.length > 1 && this.queue[0].start + this.queue[0].frames / this.queue[0].rate < srcStart - 0.05) this.queue.shift();

    let bi = 0;
    const L = out[0], R = out[1];
    for (let i = 0; i < n; i++) {
      const ts = srcStart + i / outRate;
      while (bi < this.queue.length - 1 && ts >= this.queue[bi].start + this.queue[bi].frames / this.queue[bi].rate) bi++;
      const b = this.queue[bi];
      if (!b) break;
      const pos = (ts - b.start) * b.rate;
      if (pos < 0 || pos >= b.frames) continue;
      const i0 = Math.floor(pos), i1 = Math.min(b.frames - 1, i0 + 1), f = pos - i0;
      const l = b.data[0][i0] + (b.data[0][i1] - b.data[0][i0]) * f;
      const rch = b.data[1] ?? b.data[0];
      const r = rch[i0] + (rch[i1] - rch[i0]) * f;
      L[offset + i] += l * gain;
      R[offset + i] += r * gain;
    }
  }

  async close() { await this.iter?.return(undefined); this.queue = []; }
}

export interface AudioLayerJob { layer: Layer; asset: MediaAsset; reader: LayerAudioReader }

/** Renders timeline audio [t0, t0+n/rate) by walking each layer's contiguous source runs (handles start offset, trim, loop, hold). */
export async function mixChunk(jobs: AudioLayerJob[], t0: number, n: number, rate: number, projectDuration: number): Promise<[Float32Array, Float32Array]> {
  const out: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)];
  for (const { layer, asset, reader } of jobs) {
    const clipLen = clipDuration(layer, projectDuration);
    const seg = sourceLength(layer, asset);
    if (seg <= 0) continue;
    let i = 0;
    while (i < n) {
      const t = t0 + i / rate;
      const local = t - layer.start;
      if (local < 0) { i = Math.ceil((layer.start - t0) * rate); continue; }
      if (local >= clipLen) break;
      let runEndLocal: number, srcAt: number;
      if (local < seg) { runEndLocal = Math.min(clipLen, seg); srcAt = layer.trimIn + local; }
      else if (layer.endBehavior === 'loop') {
        const k = Math.floor(local / seg);
        runEndLocal = Math.min(clipLen, (k + 1) * seg); srcAt = layer.trimIn + local - k * seg;
      } else break; // hold = frozen picture, silent; stop = gone
      const runN = Math.max(1, Math.min(n - i, Math.ceil((runEndLocal - local) * rate)));
      await reader.mixInto(out, i, srcAt, runN, rate, layer.volume);
      i += runN;
    }
  }
  for (const ch of out) for (let i = 0; i < n; i++) ch[i] = ch[i] > 1 ? 1 : ch[i] < -1 ? -1 : ch[i];
  return out;
}
