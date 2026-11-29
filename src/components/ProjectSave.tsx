import { useEffect, useState } from 'react';
import { freshProject, getState, setState, toast, useStore } from '../store';
import { useT } from '../i18n';
import { clearSaved, readSavedSummary, restoreSaved, startAutosave, type SavedSummary } from '../lib/persist';
import { releaseAsset } from '../lib/media';
import { player } from '../lib/player';
import { formatBytes } from '../lib/util';
import { Btn, Icon } from './ui';

const fmtClock = (ms: number, lang: string) =>
  new Date(ms).toLocaleTimeString(lang === 'vi' ? 'vi-VN' : 'en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtDate = (ms: number, lang: string) =>
  new Date(ms).toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { dateStyle: 'short', timeStyle: 'short' });

/** On startup: offer to reopen the saved project; autosave starts only after the choice so nothing is overwritten. */
export function RestorePrompt() {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const [summary, setSummary] = useState<SavedSummary | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void readSavedSummary().then((s) => {
      setChecked(true);
      if (s) setSummary(s); else startAutosave();
    });
  }, []);

  if (!checked || !summary) return null;

  const reopen = async () => {
    setBusy(true);
    try {
      const { missing } = await restoreSaved(player.renderer?.maxTex ?? 8192);
      if (missing.length) toast('warn', t('restoreMissing', { names: missing.join(', ') }));
      else toast('info', t('restored'));
    } catch (e) {
      toast('error', t('saveError', { msg: (e as Error).message }));
    }
    setSummary(null);
    startAutosave();
  };
  const startNew = async () => {
    setBusy(true);
    await clearSaved().catch(() => {});
    setSummary(null);
    startAutosave();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-sm rounded-xl border border-ink-700 bg-ink-850 p-5 shadow-2xl">
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-accent/15 text-accent"><Icon name="film" size={20} /></div>
        <h2 className="mb-1 text-sm font-semibold text-slate-100">{t('restoreTitle')}</h2>
        <p className="mb-2 text-xs text-slate-400">{t('restoreBody', { time: fmtDate(summary.savedAt, lang), layers: summary.layers, size: formatBytes(summary.bytes) })}</p>
        <ul className="mb-4 max-h-28 space-y-0.5 overflow-y-auto text-[11px] text-slate-500">
          {summary.names.map((n, i) => <li key={i} className="truncate">• {n}</li>)}
        </ul>
        <div className="flex flex-col gap-2">
          <Btn variant="primary" className="py-2" disabled={busy} onClick={() => void reopen()}>{busy ? t('restoring') : t('restoreOpen')}</Btn>
          <Btn variant="soft" className="py-2" disabled={busy} onClick={() => void startNew()}>{t('restoreNew')}</Btn>
        </div>
      </div>
    </div>
  );
}

/** Save indicator + "New project" for the top bar. */
export function SaveStatus() {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const save = useStore((s) => s.save);
  const hasLayers = useStore((s) => s.project.layers.length > 0);
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((x) => x + 1), 30000); return () => clearInterval(id); }, []);

  useEffect(() => {
    if (save.status === 'error') toast('error', save.message === 'quota' ? t('saveQuota') : t('saveError', { msg: save.message ?? '' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.status, save.message]);

  const newProject = async () => {
    if (!window.confirm(t('newProjectConfirm'))) return;
    player.pause();
    for (const a of Object.values(getState().assets)) releaseAsset(a);
    setState({ project: freshProject(), assets: {}, selectedId: null, selectedCorner: null, currentTime: 0, durationModeTouched: false });
    await clearSaved().catch(() => {});
  };

  let label = '';
  let cls = 'text-slate-500';
  if (save.status === 'saving') label = t('saveSaving');
  else if (save.status === 'saved' && save.at) label = t('saveSaved', { time: fmtClock(save.at, lang) });
  else if (save.status === 'error') { label = t('saveError', { msg: save.message === 'quota' ? 'quota' : '!' }); cls = 'text-red-300'; }

  return (
    <div className="flex items-center gap-2">
      {label && <span className={`hidden text-[11px] md:inline ${cls}`} title={t('saveHint')}>{label}</span>}
      <Btn variant="ghost" disabled={!hasLayers} onClick={() => void newProject()} title={t('newProject')}>
        <Icon name="plus" size={14} /><span className="hidden sm:inline">{t('newProject')}</span>
      </Btn>
    </div>
  );
}
