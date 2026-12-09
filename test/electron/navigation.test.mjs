// @vitest-environment node
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isAppPage } from '../../electron/navigation.mjs';

const appFile = path.resolve('some', 'app', 'dist', 'index.html');
const appUrl = pathToFileURL(appFile).href;

describe('isAppPage, for the built app', () => {
  it.each([
    ['the app itself', appUrl],
    ['a page within it', `${appUrl}#/write/123`],
    ['the app, with a query', `${appUrl}?x=1`],
    ['the app, in other capitals', appUrl.replace('index.html', 'INDEX.html')],
  ])('allows %s', (_name, url) => {
    expect(isAppPage(url, { appFile })).toBe(true);
  });

  it.each([
    ['another local page', pathToFileURL(path.resolve('Downloads', 'evil.html')).href],
    ['another page beside the app', appUrl.replace('index.html', 'other.html')],
    ['a way out of the folder', appUrl.replace('dist/index.html', 'dist/../../evil/index.html')],
    ['a page on a network share', 'file://attacker/share/index.html'],
    ['a website', 'https://example.com/'],
    ['a script', 'javascript:alert(1)'],
    ['something that is not a URL', 'not a url'],
  ])('refuses %s', (_name, url) => {
    expect(isAppPage(url, { appFile })).toBe(false);
  });
});

describe('isAppPage, against the dev server', () => {
  const devUrl = 'http://localhost:5173/';

  it('allows the dev server', () => {
    expect(isAppPage('http://localhost:5173/write/1', { appFile, devUrl })).toBe(true);
  });

  it.each([
    ['a look-alike address', 'http://localhost:5173.example.com/'],
    ['another port', 'http://localhost:9999/'],
    ['a local file', appUrl],
  ])('refuses %s', (_name, url) => {
    expect(isAppPage(url, { appFile, devUrl })).toBe(false);
  });
});
