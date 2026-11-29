import { getState, setState, subscribe, type State } from '../store';
import type { MediaAsset, Project } from '../types';
import { releaseAsset, restoreAsset } from './media';

/**
 * Local project persistence in IndexedDB.
 * - "meta" store: the project JSON + asset metadata (small, rewritten on every change, debounced).
 * - "files" store: the original media Files, written once per asset and deleted when no longer used.
 * Nothing leaves the device.
 */

const DB_NAME = 'corner-pin-studio';
const DB_VERSION = 1;
const PROJECT_KEY = 'current';
const SCHEMA = 1;

type AssetMeta = Omit<MediaAsset, 'file' | 'url'> & { size?: number };
export interface SavedProject {
  schema: number;
  savedAt: number;
  project: Project;
  assets: AssetMeta[];
  durationModeTouched: boolean;
}
export interface SavedSummary { savedAt: number; layers: number; names: string[]; bytes: number }

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
        if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return db().then((d) => new Promise<T | undefined>((resolve, reject) => {
    const t = d.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r ? r.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error ?? new Error('Transaction aborted'));
  }));
}

const getMeta = () => tx<SavedProject>('meta', 'readonly', (s) => s.get(PROJECT_KEY));
const getFileKeys = () => tx<IDBValidKey[]>('files', 'readonly', (s) => s.getAllKeys());

export async function readSavedSummary(): Promise<SavedSummary | null> {
  try {
    const m = await getMeta();
    if (!m || m.schema !== SCHEMA || !m.project.layers.length) return null;
    return {
      savedAt: m.savedAt,
      layers: m.project.layers.length,
      names: m.project.layers.map((l) => l.name),
      bytes: m.assets.reduce((n, a) => n + (a.size ?? 0), 0),
    };
  } catch { return null; }
}

/** Loads the saved project back into the store. Returns names of files that could not be restored. */
export async function restoreSaved(maxTex: number): Promise<{ missing: string[] }> {
  const m = await getMeta();
  if (!m) return { missing: [] };
  const assets: Record<string, MediaAsset> = {};
  const missing: string[] = [];
  for (const meta of m.assets) {
    const f = await tx<File>('files', 'readonly', (s) => s.get(meta.id));
    if (!f) { missing.push(meta.name); continue; }
    try { assets[meta.id] = await restoreAsset(meta, f, maxTex); } catch { missing.push(meta.name); }
  }
  for (const a of Object.values(getState().assets)) releaseAsset(a);
  setState({
    project: m.project,
    assets,
    durationModeTouched: m.durationModeTouched,
    selectedId: null, selectedCorner: null, currentTime: 0, playing: false,
  });
  return { missing };
}

export async function clearSaved() {
  await tx('meta', 'readwrite', (s) => { s.clear(); });
  await tx('files', 'readwrite', (s) => { s.clear(); });
}

// ---------------- autosave ----------------

let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let lastProject: Project | null = null;
let lastAssets: State['assets'] | null = null;
let saving = false;
let pending = false;

async function saveNow() {
  if (saving) { pending = true; return; }
  saving = true;
  const st = getState();
  setState({ save: { ...st.save, status: 'saving' } });
  try {
    // Only assets still referenced by a layer are kept.
    const used = new Set(st.project.layers.map((l) => l.assetId));
    const assets = Object.values(st.assets).filter((a) => used.has(a.id));
    const stored = new Set((await getFileKeys()) ?? []);
    for (const a of assets) {
      if (stored.has(a.id)) continue;
      await tx('files', 'readwrite', (s) => { s.put(a.file, a.id); });
    }
    for (const k of stored) if (!used.has(String(k))) await tx('files', 'readwrite', (s) => { s.delete(k); });
    const meta: SavedProject = {
      schema: SCHEMA,
      savedAt: Date.now(),
      project: st.project,
      assets: assets.map(({ file, url: _url, ...rest }) => ({ ...rest, size: file.size })),
      durationModeTouched: st.durationModeTouched,
    };
    await tx('meta', 'readwrite', (s) => { s.put(meta, PROJECT_KEY); });
    setState({ save: { status: 'saved', at: meta.savedAt } });
  } catch (e) {
    const err = e as DOMException;
    setState({ save: { status: 'error', at: getState().save.at, message: err?.name === 'QuotaExceededError' ? 'quota' : String(err?.message ?? e) } });
  } finally {
    saving = false;
    if (pending) { pending = false; schedule(); }
  }
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void saveNow(); }, 700);
}

/** Starts watching the store; saves ~0.7 s after the project or media change. */
export function startAutosave() {
  if (started) return;
  started = true;
  lastProject = getState().project;
  lastAssets = getState().assets;
  // Ask the browser not to evict our data under storage pressure (best effort).
  void navigator.storage?.persist?.().catch(() => false);
  setState({ save: { status: getState().project.layers.length ? 'saving' : 'saved', at: null } });
  if (getState().project.layers.length) schedule();
  subscribe(() => {
    const s = getState();
    if (s.project === lastProject && s.assets === lastAssets) return;
    lastProject = s.project; lastAssets = s.assets;
    schedule();
  });
  // Flush pending changes when the tab is hidden/closed.
  window.addEventListener('pagehide', () => { if (timer) { clearTimeout(timer); timer = null; void saveNow(); } });
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try { const e = await navigator.storage?.estimate?.(); return e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null; } catch { return null; }
}
