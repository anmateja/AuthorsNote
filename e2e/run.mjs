// Runs every end-to-end suite against the built desktop app (`npm run test:e2e`).
// Each suite launches the real Electron app with a throwaway profile and folders,
// and prints one PASS or FAIL line per check. With --hidden the app's windows open off the screen.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const suites = readdirSync(here).filter((f) => f.endsWith('.e2e.mjs')).sort();
const env = process.argv.includes('--hidden') ? { ...process.env, AN_E2E_HIDDEN: '1' } : process.env;
let passed = 0;
let failed = 0;

for (const suite of suites) {
  const r = spawnSync(process.execPath, [path.join(here, suite), process.cwd()], { encoding: 'utf8', env });
  const lines = `${r.stdout}${r.stderr}`.split('\n');
  const pass = lines.filter((l) => l.startsWith('PASS')).length;
  const fail = lines.filter((l) => l.startsWith('FAIL'));
  passed += pass;
  failed += fail.length + (pass + fail.length === 0 || r.status ? 1 : 0);
  console.log(`${fail.length || !pass ? '✖' : '✔'} ${suite}: ${pass} passed${fail.length ? `, ${fail.length} failed` : ''}`);
  for (const l of fail) console.log(`    ${l}`);
  for (const l of lines.filter((x) => x.startsWith('ALERT') || x.startsWith('NOTE'))) console.log(`    ${l}`);
  if (!pass && !fail.length) console.log(lines.slice(0, 8).join('\n'));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
