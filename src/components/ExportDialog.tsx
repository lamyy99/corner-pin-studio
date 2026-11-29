import { useEffect, useRef, useState } from 'react';
import { getState, setState, useStore } from '../store';
import { useT } from '../i18n';
import { exportMp4, preflight, verifyFile, type Preflight } from '../lib/exporter';
import { player } from '../lib/player';
import { formatTime } from '../lib/timing';
import { formatBytes } from '../lib/util';
import { Btn, Check, Icon } from './ui';

type Phase = 'idle' | 'render' | 'finalize' | 'done' | 'error' | 'cancelled';
type Verify = Awaited<ReturnType<typeof verifyFile>>;

const canSaveToDisk = typeof window !== 'undefined' && 'showSaveFilePicker' in window;

export default function ExportDialog() {
  const t = useT();
  const open = useStore((s) => s.exportOpen);
  const project = useStore((s) => s.project);
  const assets = useStore((s) => s.assets);
  const [pf, setPf] = useState<Preflight | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [prog, setProg] = useState({ frame: 0, frames: 1, time: 0 });
  const [err, setErr] = useState('');
  const [toDisk, setToDisk] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [verify, setVerify] = useState<Verify | null>(null);
  const [fileName, setFileName] = useState('corner-pin.mp4');
  const abortRef = useRef<AbortController | null>(null);
  const t0 = useRef(0);

  useEffect(() => {
    if (!open) return;
    setPhase('idle'); setErr(''); setVerify(null);
    void preflight(project, assets).then((p) => {
      setPf(p);
      setToDisk(canSaveToDisk && p.estBytes > 1.2e9);
    });
  }, [open, project, assets]);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  if (!open) return null;

  const busy = phase === 'render' || phase === 'finalize';
  const percent = Math.min(100, (prog.frame / Math.max(1, prog.frames)) * 100);
  const elapsed = (performance.now() - t0.current) / 1000;
  const rate = prog.frame > 0 ? prog.frame / elapsed : 0; // frames/s
  const eta = rate > 0 ? (prog.frames - prog.frame) / rate : NaN;
  const fps = project.output.fps;
  const deviceMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;

  const start = async () => {
    if (!pf) return;
    player.pause();
    if (url) { URL.revokeObjectURL(url); setUrl(null); }
    setVerify(null); setErr('');
    const name = `corner-pin-${pf.width}x${pf.height}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.mp4`;
    setFileName(name);
    let target: Parameters<typeof exportMp4>[0]['target'] = { kind: 'memory' };
    let handle: FileSystemFileHandle | null = null;
    if (toDisk && canSaveToDisk) {
      try {
        handle = await (window as unknown as { showSaveFilePicker: (o: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker({
          suggestedName: name, types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }],
        });
        target = { kind: 'file', writable: await handle.createWritable() };
      } catch { return; /* user dismissed the picker */ }
    }
    const ac = new AbortController();
    abortRef.current = ac;
    t0.current = performance.now();
    setPhase('render');
    setProg({ frame: 0, frames: pf.frames, time: 0 });
    try {
      const res = await exportMp4({
        project: getState().project, assets: getState().assets, target, signal: ac.signal,
        onProgress: (p) => { setProg({ frame: p.frame, frames: p.frames, time: p.time }); if (p.phase === 'finalize') setPhase('finalize'); },
      });
      const file: Blob | null = res.blob ?? (handle ? await handle.getFile() : null);
      if (res.blob) setUrl(URL.createObjectURL(res.blob));
      if (file) setVerify(await verifyFile(file));
      setPhase('done');
    } catch (e) {
      if ((e as Error).name === 'AbortError' || ac.signal.aborted) { setPhase('cancelled'); return; }
      const msg = (e as Error).message || String(e);
      setErr(msg === 'AVC_UNSUPPORTED' ? t('errNoAvc', { res: `${pf.width}×${pf.height}` }) : msg === 'WEBCODECS_UNSUPPORTED' ? t('errWebCodecs') : msg);
      setPhase('error');
    } finally {
      abortRef.current = null;
    }
  };

  const close = () => { if (!busy) setState({ exportOpen: false }); };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={close}>
      <div className="w-full max-w-lg rounded-xl border border-ink-700 bg-ink-850 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center border-b border-ink-700 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-100">{t('exportTitle')}</h2>
          <button className="ml-auto rounded p-1 text-slate-400 hover:bg-ink-700 disabled:opacity-30" onClick={close} disabled={busy} aria-label={t('close')}><Icon name="close" /></button>
        </div>

        <div className="space-y-3 p-4 text-xs">
          {pf && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg bg-ink-900 p-3">
              <dt className="text-slate-500">{t('resolution')}</dt><dd className="tabular-nums text-slate-200">{pf.width}×{pf.height} · {fps} fps</dd>
              <dt className="text-slate-500">{t('projectDuration')}</dt><dd className="tabular-nums text-slate-200">{formatTime(pf.duration, true)} ({pf.frames.toLocaleString()} frames)</dd>
              <dt className="text-slate-500">{t('codecVideo')}</dt><dd className="text-slate-200">H.264 · {project.output.bitrateMbps} Mbps</dd>
              <dt className="text-slate-500">{t('codecAudio')}</dt><dd className="text-slate-200">{!pf.hasAudioLayers ? '—' : pf.audioCodec ? `${pf.audioCodec.toUpperCase()} · ${project.output.audioKbps} kbps · 48 kHz` : '—'}</dd>
              <dt className="text-slate-500">{t('estSize')}</dt><dd className="tabular-nums text-slate-200">~{formatBytes(pf.estBytes)}</dd>
            </dl>
          )}

          {pf && !pf.webcodecs && <Warn kind="error">{t('errWebCodecs')}</Warn>}
          {pf && pf.webcodecs && !pf.videoOk && <Warn kind="error">{t('errNoAvc', { res: `${pf.width}×${pf.height}` })}</Warn>}
          {pf && pf.hasAudioLayers && pf.audioCodec === 'opus' && <Warn>{t('errNoAac')}</Warn>}
          {pf && pf.hasAudioLayers && !pf.audioCodec && pf.webcodecs && <Warn>{t('errNoAudioEnc')}</Warn>}
          {pf && !pf.hasAudioLayers && <Warn kind="info">{t('noAudioOut')}</Warn>}
          {pf && !toDisk && pf.estBytes > 1.2e9 && <Warn>{t('warnBigRam', { size: formatBytes(pf.estBytes) })}</Warn>}
          {pf && pf.duration > 600 && <Warn kind="info">{t('warnLong')}</Warn>}
          {deviceMem !== undefined && deviceMem <= 4 && pf && (pf.duration > 300 || pf.height >= 1440) && <Warn>{t('memWarn', { mem: deviceMem })}</Warn>}

          {canSaveToDisk && phase !== 'render' && phase !== 'finalize' && (
            <div>
              <Check label={t('saveToDisk')} checked={toDisk} onChange={setToDisk} />
              <p className="ml-6 text-[11px] text-slate-500">{t('saveToDiskHint')}</p>
            </div>
          )}

          {(busy || phase === 'done') && (
            <div>
              <div className="mb-1 flex justify-between text-slate-300">
                <span>{phase === 'finalize' ? t('finalizing') : phase === 'done' ? t('done') : `${t('rendering')}… ${formatTime(prog.time)} / ${formatTime(pf?.duration ?? 0)}`}</span>
                <span className="tabular-nums font-semibold">{phase === 'done' ? 100 : percent.toFixed(1)}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-ink-700">
                <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${phase === 'done' ? 100 : percent}%` }} />
              </div>
              {busy && rate > 0 && (
                <div className="mt-1 flex justify-between text-[11px] tabular-nums text-slate-500">
                  <span>{t('speed')}: {(rate / fps).toFixed(2)}× ({rate.toFixed(1)} fps)</span>
                  <span>{t('eta')}: {formatTime(eta)}</span>
                </div>
              )}
            </div>
          )}

          {phase === 'error' && <Warn kind="error">{err}</Warn>}
          {phase === 'cancelled' && <Warn kind="info">{t('cancelled')}</Warn>}

          {phase === 'done' && verify && pf && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3">
              <div className="mb-1 font-semibold text-emerald-200">{t('verify')}</div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-slate-200">
                <span className="text-slate-400">{t('verifiedDuration')}</span><span className="tabular-nums">{formatTime(verify.duration, true)} ({verify.duration.toFixed(3)} s)</span>
                <span className="text-slate-400">{t('expectedDuration')}</span><span className="tabular-nums">{formatTime(pf.duration, true)} ({pf.duration.toFixed(3)} s)</span>
                <span className="text-slate-400">{t('codecVideo')}</span><span>{verify.videoCodec} · {verify.width}×{verify.height}</span>
                <span className="text-slate-400">{t('codecAudio')}</span><span>{verify.audioCodec ? `${verify.audioCodec} · ${verify.audioDuration.toFixed(2)} s` : '—'}</span>
                <span className="text-slate-400">{t('fileSize')}</span><span>{formatBytes(verify.size)}</span>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-ink-700 px-4 py-3">
          {busy ? (
            <Btn variant="danger" onClick={() => abortRef.current?.abort()}>{t('exportCancel')}</Btn>
          ) : (
            <>
              {phase === 'done' && url && (
                <a href={url} download={fileName} className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500">
                  <Icon name="download" size={14} />{t('download')}
                </a>
              )}
              <Btn variant="soft" onClick={close}>{t('close')}</Btn>
              <Btn variant="primary" disabled={!pf || !pf.videoOk} onClick={() => void start()}>{t('exportStart')}</Btn>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Warn({ children, kind = 'warn' }: { children: React.ReactNode; kind?: 'warn' | 'error' | 'info' }) {
  const c = { warn: 'border-amber-500/40 bg-amber-500/10 text-amber-100', error: 'border-red-500/40 bg-red-500/10 text-red-200', info: 'border-ink-600 bg-ink-900 text-slate-300' }[kind];
  return <div className={`rounded-md border px-3 py-2 leading-snug ${c}`}>{children}</div>;
}
