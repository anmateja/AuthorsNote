// Fails if the JavaScript loaded at startup has grown past its limit (`npm run check:bundle`).
// Run it after a build. Catches a heavy import slipping into the code every visitor downloads.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** About 3% above its size when this was set. Lower it whenever the bundle shrinks, and raise it only on purpose. */
const LIMIT_KB = 340;

const dist = path.join(process.cwd(), 'dist');
const html = readFileSync(path.join(dist, 'index.html'), 'utf8');

// Everything the page itself asks for: its script, and the files that script needs straight away.
const files = [...html.matchAll(/(?:src|href)="(?:\.\/|\/)?(assets\/[^"]+\.js)"/g)].map((match) => match[1]);
if (!files.length) {
  console.error('No startup JavaScript found in dist/index.html. Run a build first.');
  process.exit(1);
}

const kb = files.reduce((total, file) => total + statSync(path.join(dist, file)).size / 1000, 0);
const summary = `${files.length} files: ${Math.round(kb)} KB, limit ${LIMIT_KB} KB`;
if (kb > LIMIT_KB) {
  console.error(`The JavaScript loaded at startup is too big. ${summary}`);
  process.exit(1);
}
console.log(summary);
