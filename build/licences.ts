import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * Writes third-party-licences.html into the build: the name, version, licence
 * and licence text of every package whose code ends up in the app. MIT, BSD and
 * ISC licences ask for their notices to travel with the software, and bundling
 * the code into one file would otherwise leave them behind.
 *
 * The list comes from the bundle itself, so it can't drift from what ships. It
 * also names those packages' own dependencies, since some packages arrive with
 * theirs already built in (JSZip carries pako, for one).
 * The desktop app also carries the packages its main process loads (anything in
 * package.json "dependencies", such as the updater), which are added from the lockfile.
 */

export const LICENCES_FILE = 'third-party-licences.html';

export interface ThirdParty {
  name: string;
  version: string;
  licence: string;
  /** The package's homepage or repository, when it gives one. */
  url: string | null;
  /** The text of its licence file, or null if it ships without one. */
  text: string | null;
}

/**
 * The desktop app's spelling dictionaries (electron/dictionaries), which aren't npm packages.
 * Each one's notice is read from the file that ships beside it.
 */
export function dictionaryNotices(root: string): ThirdParty[] {
  const folder = path.join(root, 'electron', 'dictionaries');
  return fs.readdirSync(folder).flatMap((file) => {
    const found = /^(en-[A-Z]{2})-(\d+-\d+)\.bdic$/.exec(file);
    if (!found) return [];
    const [, language, version] = found;
    return [{
      name: `Spelling dictionary (${language})`,
      version: version.replace('-', '.'),
      licence: 'SCOWL, with Ispell (BSD) and others: see the notice',
      url: 'https://chromium.googlesource.com/chromium/deps/hunspell_dictionaries/',
      text: fs.readFileSync(path.join(folder, `README_${language.replace('-', '_')}.txt`), 'utf8'),
    }];
  });
}

/** The folder of the package a file belongs to, or null for files outside node_modules. */
export function packageDir(file: string): string | null {
  const clean = file.replace(/^\0+/, '').replace(/[?#].*$/, '').replace(/\\/g, '/');
  const at = clean.lastIndexOf('/node_modules/');
  if (at < 0) return null;
  const parts = clean.slice(at + '/node_modules/'.length).split('/');
  const scoped = parts[0].startsWith('@');
  const name = parts.slice(0, scoped ? 2 : 1);
  if (name.length < (scoped ? 2 : 1) || name.some((p) => !p)) return null;
  return `${clean.slice(0, at)}/node_modules/${name.join('/')}`;
}

const repoUrl = (repository: unknown): string | null => {
  const raw = typeof repository === 'string' ? repository : (repository as { url?: string } | undefined)?.url;
  if (!raw) return null;
  const url = raw.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/\.git$/, '').replace(/^github:/, 'https://github.com/');
  return /^https?:\/\//.test(url) ? url : /^[\w.-]+\/[\w.-]+$/.test(url) ? `https://github.com/${url}` : null;
};

/** Reads a package's details and licence text from its folder. Null if it isn't a package. */
export function readPackage(dir: string): ThirdParty | null {
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
  if (typeof pkg.name !== 'string') return null;
  const declared = pkg.license ?? (Array.isArray(pkg.licenses) ? pkg.licenses.map((l: { type?: string }) => l.type).join(' OR ') : null);
  const licence = typeof declared === 'string' ? declared : (declared as { type?: string } | null)?.type ?? 'Unknown';
  const file = fs.readdirSync(dir).filter((f) => /^(licen[sc]e|copying|notice)/i.test(f)).sort()[0];
  const text = file && fs.statSync(path.join(dir, file)).isFile() ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : null;
  return {
    name: pkg.name,
    version: String(pkg.version ?? ''),
    licence,
    url: (typeof pkg.homepage === 'string' && /^https?:\/\//.test(pkg.homepage) ? pkg.homepage : null) ?? repoUrl(pkg.repository),
    text,
  };
}

/** Where `name` resolves from inside the package at `from`, the way Node looks it up. */
function resolveDependency(from: string, name: string): string | null {
  let dir = from;
  for (;;) {
    const candidate = `${dir}/node_modules/${name}`;
    if (fs.existsSync(`${candidate}/package.json`)) return candidate;
    const at = dir.lastIndexOf('/node_modules/');
    if (at < 0) return null;
    dir = dir.slice(0, at);
  }
}

/** Adds the packages each one depends on, and theirs. Some packages ship with their dependencies already built in. */
function withDependencies(dirs: Set<string>): Set<string> {
  const queue = [...dirs];
  for (let dir = queue.pop(); dir; dir = queue.pop()) {
    let deps: Record<string, string> = {};
    try {
      deps = JSON.parse(fs.readFileSync(`${dir}/package.json`, 'utf8')).dependencies ?? {};
    } catch { /* not a package; readPackage skips it too */ }
    for (const name of Object.keys(deps)) {
      const found = resolveDependency(dir, name);
      if (found && !dirs.has(found)) {
        dirs.add(found);
        queue.push(found);
      }
    }
  }
  return dirs;
}

/**
 * The packages behind a list of bundled files, plus everything they depend on,
 * one entry per name and version, in name order.
 */
export function collectPackages(files: Iterable<string>, extraDirs: Iterable<string> = []): ThirdParty[] {
  const dirs = new Set<string>([...extraDirs].map((d) => d.replace(/\\/g, '/')));
  for (const file of files) {
    const dir = packageDir(file);
    if (dir) dirs.add(dir);
  }
  withDependencies(dirs);
  const found = new Map<string, ThirdParty>();
  for (const dir of dirs) {
    const pkg = readPackage(dir);
    if (pkg) found.set(`${pkg.name}@${pkg.version}`, pkg);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** Folders of the packages the lockfile marks as needed at run time (not dev-only). */
export function runtimeDirs(root: string): string[] {
  try {
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')) as { packages: Record<string, { dev?: boolean }> };
    return Object.entries(lock.packages).filter(([p, info]) => p && !info.dev).map(([p]) => path.join(root, p).replace(/\\/g, '/'));
  } catch {
    return [];
  }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The page itself. `?theme=dark` or `?theme=light` in its address overrides the system's colours. */
export function renderLicences(packages: ThirdParty[], { desktop = false } = {}): string {
  const counts = new Map<string, number>();
  for (const p of packages) counts.set(p.licence, (counts.get(p.licence) ?? 0) + 1);
  const summary = [...counts].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${esc(l)} (${n})`).join(', ');
  const entries = packages.map((p) => `<section>
<h2>${esc(p.name)} <small>${esc(p.version)}</small></h2>
<p>${esc(p.licence)}${p.url ? ` · <a href="${esc(p.url)}" target="_blank" rel="noreferrer">${esc(p.url)}</a>` : ''}</p>
${p.text ? `<pre>${esc(p.text)}</pre>` : `<p><em>This package doesn't include a licence file. It's released under the ${esc(p.licence)} licence.</em></p>`}
</section>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Third-party licences</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root{color-scheme:light dark;--bg:#fcfcfb;--text:#0b0b0b;--muted:#6f6e69;--border:#e2dfd8;--link:#9b3ec9}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#1a1a19;--text:#f0efec;--muted:#9a998f;--border:#2f2f2c;--link:#c48ae6}}
:root[data-theme=dark]{color-scheme:dark;--bg:#1a1a19;--text:#f0efec;--muted:#9a998f;--border:#2f2f2c;--link:#c48ae6}
:root[data-theme=light]{color-scheme:light}
body{margin:0;padding:20px 24px;background:var(--bg);color:var(--text);font:14px/1.5 system-ui,'Segoe UI',sans-serif}
h1{font-size:20px;margin:0 0 8px}h2{font-size:15px;margin:0}small{font-weight:400;color:var(--muted)}
p{margin:4px 0}a{color:var(--link)}.muted{color:var(--muted)}
section{padding:14px 0;border-top:1px solid var(--border)}
pre{margin:8px 0 0;white-space:pre-wrap;word-break:break-word;font:12px/1.45 Consolas,'Courier New',monospace;color:var(--muted)}
</style>
<script>var t=new URLSearchParams(location.search).get('theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;</script>
</head><body>
<h1>Third-party licences</h1>
<p>This app is built with the ${packages.length} open-source packages below. Thank you to the people who make them.</p>
<p class="muted">${summary}</p>
${desktop ? '<p class="muted">The desktop app also runs on Electron and Chromium. Their notices are in LICENSE.electron.txt and LICENSES.chromium.html, in the folder the app is installed in.</p>' : ''}
${entries}
</body></html>
`;
}

/** The Vite plugin: adds the page to every build, and a stand-in while developing. */
export function thirdPartyLicences({ desktop = false } = {}): Plugin {
  let root = process.cwd();
  return {
    name: 'third-party-licences',
    configResolved(config) {
      root = config.root;
    },
    generateBundle(_options, bundle) {
      const files: string[] = [];
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'chunk') files.push(...Object.keys(chunk.modules), ...chunk.moduleIds);
      }
      const packages = [...collectPackages(files, desktop ? runtimeDirs(root) : []), ...(desktop ? dictionaryNotices(root) : [])];
      this.emitFile({ type: 'asset', fileName: LICENCES_FILE, source: renderLicences(packages, { desktop }) });
    },
    configureServer(server) {
      // The list comes from the finished bundle, which the dev server never makes.
      server.middlewares.use(`/${LICENCES_FILE}`, (_req, res) => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(renderLicences([]).replace('</h1>', '</h1>\n<p><strong>The full list is made when the app is built (npm run build).</strong></p>'));
      });
    },
  };
}
