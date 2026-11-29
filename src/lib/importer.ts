import { translate } from '../i18n';
import { actions, getState, toast } from '../store';
import type { MediaAsset } from '../types';
import { guessKind, loadAsset } from './media';
import { player } from './player';
import { formatTime } from './timing';

export type ImportRole = 'auto' | 'background' | 'overlay' | 'audio' | { replace: string };

const tr = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate(getState().lang, k, v);

export async function importFiles(files: FileList | File[], role: ImportRole) {
  const list = Array.from(files);
  for (const file of list) {
    const kind = guessKind(file);
    if (!kind) { toast('error', tr('errUnsupportedFile', { name: file.name })); continue; }
    let asset: MediaAsset;
    try {
      const res = await loadAsset(file, player.renderer?.maxTex ?? 8192);
      asset = res.asset;
      for (const w of res.warnings) {
        if (w === 'VIDEO_CODEC_UNSUPPORTED') toast('error', tr('warnVideoCodec', { name: file.name }));
        else if (w === 'AUDIO_CODEC_UNSUPPORTED') toast('warn', tr('warnAudioCodec', { name: file.name }));
        else if (w === 'DEMUX_FALLBACK') toast('warn', tr('warnFallback', { name: file.name }));
      }
    } catch (e) {
      toast('error', tr('errLoad', { name: file.name, msg: (e as Error).message }));
      continue;
    }
    actions.registerAsset(asset);
    const st = getState();
    const hasBg = st.project.layers.some((l) => l.type === 'background');
    if (typeof role === 'object') actions.replaceLayerAsset(role.replace, asset);
    else if (role === 'background' || (role === 'auto' && !hasBg && asset.kind !== 'audio')) actions.setBackground(asset);
    else actions.addOverlay(asset);
    toast('info', tr('loaded', { name: file.name, dur: asset.kind === 'image' ? `${asset.width}×${asset.height}` : formatTime(asset.duration, true) }));
    if (role === 'background') role = 'auto';
  }
}

export function pickFiles(role: ImportRole, accept: string, multiple = false) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  input.onchange = () => { if (input.files?.length) void importFiles(input.files, role); };
  input.click();
}

export const ACCEPT_VISUAL = 'image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/quicktime,video/webm,.mov,.mp4,.webm,.m4v,.jpg,.jpeg,.png,.webp';
export const ACCEPT_AUDIO = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac';
