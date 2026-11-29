import { useStore } from '../store';
import { useT } from '../i18n';
import { autoFit, undoAutoFit } from '../lib/autofitAction';
import { Icon } from './ui';

/** Auto-fit controls. `compact` = floating toolbar on the preview; otherwise full-width panel buttons. */
export default function AutoFitButtons({ layerId, compact = false }: { layerId: string; compact?: boolean }) {
  const t = useT();
  const busy = useStore((s) => s.autoFitBusy);
  const undo = useStore((s) => s.autoFitUndo);
  const hasBg = useStore((s) => s.project.layers.some((l) => l.type === 'background'));
  const canUndo = undo?.layerId === layerId;

  if (compact) {
    return (
      <div className="flex items-center gap-1 rounded-lg bg-ink-900/95 p-1 shadow-lg">
        <button disabled={busy || !hasBg} onClick={() => void autoFit(layerId, 'snap')} title={t('autoFitHint')}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-2.5 py-1.5 text-xs font-medium text-white hover:bg-accent-strong disabled:opacity-50">
          <Icon name="magic" size={14} />{busy ? t('autoFitBusy') : t('autoFit')}
        </button>
        <button disabled={busy || !hasBg} onClick={() => void autoFit(layerId, 'detect')} title={t('autoDetectHint')}
          className="rounded-md px-2 py-1.5 text-xs text-slate-300 hover:bg-ink-700 disabled:opacity-50">
          <Icon name="scan" size={14} />
        </button>
        {canUndo && (
          <button onClick={undoAutoFit} title={t('autoFitUndo')} className="rounded-md px-2 py-1.5 text-xs text-slate-300 hover:bg-ink-700">
            <Icon name="reset" size={14} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <button disabled={busy || !hasBg} onClick={() => void autoFit(layerId, 'snap')}
        className="flex w-full items-center justify-center gap-2 rounded-md bg-accent px-3 py-2 text-xs font-semibold text-white hover:bg-accent-strong disabled:opacity-50">
        <Icon name="magic" size={15} />{busy ? t('autoFitBusy') : t('autoFit')}
      </button>
      <p className="text-[11px] leading-snug text-slate-500">{t('autoFitHint')}</p>
      <div className="flex gap-1.5">
        <button disabled={busy || !hasBg} onClick={() => void autoFit(layerId, 'detect')} title={t('autoDetectHint')}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-ink-700 px-2 py-1.5 text-xs text-slate-200 hover:bg-ink-600 disabled:opacity-50">
          <Icon name="scan" size={14} />{t('autoDetect')}
        </button>
        {canUndo && (
          <button onClick={undoAutoFit} className="flex items-center gap-1.5 rounded-md bg-ink-700 px-2 py-1.5 text-xs text-slate-200 hover:bg-ink-600">
            <Icon name="reset" size={14} />{t('autoFitUndo')}
          </button>
        )}
      </div>
    </div>
  );
}
