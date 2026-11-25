// Builds a signed Windows installer and uploads it as a draft GitHub release,
// which the installed apps update from once you publish it.
//
//   npm run desktop:release              (signed: requires the Azure settings)
//   npm run desktop:release -- --unsigned (skip signing, e.g. before signing is set up)
//
// Secrets come from .env.release (never committed; see .env.release.example).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const unsigned = process.argv.includes('--unsigned');

// ---------- load .env.release ----------
if (existsSync('.env.release')) {
  for (const line of readFileSync('.env.release', 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trimStart().startsWith('#') && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
}

const fail = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};

// ---------- check settings ----------
const required = ['GH_TOKEN'];
const signingVars = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'NW_SIGN_ENDPOINT', 'NW_SIGN_ACCOUNT', 'NW_SIGN_PROFILE', 'NW_SIGN_PUBLISHER'];
const missing = [...required, ...(unsigned ? [] : signingVars)].filter((k) => !process.env[k]);
if (missing.length) {
  fail(`Missing in .env.release: ${missing.join(', ')}\n  Copy .env.release.example to .env.release and fill it in.` +
    (unsigned ? '' : '\n  (To release without signing, run: npm run desktop:release -- --unsigned)'));
}
if (unsigned) {
  for (const k of signingVars) delete process.env[k]; // make sure nothing half-configured gets used
}

// ---------- check the repo ----------
const git = (...args) => spawnSync('git', args, { encoding: 'utf8' }).stdout.trim();
if (git('status', '--porcelain')) fail('You have uncommitted changes. Commit them first, so the release matches the code.');
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
console.log(`\nReleasing AuthorsNote ${version} (${unsigned ? 'UNSIGNED' : 'signed'})\n`);

// ---------- build and publish ----------
const run = (cmd) => {
  const r = spawnSync(cmd, { stdio: 'inherit', shell: true, env: process.env });
  if (r.status !== 0) fail(`Failed: ${cmd}`);
};
run('npm run desktop:build');
run('npx electron-builder --config electron-builder.config.cjs --win --publish always');

const owner = process.env.NW_RELEASE_OWNER || 'anmateja';
const repo = process.env.NW_RELEASE_REPO || 'nano-writer-releases';
console.log(`
✔ Uploaded AuthorsNote ${version} as a DRAFT release.

Next: open https://github.com/${owner}/${repo}/releases, check the draft, and click
"Publish release". Installed apps pick it up within a few hours (or at their next start).
`);
