// Runs the desktop app in development: starts the Vite dev server, then opens
// Electron pointed at it, so changes to the React app reload instantly.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const server = await createServer({ mode: 'desktop' });
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) throw new Error('Vite dev server did not report a URL');

const electron = createRequire(import.meta.url)('electron'); // path to the Electron binary
const child = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } });
child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
