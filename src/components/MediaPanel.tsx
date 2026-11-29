import { useState } from 'react';
import { actions, setState, useStore } from '../store';
import { useT } from '../i18n';
import { ACCEPT_AUDIO, ACCEPT_VISUAL, importFiles, pickFiles, type ImportRole } from '../lib/importer';
import { formatTime } from '../lib/timing';
import type { Layer } from '../types';
import { Icon } from './ui';

function DropCard({ role, accept, label, icon, multiple = false }: { role: ImportRole; accept: string; label: string; icon: string; multiple?: boolean }) {
  const t = useT();
  const [over, setOver] = useState(false);
  return (
    <button type="button"
      onClick={() => pickFiles(role, accept, multiple)}
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); if (e.dataTransfer.files.length) void importFiles(e.dataTransfer.files, role); }}
      className={`flex w-full flex-col items-center gap-1 rounded-lg border border-dashed px-3 py-3 text-center text-xs transition ${over ? 'border-accent bg-accent/10 text-slate-100' : 'border-ink-600 text-slate-400 hover:border-slate-500 hover:text-slate-200'}`}>
      <Icon name={icon} size={20} />
      <span className="font-medium">{label}</span>
      <span className="text-[10px] text-slate-500">{t('dropHint')}</span>
    </button>
  );
}

function LayerCard({ layer }: { layer: Layer }) {
  const t = useT();
  const asset = useStore((s) => s.assets[layer.assetId]);
  const selected = useStore((s) => s.selectedId === layer.id);
  const sameTypeCount = useStore((s) => s.project.layers.filter((l) => l.type === layer.type).length);
  const icon = asset?.kind === 'image' ? 'image' : asset?.kind === 'audio' ? 'music' : 'film';
  return (
    <div onClick={() => setState({ selectedId: layer.id, selectedCorner: null })}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (e.dataTransfer.files[0]) void importFiles([e.dataTransfer.files[0]], { replace: layer.id }); }}
      className={`group flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 transition ${selected ? 'border-accent bg-accent/10' : 'border-ink-700 bg-ink-850 hover:border-ink-600'}`}>
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-ink-700 text-slate-300"><Icon name={icon} size={18} /></div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs text-slate-100" title={layer.name}>{layer.name}</div>
        <div className="text-[11px] tabular-nums text-slate-500">
          {asset?.kind === 'image' ? `${asset.width}×${asset.height}` : asset ? formatTime(asset.duration) : ''}
          {asset?.kind === 'video' && !asset.hasAudio ? ' · 🔇' : ''}
          {!layer.visible ? ` · ${t('hide')}` : ''}
        </div>
      </div>
      <div className="flex flex-col opacity-60 group-hover:opacity-100">
        {layer.type !== 'background' && sameTypeCount > 1 && <>
          <button className="rounded p-0.5 hover:bg-ink-700" title="↑" onClick={(e) => { e.stopPropagation(); actions.moveLayer(layer.id, 1); }}><Icon name="up" size={12} /></button>
          <button className="rounded p-0.5 hover:bg-ink-700" title="↓" onClick={(e) => { e.stopPropagation(); actions.moveLayer(layer.id, -1); }}><Icon name="down" size={12} /></button>
        </>}
      </div>
      <div className="flex flex-col opacity-60 group-hover:opacity-100">
        <button className="rounded p-0.5 hover:bg-ink-700" title={t('replace')} onClick={(e) => { e.stopPropagation(); pickFiles({ replace: layer.id }, layer.type === 'audio' ? ACCEPT_AUDIO : ACCEPT_VISUAL); }}><Icon name="swap" size={13} /></button>
        <button className="rounded p-0.5 hover:bg-ink-700" title={t('remove')} onClick={(e) => { e.stopPropagation(); actions.removeLayer(layer.id); }}><Icon name="trash" size={13} /></button>
      </div>
    </div>
  );
}

export default function MediaPanel() {
  const t = useT();
  const layers = useStore((s) => s.project.layers);
  const bg = layers.find((l) => l.type === 'background');
  // Topmost overlay first in the list, like layer panels in editors.
  const overlays = layers.filter((l) => l.type === 'overlay').reverse();
  const audio = layers.filter((l) => l.type === 'audio');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-ink-700 px-3 py-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{t('media')}</h2>
      </div>
      <div className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        <div className="space-y-2">
          <div className="text-[11px] font-medium text-slate-400">{t('background')}</div>
          {bg ? <LayerCard layer={bg} /> : <DropCard role="background" accept={ACCEPT_VISUAL} label={t('addBackground')} icon="image" />}
          {bg && <button className="text-xs text-accent hover:underline" onClick={() => pickFiles('background', ACCEPT_VISUAL)}>{t('replaceBackground')}</button>}
        </div>
        <div className="space-y-2">
          <div className="text-[11px] font-medium text-slate-400">{t('overlays')} ({overlays.length})</div>
          {overlays.map((l) => <LayerCard key={l.id} layer={l} />)}
          <DropCard role="overlay" accept={ACCEPT_VISUAL} label={t('addOverlay')} icon="plus" multiple />
        </div>
        <div className="space-y-2">
          <div className="text-[11px] font-medium text-slate-400">{t('audio')} ({audio.length})</div>
          {audio.map((l) => <LayerCard key={l.id} layer={l} />)}
          <DropCard role="overlay" accept={ACCEPT_AUDIO} label={t('addMusic')} icon="music" multiple />
        </div>
        <p className="text-[10px] leading-snug text-slate-600">{t('dropFormats')}</p>
      </div>
    </div>
  );
}
