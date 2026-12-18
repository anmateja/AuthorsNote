// Spelling dictionaries. Plain Node with no Electron imports, so it can be unit-tested.
//
// The app ships its own dictionaries, so that spell checking works offline and never asks
// Google's servers for one, which is what Electron otherwise does. They're Chromium's, and
// their notices are in the same folder (see third-party-licences.html, from build/licences.ts).
//
// Electron looks for them in a Dictionaries folder inside the app's data, by a name it decides
// itself. If an Electron update changes that name, Electron stops finding them and e2e/spelling.e2e.mjs
// fails: get the new files from the same place, with the new name, and change DICTIONARY_VERSION.
//
// On Windows, Electron uses the system's own spell checker for a language Windows has installed,
// and none of this applies to that language. So far there's no known way to turn that off.
import fs from 'node:fs/promises';
import path from 'node:path';
import { writeAtomic } from './files.mjs';

export const SPELL_LANGUAGES = ['en-US', 'en-GB', 'en-CA', 'en-AU'];
export const DICTIONARY_VERSION = '10-2';

/**
 * Where Electron is told to download a dictionary from, should it want one it can't find.
 * The .invalid domain is reserved and never exists, so it fails without contacting anyone.
 */
export const NO_DOWNLOADS_URL = 'https://dictionaries.invalid/';

/** @param {string} language */
export const dictionaryFile = (language) => `${language}-${DICTIONARY_VERSION}.bdic`;

/** Puts the shipped dictionaries where Electron looks, leaving any that are already there and the same. */
/** @param {string} fromDir @param {string} toDir */
export async function installDictionaries(fromDir, toDir) {
  await fs.mkdir(toDir, { recursive: true });
  for (const language of SPELL_LANGUAGES) {
    const name = dictionaryFile(language);
    const bytes = await fs.readFile(path.join(fromDir, name));
    const current = await fs.readFile(path.join(toDir, name)).catch(() => null);
    if (!current || !current.equals(bytes)) await writeAtomic(path.join(toDir, name), bytes);
  }
}

/**
 * What to spell check in: the writer's choice, or else whatever this computer uses. A
 * language with no dictionary here only works if Windows has it, since nothing is downloaded.
 */
/** @param {unknown} chosen @param {unknown} systemLocale @param {string[]} available */
export function languagesFor(chosen, systemLocale, available) {
  if (typeof chosen === 'string' && SPELL_LANGUAGES.includes(chosen)) return [chosen];
  const locale = String(systemLocale ?? '');
  if (available.includes(locale)) return [locale];
  const language = locale.split('-')[0];
  if (language && available.includes(language)) return [language];
  return ['en-US'];
}
