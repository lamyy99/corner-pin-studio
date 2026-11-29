import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Dev-only helper used by the automated test page: POST /__save?name=x.mp4 writes the body
 * into ./test-output so exported files can be checked with ffprobe. Not part of production builds.
 */
function devSaveOutput(): Plugin {
  return {
    name: 'dev-save-output',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__save', (req, res) => {
        const url = new URL(req.url ?? '', 'http://x');
        const name = path.basename(url.searchParams.get('name') ?? 'out.bin');
        const dir = path.resolve(process.cwd(), 'test-output');
        fs.mkdirSync(dir, { recursive: true });
        const ws = fs.createWriteStream(path.join(dir, name));
        req.pipe(ws);
        ws.on('finish', () => { res.statusCode = 200; res.end('ok'); });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), devSaveOutput()],
  // GitHub Pages serves the app under /<repo>/; set BASE_PATH in CI, '/' locally.
  base: process.env.BASE_PATH ?? '/',
  server: { port: 5173 },
});
