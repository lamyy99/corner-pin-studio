import { useEffect, useState } from 'react';
import { projectDuration, setState, useStore } from './store';
import { useT } from './i18n';
import { player } from './lib/player';
import { formatTime } from './lib/timing';
import MediaPanel from './components/MediaPanel';
import Preview from './components/Preview';
import PropertiesPanel from './components/PropertiesPanel';
import Timeline, { seekTo } from './components/Timeline';
import ExportDialog from './components/ExportDialog';
import { RestorePrompt, SaveStatus } from './components/ProjectSave';
import { Btn, Icon } from './components/ui';

function TopBar() {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const hasLayers = useStore((s) => s.project.layers.length > 0);
  const setLang = (l: 'vi' | 'en') => { setState({ lang: l }); try { localStorage.setItem('cps-lang', l); } catch { /* ignore */ } };
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-ink-700 bg-ink-900 px-3">
      <div className="flex items-center gap-2">
        <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="h-6 w-6" />
        <span className="hidden text-sm font-semibold text-slate-100 sm:inline">{t('appName')}</span>
      </div>
      <div className="ml-auto flex items-center gap-2">
        <SaveStatus />
        <div className="flex items-center gap-1 rounded-md bg-ink-800 p-0.5 text-[11px]" title={t('language')}>
          <Icon name="globe" size={13} className="ml-1 text-slate-500" />
          {(['vi', 'en'] as const).map((l) => (
            <button key={l} onClick={() => setLang(l)} className={`rounded px-1.5 py-0.5 uppercase ${lang === l ? 'bg-ink-600 text-white' : 'text-slate-400'}`}>{l}</button>
          ))}
        </div>
        <Btn variant="primary" disabled={!hasLayers} onClick={() => setState({ exportOpen: true })} className="whitespace-nowrap px-3 py-2">
          <Icon name="download" size={14} />{t('export')}
        </Btn>
      </div>
    </header>
  );
}

function Transport() {
  const t = useT();
  const playing = useStore((s) => s.playing);
  const time = useStore((s) => s.currentTime);
  useStore((s) => s.project); // re-render when duration changes
  const D = projectDuration();
  return (
    <div className="flex shrink-0 items-center gap-3 border-t border-ink-700 bg-ink-900 px-3 py-2">
      <button className="rounded p-1.5 text-slate-300 hover:bg-ink-700" title="0:00" onClick={() => seekTo(0)}><Icon name="skipBack" size={14} /></button>
      <button className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-white hover:bg-accent-strong" title={playing ? t('pause') : t('play')} onClick={() => player.toggle()}>
        <Icon name={playing ? 'pause' : 'play'} size={16} />
      </button>
      <input type="range" className="min-w-0 flex-1" min={0} max={D} step={0.001} value={Math.min(time, D)} onChange={(e) => seekTo(parseFloat(e.target.value))} aria-label="seek" />
      <span className="shrink-0 font-mono text-xs tabular-nums text-slate-300">{formatTime(time, true)} / {formatTime(D, true)}</span>
    </div>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex w-[min(92vw,480px)] -translate-x-1/2 flex-col gap-2">
      {toasts.map((x) => (
        <div key={x.id} className={`rounded-lg border px-3 py-2 text-xs shadow-lg ${x.kind === 'error' ? 'border-red-500/40 bg-red-950/95 text-red-100' : x.kind === 'warn' ? 'border-amber-500/40 bg-amber-950/95 text-amber-100' : 'border-ink-600 bg-ink-800/95 text-slate-200'}`}>
          {x.text}
        </div>
      ))}
    </div>
  );
}

function useIsDesktop() {
  const q = '(min-width: 1024px)';
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setM(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return m;
}

export default function App() {
  const t = useT();
  const desktop = useIsDesktop();
  const [mobileTab, setMobileTab] = useState<'media' | 'props' | 'timeline'>('media');
  return (
    <div className="flex h-full flex-col">
      <TopBar />
      {/* Desktop */}
      {desktop ? (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1">
          <aside className="w-64 shrink-0 border-r border-ink-700 bg-ink-900"><MediaPanel /></aside>
          <main className="flex min-w-0 flex-1 flex-col"><Preview /><Transport /></main>
          <aside className="w-80 shrink-0 border-l border-ink-700 bg-ink-900"><PropertiesPanel /></aside>
        </div>
        <div className="h-60 shrink-0 border-t border-ink-700"><Timeline /></div>
      </div>
      ) : (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex h-[45vh] shrink-0 flex-col"><Preview /><Transport /></div>
        <nav className="flex shrink-0 border-y border-ink-700 bg-ink-900 text-xs">
          {(['media', 'props', 'timeline'] as const).map((k) => (
            <button key={k} onClick={() => setMobileTab(k)} className={`flex-1 py-2.5 ${mobileTab === k ? 'border-b-2 border-accent text-white' : 'text-slate-400'}`}>
              {t(`mobileTabs_${k}` as 'mobileTabs_media')}
            </button>
          ))}
        </nav>
        <div className="min-h-0 flex-1 bg-ink-900">
          {mobileTab === 'media' ? <MediaPanel /> : mobileTab === 'props' ? <PropertiesPanel /> : <Timeline />}
        </div>
      </div>
      )}
      <ExportDialog />
      <RestorePrompt />
      <Toasts />
    </div>
  );
}
