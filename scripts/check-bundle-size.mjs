// Fails if the JavaScript loaded at startup has grown past its limit (`npm run check:bundle`).
// Run it after a build. Catches a heavy import slipping into the code every visitor downloads.
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/** About 3% above its size when this was set. Lower it whenever the bundle shrinks, and raise it only on purpose. */
const LIMIT_KB = 1450;

const assets = path.join(process.cwd(), 'dist', 'assets');
const entry = readdirSync(assets)
  .filter((name) => /^index-.*\.js$/.test(name))
  .map((name) => ({ name, kb: statSync(path.join(assets, name)).size / 1000 }))
  .sort((a, b) => b.kb - a.kb)[0];

if (!entry) {
  console.error('No startup bundle found in dist/assets. Run a build first.');
  process.exit(1);
}

const summary = `${entry.name}: ${Math.round(entry.kb)} KB, limit ${LIMIT_KB} KB`;
if (entry.kb > LIMIT_KB) {
  console.error(`The startup bundle is too big. ${summary}`);
  process.exit(1);
}
console.log(summary);
