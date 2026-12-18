// @vitest-environment node
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// The preload script can't import anything (a sandboxed preload may only require electron), so the
// window's file API is listed in three places: the preload, the main process, and the DesktopApi
// type that the app is written against. The main process's handlers are type-checked against
// DesktopApi (npm run typecheck); this checks that the three lists name the same things.

const read = (file) => fs.readFileSync(file, 'utf8');
const sorted = (set) => [...set].sort();

/** The methods of DesktopApi, apart from `platform`. */
function apiMethods() {
  const body = read('src/lib/desktop.ts').match(/export interface DesktopApi \{([\s\S]*?)\n\}/)[1];
  return new Set([...body.matchAll(/^ {2}(\w+)\(/gm)].map((m) => m[1]));
}

/** What the preload exposes: name -> channel. */
function preloadChannels() {
  const body = read('electron/preload.cjs').match(/exposeInMainWorld\('desktop', \{([\s\S]*?)\n\}\);/)[1];
  return new Map([...body.matchAll(/^ {2}(\w+): (?:call|listen)\('([^']+)'\)/gm)].map((m) => [m[1], m[2]]));
}

describe('the desktop API', () => {
  it('has the same methods in the preload as in DesktopApi', () => {
    expect(sorted(preloadChannels().keys())).toEqual(sorted(apiMethods()));
  });

  it('answers every call that the preload makes, in the main process or the updater', () => {
    const answered = new Set(
      [...(read('electron/main.mjs') + read('electron/updates.mjs')).matchAll(/(?:handle|ipcMain\.handle)\('([^']+)'/g)].map((m) => m[1]),
    );
    const calls = [...preloadChannels()].filter(([name]) => !/^on[A-Z]/.test(name)).map(([, channel]) => channel);
    expect(calls.filter((channel) => !answered.has(channel))).toEqual([]);
  });

  it('has a preload call for every handler', () => {
    const channels = new Set(preloadChannels().values());
    const handled = [...read('electron/main.mjs').matchAll(/ {2}handle\('([^']+)'/g)].map((m) => m[1]);
    expect(handled.filter((channel) => !channels.has(channel))).toEqual([]);
  });

  it('uses each method name as its channel, apart from the update ones', () => {
    const odd = [...preloadChannels()].filter(([name, channel]) => name !== channel && !/^on[A-Z]|Update/.test(name));
    expect(odd).toEqual([]);
  });
});
