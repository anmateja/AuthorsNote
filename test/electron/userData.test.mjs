// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chooseUserDataDir, MARKER } from '../../electron/userData.mjs';

let appData;
beforeEach(() => { appData = fs.mkdtempSync(path.join(os.tmpdir(), 'an-appdata-')); });
afterEach(() => fs.rmSync(appData, { recursive: true, force: true }));

const current = () => path.join(appData, 'AuthorsNote');
const legacy = () => path.join(appData, 'nano-writer');
const busy = () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
const withData = (dir, text) => {
  fs.mkdirSync(path.join(dir, 'Local Storage'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Local Storage', 'data'), text);
};
const dataIn = (dir) => fs.readFileSync(path.join(dir, 'Local Storage', 'data'), 'utf8');

describe('chooseUserDataDir', () => {
  it('uses AuthorsNote on a fresh machine, and marks it as the one in use', () => {
    expect(chooseUserDataDir(appData)).toBe(current());
    expect(fs.existsSync(path.join(current(), MARKER))).toBe(true);
  });

  it('moves the folder an older copy left, with everything in it', () => {
    withData(legacy(), 'words');
    expect(chooseUserDataDir(appData)).toBe(current());
    expect(dataIn(current())).toBe('words');
    expect(fs.existsSync(legacy())).toBe(false);
  });

  it("moves it even when an empty AuthorsNote folder is already there, which Electron may have made", () => {
    withData(legacy(), 'words');
    fs.mkdirSync(path.join(current(), 'Cache'), { recursive: true });
    expect(chooseUserDataDir(appData)).toBe(current());
    expect(dataIn(current())).toBe('words');
    const aside = fs.readdirSync(appData).filter((name) => name.startsWith('AuthorsNote.old-'));
    expect(aside).toHaveLength(1);
    expect(fs.existsSync(path.join(appData, aside[0], 'Cache'))).toBe(true);
  });

  it('keeps using AuthorsNote once it is marked, and leaves any old folder alone', () => {
    withData(current(), 'new');
    fs.writeFileSync(path.join(current(), MARKER), '');
    withData(legacy(), 'old');
    expect(chooseUserDataDir(appData)).toBe(current());
    expect(dataIn(current())).toBe('new');
    expect(dataIn(legacy())).toBe('old');
  });

  it('is steady: a second start does nothing more', () => {
    withData(legacy(), 'words');
    chooseUserDataDir(appData);
    expect(chooseUserDataDir(appData)).toBe(current());
    expect(dataIn(current())).toBe('words');
    expect(fs.readdirSync(appData)).toEqual(['AuthorsNote']);
  });

  it("keeps using the old folder if it can't be moved, so nothing seems to be lost", () => {
    withData(legacy(), 'words');
    expect(chooseUserDataDir(appData, { rename: busy })).toBe(legacy());
    expect(dataIn(legacy())).toBe('words');
  });

  it("doesn't fail if the marker can't be written", () => {
    expect(chooseUserDataDir(appData, { mark: busy })).toBe(current());
  });
});
