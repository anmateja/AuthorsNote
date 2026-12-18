// Where the app keeps its settings and word counts. Plain Node with no Electron imports, so it can be unit-tested.
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** The folder name now, and the one the app used before it was renamed. */
export const USER_DATA_NAME = 'AuthorsNote';
export const LEGACY_USER_DATA_NAME = 'nano-writer';
/**
 * A file the app leaves in its data folder to say that this is the folder in use. Electron makes a
 * folder by the app's name itself, and an older copy of the app may have left one, so a folder merely
 * being there says nothing about whether it holds the writer's data.
 */
export const MARKER = '.authorsnote-data-folder';

/**
 * @typedef {object} FsOps Only for tests.
 * @property {(p: string) => boolean} exists
 * @property {(from: string, to: string) => void} rename
 * @property {(dir: string) => void} mkdir
 * @property {(file: string) => void} mark
 */

/** @type {FsOps} */
const realFs = {
  exists: existsSync,
  rename: renameSync,
  mkdir: (dir) => { mkdirSync(dir, { recursive: true }); },
  mark: (file) => writeFileSync(file, 'This folder holds the data of AuthorsNote.\n'),
};

/**
 * Picks the data folder: AuthorsNote, inside the Windows app data folder.
 * - If it has been marked as in use, that's the one.
 * - Otherwise, a folder left by the app's old name is moved there, so nothing is lost. A folder already
 *   called AuthorsNote that was never marked is set aside under another name first, not deleted.
 * - If the move can't be done (the old app may still be running and holding the folder), the old
 *   folder is used as it is until a later start can move it.
 * @param {string} appData
 * @param {Partial<FsOps>} [ops]
 * @returns {string}
 */
export function chooseUserDataDir(appData, ops = {}) {
  const { exists, rename, mkdir, mark } = { ...realFs, ...ops };
  const current = path.join(appData, USER_DATA_NAME);
  const legacy = path.join(appData, LEGACY_USER_DATA_NAME);
  const marker = path.join(current, MARKER);
  const claim = () => {
    try {
      mkdir(current);
      mark(marker);
    } catch { /* the app works without it, and tries again next time */ }
    return current;
  };

  if (exists(marker)) return current;
  if (!exists(legacy)) return claim();
  try {
    if (exists(current)) rename(current, path.join(appData, `${USER_DATA_NAME}.old-${Date.now()}`));
    rename(legacy, current);
  } catch {
    return legacy;
  }
  return claim();
}
