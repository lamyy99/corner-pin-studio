import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import type { MediaAsset, MediaKind } from '../types';
import { uid } from './util';

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv)$/i;
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i;

export function guessKind(file: File): MediaKind | null {
  if (file.type.startsWith('image/') || IMAGE_EXT.test(file.name)) return 'image';
  if (file.type.startsWith('video/') || VIDEO_EXT.test(file.name)) return 'video';
  if (file.type.startsWith('audio/') || AUDIO_EXT.test(file.name)) return 'audio';
  return null;
}

/** Images are decoded once and kept as ImageBitmap (downscaled if larger than the GPU texture limit). */
export const imageBitmaps = new Map<string, ImageBitmap>();

async function probeImage(file: File, maxSide: number) {
  let bmp = await createImageBitmap(file);
  const { width, height } = bmp;
  const big = Math.max(width, height);
  if (big > maxSide) {
    const k = maxSide / big;
    const scaled = await createImageBitmap(bmp, { resizeWidth: Math.round(width * k), resizeHeight: Math.round(height * k), resizeQuality: 'high' });
    bmp.close();
    bmp = scaled;
  }
  return { bmp, width, height };
}

/** Reads exact duration, dimensions and track info from the container metadata. */
async function probeAv(file: File) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const v = await input.getPrimaryVideoTrack();
    const a = await input.getPrimaryAudioTrack();
    const duration = await input.computeDuration();
    return {
      duration,
      width: v?.displayWidth ?? 0,
      height: v?.displayHeight ?? 0,
      hasVideo: !!v,
      hasAudio: !!a,
      canDecodeVideo: v ? await v.canDecode() : true,
      canDecodeAudio: a ? await a.canDecode() : true,
      codec: v?.codec ?? null,
    };
  } finally {
    input.dispose?.();
  }
}

/** Fallback for formats the demuxer does not know: let the browser read metadata. */
function probeWithElement(url: string, kind: 'video' | 'audio'): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const el = document.createElement(kind);
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      const fin = (d: number) => resolve({ duration: d, width: (el as HTMLVideoElement).videoWidth || 0, height: (el as HTMLVideoElement).videoHeight || 0 });
      if (isFinite(el.duration)) fin(el.duration);
      else {
        // Some WebM files report Infinity until seeked to the end.
        el.ontimeupdate = () => { el.ontimeupdate = null; fin(el.duration); };
        el.currentTime = 1e9;
      }
    };
    el.onerror = () => reject(new Error('METADATA_FAILED'));
    el.src = url;
  });
}

export async function loadAsset(file: File, maxTex: number): Promise<{ asset: MediaAsset; warnings: string[] }> {
  const kind = guessKind(file);
  if (!kind) throw new Error('UNSUPPORTED_FILE');
  const url = URL.createObjectURL(file);
  const id = uid();
  const warnings: string[] = [];
  if (kind === 'image') {
    const { bmp, width, height } = await probeImage(file, Math.min(maxTex, 8192));
    imageBitmaps.set(id, bmp);
    return { asset: { id, file, name: file.name, kind, url, width, height, duration: 0, hasAudio: false, hasVideo: true }, warnings };
  }
  let info: Awaited<ReturnType<typeof probeAv>> | null = null;
  try { info = await probeAv(file); } catch { info = null; }
  if (!info) {
    const el = await probeWithElement(url, kind);
    warnings.push('DEMUX_FALLBACK');
    return {
      asset: { id, file, name: file.name, kind, url, width: el.width, height: el.height, duration: el.duration, hasAudio: true, hasVideo: kind === 'video' && el.width > 0 },
      warnings,
    };
  }
  if (!info.canDecodeVideo) warnings.push('VIDEO_CODEC_UNSUPPORTED');
  if (!info.canDecodeAudio) warnings.push('AUDIO_CODEC_UNSUPPORTED');
  const realKind: MediaKind = info.hasVideo ? 'video' : 'audio';
  return {
    asset: {
      id, file, name: file.name, kind: realKind, url,
      width: info.width, height: info.height, duration: info.duration,
      hasAudio: info.hasAudio, hasVideo: info.hasVideo,
    },
    warnings,
  };
}

export function releaseAsset(a: MediaAsset) {
  URL.revokeObjectURL(a.url);
  imageBitmaps.get(a.id)?.close();
  imageBitmaps.delete(a.id);
}

/** Rebuilds a saved asset from its stored File without re-probing (metadata was saved alongside). */
export async function restoreAsset(meta: Omit<MediaAsset, 'file' | 'url'>, file: File, maxTex: number): Promise<MediaAsset> {
  const url = URL.createObjectURL(file);
  if (meta.kind === 'image') {
    const { bmp } = await probeImage(file, Math.min(maxTex, 8192));
    imageBitmaps.set(meta.id, bmp);
  }
  return { ...meta, file, url };
}
