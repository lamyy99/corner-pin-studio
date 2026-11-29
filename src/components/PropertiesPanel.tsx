import { actions, DEFAULT_EFFECTS, projectDuration, setState, useStore } from '../store';
import { useT } from '../i18n';
import { formatTime, resolveCorners, sourceLength, stageSize, transformAt } from '../lib/timing';
import { ACCEPT_AUDIO, ACCEPT_VISUAL, pickFiles } from '../lib/importer';
import { BLEND_MODES, type Corners, type EndBehavior, type Layer } from '../types';
import { Btn, Check, Icon, NumInput, Section, Segmented, Select, Slider, TimeInput } from './ui';
import { seekTo } from './Timeline';
import AutoFitButtons from './AutoFitButtons';

const pct = (v: number) => `${Math.round(v * 100)}%`;

export default function PropertiesPanel() {
  const t = useT();
  const layer = useStore((s) => s.project.layers.find((l) => l.id === s.selectedId) ?? null);
  const [tab, setTab] = [useStore((s) => (s.selectedId ? 'layer' : 'project')), (v: string) => { if (v === 'project') setState({ selectedId: null }); }];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b border-ink-700 px-3 py-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{t('properties')}</h2>
        <div className="ml-auto w-40">
          <Segmented value={tab} onChange={setTab}
            options={[{ value: 'layer', label: t('layerTab') }, { value: 'project', label: t('project') }]} />
        </div>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {layer ? <LayerProps layer={layer} /> : <ProjectProps />}
      </div>
    </div>
  );
}

function LayerProps({ layer }: { layer: Layer }) {
  const t = useT();
  const asset = useStore((s) => s.assets[layer.assetId]);
  const time = useStore((s) => s.currentTime);
  const mode = useStore((s) => s.editMode);
  const project = useStore((s) => s.project);
  const assets = useStore((s) => s.assets);
  const D = projectDuration();
  const isOverlay = layer.type === 'overlay';
  const isTimed = asset && asset.kind !== 'image';
  const stage = stageSize(project, assets);
  const ts = transformAt(layer, time);
  const resolved = resolveCorners(ts, stage.w / stage.h);
  const e = layer.effects;
  const upd = (fn: Parameters<typeof actions.updateTransform>[1]) => actions.updateTransform(layer.id, fn);
  const setCorner = (i: number, axis: 'x' | 'y', px: number) => {
    const c = resolved.map((p) => ({ ...p })) as Corners;
    c[i] = { ...c[i], [axis]: px / (axis === 'x' ? stage.w : stage.h) };
    upd((x) => ({ ...x, corners: c, rotation: 0, scale: 1 }));
  };
  const seg = sourceLength(layer, asset);
  const onKf = layer.keyframes.find((k) => Math.abs(k.t - (time - layer.start)) < 1 / 120);
  const accept = layer.type === 'audio' ? ACCEPT_AUDIO : ACCEPT_VISUAL;

  return (
    <div>
      <Section title={layer.type === 'background' ? t('background') : layer.type === 'audio' ? t('audio') : t('overlays')}>
        <div className="truncate text-sm text-slate-100" title={layer.name}>{layer.name}</div>
        {asset && (
          <div className="text-[11px] text-slate-500">
            {asset.kind !== 'audio' && `${asset.width}×${asset.height} · `}
            {asset.kind === 'image' ? 'Image' : `${t('sourceDuration')}: ${formatTime(asset.duration, true)}`}
            {asset.kind === 'video' && !asset.hasAudio && ` · ${t('noAudioTrack')}`}
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          <Btn variant="soft" onClick={() => pickFiles({ replace: layer.id }, accept)}><Icon name="swap" size={14} />{t('replace')}</Btn>
          {layer.type !== 'audio' && <Btn variant="soft" onClick={() => actions.updateLayer(layer.id, { visible: !layer.visible })}>
            <Icon name={layer.visible ? 'eye' : 'eyeOff'} size={14} />{layer.visible ? t('hide') : t('show')}</Btn>}
          <Btn variant="danger" onClick={() => actions.removeLayer(layer.id)}><Icon name="trash" size={14} />{t('remove')}</Btn>
        </div>
      </Section>

      {isOverlay && (
        <Section title={t('cornerPin')} right={<Btn onClick={() => actions.resetCorners(layer.id)} title={t('resetCorners')}><Icon name="reset" size={14} />{t('reset')}</Btn>}>
          <AutoFitButtons layerId={layer.id} />
          <Segmented value={mode} onChange={(v) => setState({ editMode: v })}
            options={[{ value: 'corners', label: t('modeCorners') }, { value: 'rigid', label: t('modeRigid') }, { value: 'perspective', label: t('modePerspective') }]} />
          <p className="text-[11px] leading-snug text-slate-500">
            {mode === 'corners' ? t('modeCornersHint') : mode === 'rigid' ? t('modeRigidHint') : t('modePerspectiveHint')}
          </p>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            {(['corner_tl', 'corner_tr', 'corner_bl', 'corner_br'] as const).map((name) => {
              const i = { corner_tl: 0, corner_tr: 1, corner_br: 2, corner_bl: 3 }[name];
              return (
                <div key={name}>
                  <div className="mb-0.5 text-[11px] text-slate-400">{t(name)}</div>
                  <div className="flex gap-1">
                    <NumInput label="x" value={resolved[i].x * stage.w} onCommit={(v) => setCorner(i, 'x', v)} />
                    <NumInput label="y" value={resolved[i].y * stage.h} onCommit={(v) => setCorner(i, 'y', v)} />
                  </div>
                </div>
              );
            })}
          </div>
          <Btn variant="soft" className="w-full" onClick={() => upd((x) => ({ ...x, corners: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], rotation: 0, scale: 1 }))}>{t('fitStage')}</Btn>
          <Slider label={t('opacity')} value={ts.opacity} min={0} max={1} format={pct} onChange={(v) => upd((x) => ({ ...x, opacity: v }))} onReset={() => upd((x) => ({ ...x, opacity: 1 }))} />
          <Slider label={t('rotation')} value={ts.rotation} min={-180} max={180} step={0.1} format={(v) => `${v.toFixed(1)}°`} onChange={(v) => upd((x) => ({ ...x, rotation: v }))} onReset={() => upd((x) => ({ ...x, rotation: 0 }))} />
          <Slider label={t('scale')} value={ts.scale} min={0.05} max={4} step={0.01} format={pct} onChange={(v) => upd((x) => ({ ...x, scale: v }))} onReset={() => upd((x) => ({ ...x, scale: 1 }))} />
        </Section>
      )}

      {isOverlay && (
        <Section title={t('keyframes')} right={layer.keyframes.length > 0 && <Btn onClick={() => actions.clearKeyframes(layer.id)}>{t('clearKeyframes')}</Btn>}>
          <Btn variant={onKf ? 'soft' : 'primary'} className="w-full" disabled={!!onKf} onClick={() => actions.addKeyframe(layer.id)}>
            <Icon name="diamond" size={12} />{t('addKeyframe')}
          </Btn>
          {layer.keyframes.length === 0 ? <p className="text-[11px] leading-snug text-slate-500">{t('keyframesHint')}</p> : (
            <ul className="space-y-1">
              {layer.keyframes.map((k) => (
                <li key={k.id} className={`flex items-center gap-2 rounded px-2 py-1 text-xs ${onKf?.id === k.id ? 'bg-amber-400/15 text-amber-200' : 'bg-ink-900'}`}>
                  <Icon name="diamond" size={10} className="text-amber-300" />
                  <button className="font-mono tabular-nums hover:underline" onClick={() => seekTo(layer.start + k.t)}>{formatTime(layer.start + k.t, true)}</button>
                  <span className="text-slate-500">{pct(k.opacity)} · {k.rotation.toFixed(0)}° · {pct(k.scale)}</span>
                  <button className="ml-auto rounded p-0.5 text-slate-400 hover:bg-ink-700" title={t('removeKeyframe')} onClick={() => actions.removeKeyframe(layer.id, k.id)}><Icon name="close" size={12} /></button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {isOverlay && (
        <Section title={t('effects')} right={<Btn onClick={() => actions.updateEffects(layer.id, { ...DEFAULT_EFFECTS, crop: { ...DEFAULT_EFFECTS.crop } })}><Icon name="reset" size={14} />{t('reset')}</Btn>}>
          <Slider label={t('brightness')} value={e.brightness} min={0} max={2} format={pct} onChange={(v) => actions.updateEffects(layer.id, { brightness: v })} onReset={() => actions.updateEffects(layer.id, { brightness: 1 })} />
          <Slider label={t('contrast')} value={e.contrast} min={0} max={2} format={pct} onChange={(v) => actions.updateEffects(layer.id, { contrast: v })} onReset={() => actions.updateEffects(layer.id, { contrast: 1 })} />
          <Slider label={t('saturation')} value={e.saturation} min={0} max={2} format={pct} onChange={(v) => actions.updateEffects(layer.id, { saturation: v })} onReset={() => actions.updateEffects(layer.id, { saturation: 1 })} />
          <Slider label={t('blur')} value={e.blur} min={0} max={40} step={0.5} format={(v) => `${v.toFixed(1)} px`} onChange={(v) => actions.updateEffects(layer.id, { blur: v })} onReset={() => actions.updateEffects(layer.id, { blur: 0 })} />
          <Select label={t('blend')} value={e.blend} onChange={(v) => actions.updateEffects(layer.id, { blend: v })}
            options={BLEND_MODES.map((b) => ({ value: b, label: b.replace('-', ' ').replace(/^\w/, (c) => c.toUpperCase()) }))} />
          <div className="flex gap-4">
            <Check label={t('flipH')} checked={e.flipH} onChange={(v) => actions.updateEffects(layer.id, { flipH: v })} />
            <Check label={t('flipV')} checked={e.flipV} onChange={(v) => actions.updateEffects(layer.id, { flipV: v })} />
          </div>
          <div className="pt-1 text-[11px] font-medium text-slate-400">{t('crop')}</div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1">
            {(['l', 't', 'r', 'b'] as const).map((side) => (
              <Slider key={side} label={t(side === 'l' ? 'cropL' : side === 't' ? 'cropT' : side === 'r' ? 'cropR' : 'cropB')} value={e.crop[side]} min={0} max={0.45} step={0.005} format={pct}
                onChange={(v) => actions.updateEffects(layer.id, { crop: { ...e.crop, [side]: v } })} />
            ))}
          </div>
        </Section>
      )}

      <Section title={t('timing')}>
        <div className="grid grid-cols-2 gap-2">
          <TimeInput label={t('start')} value={layer.start} onCommit={(v) => actions.setClip(layer.id, { start: v })} title={t('durationInputHint')} />
          <TimeInput label={t('clipLength')} value={layer.autoLength ? Math.max(0, D - layer.start) : layer.duration}
            onCommit={(v) => actions.setClip(layer.id, { duration: v })} title={t('durationInputHint')} />
          {isTimed && <>
            <TimeInput label={t('trimIn')} value={layer.trimIn} onCommit={(v) => actions.setClip(layer.id, { trimIn: Math.min(v, (layer.trimOut ?? asset.duration) - 0.05) })} />
            <TimeInput label={t('trimOut')} value={layer.trimOut ?? asset.duration}
              onCommit={(v) => {
                const out = Math.max(layer.trimIn + 0.05, Math.min(asset.duration, v));
                const newSeg = out - layer.trimIn;
                actions.updateLayer(layer.id, { trimOut: out >= asset.duration - 1e-3 ? null : out, ...(layer.autoLength ? {} : { duration: layer.endBehavior === 'stop' ? newSeg : layer.duration }) });
              }} />
          </>}
        </div>
        {isTimed && (
          <>
            <Select<EndBehavior> label={t('endBehavior')} value={layer.endBehavior}
              onChange={(v) => actions.updateLayer(layer.id, { endBehavior: v, ...(v === 'stop' ? { autoLength: false, duration: Math.min(layer.autoLength ? seg : layer.duration, seg) } : {}) })}
              options={[{ value: 'stop', label: t('end_stop') }, { value: 'loop', label: t('end_loop') }, { value: 'hold', label: t('end_hold') }]} />
            {layer.endBehavior !== 'stop' && (
              <Check label={t('fillProject')} checked={layer.autoLength}
                onChange={(v) => actions.updateLayer(layer.id, { autoLength: v, duration: v ? layer.duration : Math.max(seg, D - layer.start) })} />
            )}
          </>
        )}
      </Section>

      {asset && asset.kind !== 'image' && (
        <Section title={t('audio')}>
          {asset.hasAudio ? (
            <>
              <Slider label={t('volume')} value={layer.volume} min={0} max={2} format={pct} onChange={(v) => actions.updateLayer(layer.id, { volume: v })} onReset={() => actions.updateLayer(layer.id, { volume: 1 })} />
              <Check label={t('mute')} checked={layer.muted} onChange={(v) => actions.updateLayer(layer.id, { muted: v })} />
            </>
          ) : <p className="text-xs text-slate-500">{t('noAudioTrack')}</p>}
        </Section>
      )}
    </div>
  );
}

function ProjectProps() {
  const t = useT();
  const project = useStore((s) => s.project);
  const assets = useStore((s) => s.assets);
  const D = projectDuration();
  const o = project.output;
  const bg = project.layers.find((l) => l.type === 'background');
  const bgAsset = bg && assets[bg.assetId];
  const bgVideo = bgAsset && bgAsset.kind === 'video' ? bg : null;
  const overlayEnd = Math.max(0, ...project.layers.filter((l) => l.type === 'overlay' && assets[l.assetId]?.kind === 'video').map((l) => l.start + l.duration));
  const bgLen = bgVideo ? bgVideo.start + sourceLength(bgVideo, bgAsset) : Infinity;
  const bgShorter = bgVideo && bgLen + 1e-3 < overlayEnd;
  const bgChoice = project.durationMode === 'background' ? 'cut' : project.durationMode === 'custom' ? 'custom' : bgVideo?.endBehavior === 'loop' ? 'loop' : 'hold';

  return (
    <div>
      <Section title={t('projectDuration')}>
        <Select value={project.durationMode} onChange={(v) => actions.setDurationMode(v)}
          options={[{ value: 'overlay', label: t('dur_overlay') }, { value: 'background', label: t('dur_background') }, { value: 'longest', label: t('dur_longest') }, { value: 'custom', label: t('dur_custom') }]} />
        <div className="flex items-end gap-2">
          <TimeInput className="flex-1" label={`${t('total')} (HH:MM:SS)`} value={D} title={t('durationInputHint')} onCommit={(v) => actions.setCustomDuration(v)} />
          <div className="pb-1.5 text-lg font-semibold tabular-nums text-accent">{formatTime(D)}</div>
        </div>
        <p className="text-[11px] text-slate-500">{t('durationInputHint')}</p>
        {bgShorter && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5">
            <div className="text-xs font-semibold text-amber-200">{t('bgShorter')} ({formatTime(bgLen)} &lt; {formatTime(overlayEnd)})</div>
            <div className="mb-1.5 text-[11px] text-amber-100/80">{t('bgShorterBody')}</div>
            {(['loop', 'hold', 'cut', 'custom'] as const).map((c) => (
              <label key={c} className="flex cursor-pointer items-center gap-2 py-0.5 text-xs text-slate-200">
                <input type="radio" name="bgshort" className="accent-[#5b8cff]" checked={bgChoice === c} onChange={() => {
                  if (c === 'loop' || c === 'hold') {
                    actions.updateLayer(bgVideo!.id, { endBehavior: c, autoLength: true });
                    if (project.durationMode === 'background' || project.durationMode === 'custom') actions.setDurationMode('longest');
                  } else if (c === 'cut') actions.setDurationMode('background');
                  else actions.setCustomDuration(D);
                }} />
                {t(`bg_${c}` as 'bg_loop')}
              </label>
            ))}
          </div>
        )}
      </Section>

      <Section title={t('output')}>
        <Select label={t('aspect')} value={o.aspect} onChange={(v) => actions.setOutput({ aspect: v })}
          options={[{ value: 'source', label: t('aspect_source') }, { value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }, { value: '1:1', label: '1:1' }]} />
        {o.aspect !== 'source' && (
          <Select label={t('fit')} value={o.fit} onChange={(v) => actions.setOutput({ fit: v })}
            options={[{ value: 'cover', label: t('fit_cover') }, { value: 'contain', label: t('fit_contain') }]} />
        )}
        <Select label={t('resolution')} value={o.resolution} onChange={(v) => actions.setOutput({ resolution: v })}
          options={[{ value: 720, label: '720p HD' }, { value: 1080, label: '1080p Full HD' }, { value: 1440, label: '2K (1440p)' }, { value: 2160, label: '4K (2160p)' }]} />
        <Select label={t('fps')} value={o.fps} onChange={(v) => actions.setOutput({ fps: v })}
          options={[24, 25, 30, 60].map((f) => ({ value: f as 24, label: `${f} fps` }))} />
        <Slider label={t('bitrate')} value={o.bitrateMbps} min={1} max={80} step={0.5} format={(v) => `${v} Mbps`} onChange={(v) => actions.setOutput({ bitrateMbps: v })} />
        <Select label={t('audioBitrate')} value={o.audioKbps} onChange={(v) => actions.setOutput({ audioKbps: v })}
          options={[128, 192, 256, 320].map((k) => ({ value: k, label: `${k} kbps` }))} />
      </Section>
    </div>
  );
}
