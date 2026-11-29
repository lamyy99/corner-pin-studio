import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Dev-only hooks for the automated test run (stripped from production builds).
if (import.meta.env.DEV) {
  void Promise.all([import('./lib/importer'), import('./lib/exporter'), import('./lib/player'), import('./lib/persist')]).then(([imp, exp, pl, ps]) => {
    Object.assign((window as unknown as { __cps: object }).__cps, { importFiles: imp.importFiles, exportMp4: exp.exportMp4, verifyFile: exp.verifyFile, preflight: exp.preflight, player: pl.player, persist: ps });
  });
}
