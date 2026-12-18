// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dictionaryFile, installDictionaries, languagesFor, SPELL_LANGUAGES } from '../../electron/spelling.mjs';

const shipped = path.resolve('electron', 'dictionaries');

describe('the dictionaries that ship with the app', () => {
  it.each(SPELL_LANGUAGES)('%s is there, with its notice', (language) => {
    expect(fs.statSync(path.join(shipped, dictionaryFile(language))).size).toBeGreaterThan(100_000);
    const notice = fs.readFileSync(path.join(shipped, `README_${language.replace('-', '_')}.txt`), 'utf8');
    expect(notice).toContain('Copyright 2000-2018 by Kevin Atkinson');
  });
});

describe('installDictionaries', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-spell-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('puts all four where Electron looks, creating the folder', async () => {
    await installDictionaries(shipped, path.join(dir, 'Dictionaries'));
    expect(fs.readdirSync(path.join(dir, 'Dictionaries')).sort()).toEqual(SPELL_LANGUAGES.map(dictionaryFile).sort());
  });

  it('copies them exactly', async () => {
    await installDictionaries(shipped, dir);
    const name = dictionaryFile('en-GB');
    expect(fs.readFileSync(path.join(dir, name)).equals(fs.readFileSync(path.join(shipped, name)))).toBe(true);
  });

  it('replaces a damaged one', async () => {
    const name = dictionaryFile('en-CA');
    fs.writeFileSync(path.join(dir, name), 'damaged');
    await installDictionaries(shipped, dir);
    expect(fs.statSync(path.join(dir, name)).size).toBe(fs.statSync(path.join(shipped, name)).size);
  });

  it("leaves one alone that's already right", async () => {
    await installDictionaries(shipped, dir);
    const file = path.join(dir, dictionaryFile('en-AU'));
    const long = new Date('2020-06-15T12:00:00Z');
    fs.utimesSync(file, long, long);
    await installDictionaries(shipped, dir);
    expect(fs.statSync(file).mtime.getTime()).toBe(long.getTime());
  });

  it('says so if a dictionary is missing from the app', async () => {
    await expect(installDictionaries(path.join(dir, 'nowhere'), path.join(dir, 'to'))).rejects.toThrow();
  });
});

describe('languagesFor', () => {
  const available = ['en-US', 'en-GB', 'fr', 'de-DE'];

  it("uses the writer's choice over the computer's language", () => {
    expect(languagesFor('en-AU', 'en-GB', available)).toEqual(['en-AU']);
  });

  it("follows the computer when there's no choice", () => {
    expect(languagesFor(null, 'en-GB', available)).toEqual(['en-GB']);
    expect(languagesFor(null, 'de-DE', available)).toEqual(['de-DE']);
  });

  it('falls back from a regional language to the plain one', () => {
    expect(languagesFor(null, 'fr-CA', available)).toEqual(['fr']);
  });

  it('ignores a choice it has no dictionary for', () => {
    expect(languagesFor('xx-XX', 'en-GB', available)).toEqual(['en-GB']);
  });

  it('falls back to American English when nothing else fits', () => {
    expect(languagesFor(null, 'tlh-KX', available)).toEqual(['en-US']);
    expect(languagesFor(null, undefined, available)).toEqual(['en-US']);
  });
});
