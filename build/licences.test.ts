// @vitest-environment node
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectPackages, packageDir, readPackage, renderLicences, runtimeDirs, type ThirdParty } from './licences';

const root = process.cwd().replace(/\\/g, '/');
const mod = (p: string) => `${root}/node_modules/${p}`;

describe('packageDir', () => {
  it('finds the package a bundled file belongs to', () => {
    expect(packageDir('/app/node_modules/react/index.js')).toBe('/app/node_modules/react');
    expect(packageDir('/app/node_modules/@tiptap/core/dist/index.js')).toBe('/app/node_modules/@tiptap/core');
  });

  it('uses the innermost package for nested installs', () => {
    expect(packageDir('/app/node_modules/a/node_modules/b/x.js')).toBe('/app/node_modules/a/node_modules/b');
  });

  it("handles Windows paths, and the markers bundlers add to file names", () => {
    expect(packageDir('C:\\app\\node_modules\\react\\index.js')).toBe('C:/app/node_modules/react');
    expect(packageDir('\0/app/node_modules/react/index.js?commonjs-module')).toBe('/app/node_modules/react');
  });

  it("ignores the app's own files", () => {
    expect(packageDir('/app/src/main.tsx')).toBeNull();
    expect(packageDir('\0vite/preload-helper.js')).toBeNull();
    expect(packageDir('/app/node_modules/@scope')).toBeNull();
  });
});

describe('readPackage', () => {
  it('reads the name, version, licence and licence text', () => {
    const react = readPackage(mod('react'))!;
    expect(react).toMatchObject({ name: 'react', licence: 'MIT' });
    expect(react.version).toMatch(/^\d+\./);
    expect(react.text).toContain('Permission is hereby granted, free of charge');
    expect(react.url).toMatch(/^https:\/\//);
  });

  it('is null for a folder that is not a package', () => {
    expect(readPackage(path.join(root, 'src'))).toBeNull();
    expect(readPackage(mod('no-such-package'))).toBeNull();
  });
});

describe('collectPackages', () => {
  it('lists each package once, in name order', () => {
    const list = collectPackages([
      mod('react/index.js'), mod('react/jsx-runtime.js'), mod('@tiptap/core/dist/index.js'), mod('jszip/lib/index.js'), `${root}/src/main.tsx`,
    ]);
    const names = list.map((p) => p.name);
    expect(names).toEqual([...new Set(names)].sort((a, b) => a.localeCompare(b)));
    expect(names).toEqual(expect.arrayContaining(['@tiptap/core', 'jszip', 'react']));
    expect(names).not.toContain('authors-note');
    expect(list.find((p) => p.name === 'jszip')!.licence).toBe('(MIT OR GPL-3.0-or-later)');
  });

  it('includes what those packages depend on, which may be built into them', () => {
    const names = collectPackages([mod('jszip/dist/jszip.min.js')]).map((p) => p.name);
    expect(names).toContain('pako');
    expect(names).toContain('readable-stream'); // a dependency of a dependency
  });

  it('adds the run-time packages from the lockfile', () => {
    const dirs = runtimeDirs(root);
    expect(dirs).toContain(mod('electron-updater'));
    expect(dirs).not.toContain(mod('vite')); // a build tool, which doesn't ship
    expect(collectPackages([], dirs).map((p) => p.name)).toContain('electron-updater');
  });

  it('gives no run-time packages without a lockfile', () => {
    expect(runtimeDirs(path.join(root, 'src'))).toEqual([]);
  });
});

describe('renderLicences', () => {
  const packages: ThirdParty[] = [
    { name: 'alpha', version: '1.0.0', licence: 'MIT', url: 'https://example.com/alpha', text: 'Copyright <someone> & co' },
    { name: 'beta', version: '2.1.0', licence: 'ISC', url: null, text: null },
    { name: 'gamma', version: '0.3.0', licence: 'MIT', url: null, text: 'Gamma licence text' },
  ];
  const html = renderLicences(packages);

  it('lists every package with its licence and text', () => {
    expect(html).toContain('<h2>alpha <small>1.0.0</small></h2>');
    expect(html).toContain('<a href="https://example.com/alpha"');
    expect(html).toContain('Gamma licence text');
    expect(html).toContain('built with the 3 open-source packages');
    expect(html).toContain('MIT (2), ISC (1)');
  });

  it('escapes what packages say about themselves', () => {
    expect(html).toContain('Copyright &lt;someone&gt; &amp; co');
    expect(html).not.toContain('<someone>');
  });

  it('says so when a package has no licence file', () => {
    expect(html).toContain("This package doesn't include a licence file. It's released under the ISC licence.");
  });

  it('mentions Electron and Chromium in the desktop app only', () => {
    expect(html).not.toContain('Electron');
    expect(renderLicences(packages, { desktop: true })).toContain('LICENSES.chromium.html');
  });
});
