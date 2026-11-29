import { useEffect, useState, type ReactNode } from 'react';
import { formatTime, parseTime } from '../lib/timing';

const PATHS: Record<string, string> = {
  play: 'M7 5v14l11-7z',
  pause: 'M7 5h4v14H7zM13 5h4v14h-4z',
  image: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9.5a1.5 1.5 0 1 0 0 .01',
  film: 'M4 4h16v16H4zM8 4v16M16 4v16M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4',
  music: 'M9 18V6l11-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  plus: 'M12 5v14M5 12h14',
  trash: 'M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  swap: 'M7 7h11l-3-3M17 17H6l3 3',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeOff: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6C3.9 8.3 2 12 2 12s4 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2',
  volume: 'M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11',
  mute: 'M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6',
  zoomIn: 'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM20 20l-5.6-5.6M10 7v6M7 10h6',
  zoomOut: 'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM20 20l-5.6-5.6M7 10h6',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  diamond: 'M12 3l9 9-9 9-9-9z',
  reset: 'M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18',
  close: 'M6 6l12 12M18 6L6 18',
  logo: 'M5 8l14-3-2 15-11-3z',
  skipBack: 'M6 5v14M19 5l-10 7 10 7z',
  magic: 'M4 20L14 10M15 4v3M13.5 5.5h3M19 9v2M18 10h2M9 3v2M8 4h2M12.5 11.5l-1-1',
  scan: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10',
};

export function Icon({ name, size = 16, className = '' }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  const filled = name === 'play' || name === 'pause' || name === 'diamond' || name === 'skipBack';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden
      fill={filled ? 'currentColor' : 'none'} stroke={filled ? 'none' : 'currentColor'} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}

export function Btn({ children, onClick, variant = 'ghost', className = '', title, disabled, type = 'button' }: {
  children: ReactNode; onClick?: () => void; variant?: 'ghost' | 'primary' | 'soft' | 'danger'; className?: string; title?: string; disabled?: boolean; type?: 'button' | 'submit';
}) {
  const v = {
    ghost: 'hover:bg-ink-700 text-slate-300',
    primary: 'bg-accent hover:bg-accent-strong text-white shadow',
    soft: 'bg-ink-700 hover:bg-ink-600 text-slate-200',
    danger: 'bg-red-500/15 hover:bg-red-500/25 text-red-300',
  }[variant];
  return (
    <button type={type} title={title} aria-label={title} disabled={disabled} onClick={onClick}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-40 disabled:pointer-events-none ${v} ${className}`}>
      {children}
    </button>
  );
}

export function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="border-b border-ink-700/70 px-3 py-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</h3>
        {right}
      </div>
      <div className="space-y-2.5">{children}</div>
    </section>
  );
}

export function Slider({ label, value, min, max, step = 0.01, onChange, format, onReset }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string; onReset?: () => void;
}) {
  return (
    <label className="block">
      <div className="mb-0.5 flex items-center justify-between text-xs">
        <span className="text-slate-300" onDoubleClick={onReset}>{label}</span>
        <span className="tabular-nums text-slate-400">{format ? format(value) : value.toFixed(2)}</span>
      </div>
      <input type="range" className="w-full" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))} onDoubleClick={onReset} />
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex rounded-md bg-ink-900 p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)}
          className={`flex-1 rounded px-2 py-1 text-xs transition ${value === o.value ? 'bg-accent text-white' : 'text-slate-400 hover:text-slate-200'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Select<T extends string | number>({ label, value, options, onChange }: { label?: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <label className="block text-xs">
      {label && <div className="mb-0.5 text-slate-300">{label}</div>}
      <select className="w-full rounded-md border border-ink-600 bg-ink-900 px-2 py-1.5 text-xs" value={String(value)}
        onChange={(e) => { const o = options.find((x) => String(x.value) === e.target.value); if (o) onChange(o.value); }}>
        {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
      <input type="checkbox" className="accent-[#5b8cff]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** Time field accepting seconds or HH:MM:SS; commits on Enter/blur. */
export function TimeInput({ value, onCommit, label, title, className = '' }: { value: number; onCommit: (v: number) => void; label?: string; title?: string; className?: string }) {
  const [text, setText] = useState(formatTime(value, true));
  const [focused, setFocused] = useState(false);
  const [bad, setBad] = useState(false);
  useEffect(() => { if (!focused) setText(formatTime(value, true)); }, [value, focused]);
  const commit = () => {
    const v = parseTime(text);
    if (v === null) { setBad(true); return; }
    setBad(false); onCommit(v);
  };
  return (
    <label className={`block text-xs ${className}`} title={title}>
      {label && <div className="mb-0.5 text-slate-300">{label}</div>}
      <input type="text" inputMode="decimal" value={text}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); commit(); }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); e.stopPropagation(); }}
        className={`w-full rounded-md border bg-ink-900 px-2 py-1.5 font-mono text-xs tabular-nums ${bad ? 'border-red-500' : 'border-ink-600'}`} />
    </label>
  );
}

export function NumInput({ value, onCommit, label, step = 1 }: { value: number; onCommit: (v: number) => void; label: string; step?: number }) {
  const [text, setText] = useState(String(Math.round(value)));
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(String(Math.round(value))); }, [value, focused]);
  return (
    <label className="flex items-center gap-1 text-[11px] text-slate-400">
      <span className="w-3">{label}</span>
      <input type="number" step={step} value={text}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); const v = parseFloat(text); if (isFinite(v)) onCommit(v); }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        className="w-full min-w-0 rounded border border-ink-600 bg-ink-900 px-1.5 py-1 font-mono text-[11px] tabular-nums" />
    </label>
  );
}
