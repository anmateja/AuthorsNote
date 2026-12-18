// File operations for documents and projects. Everything here is plain Node with
// no Electron imports, so it can be unit-tested against real temporary folders.
// main.mjs exposes these to the app through IPC.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

/** The extension of new documents. */
export const DOC_EXT = 'an';
/** Documents made before the rename end in .nwd. They still open, and keep their name and extension. */
export const LEGACY_DOC_EXT = 'nwd';
export const DOC_EXTS = [DOC_EXT, LEGACY_DOC_EXT];

/** Whether the path ends in a document extension, in any capitals. @param {string} p */
export const hasDocExt = (p) => DOC_EXTS.includes(path.extname(p).slice(1).toLowerCase());
/** The extension a document already has, so that renaming or moving it doesn't change it. @param {string} file */
const extOf = (file) => path.extname(file).slice(1) || DOC_EXT;
export const PROJECT_FILE = 'project.json';

/** For menu labels. */
export { countWords } from './words.mjs';

/**
 * On Windows, antivirus or the search indexer can hold a just-written file open
 * for a moment, and renaming it then fails. Those locks clear quickly, so retry
 * briefly before giving up.
 */
/**
 * @param {string} from
 * @param {string} to
 * @param {(from: string, to: string) => Promise<void>} [rename]
 */
export async function renameWithRetry(from, to, rename = fs.rename) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (e) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(errCode(e) ?? '')) throw e;
      await new Promise((r) => setTimeout(r, 50 * 2 ** attempt)); // 50 ms up to 1.6 s
    }
  }
}

/** The `code` of a failed file operation, such as 'ENOENT'. @param {unknown} e */
const errCode = (e) => (e instanceof Error && 'code' in e ? String(e.code) : undefined);

/**
 * Writes a file and waits for the system to put it on the disk, not just in its cache.
 * Without that, a power cut just after the rename below could leave the new name
 * pointing at an empty or partly written file.
 * @param {string} file
 * @param {string | Uint8Array} data
 */
async function writeAndSync(file, data) {
  const handle = await fs.open(file, 'w');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Writes go through a per-file queue and a temp file + rename, so a crash mid-save never leaves half a document. */
/** @type {Map<string, Promise<void>>} */
const queues = new Map();
/**
 * @param {string} file
 * @param {string | Uint8Array} data
 * @param {() => Promise<void>} [before] Runs in the file's turn, just before it's written, so nothing can write in between.
 */
export function writeAtomic(file, data, before) {
  const prev = queues.get(file) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    await before?.();
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
    try {
      await writeAndSync(tmp, data);
      await renameWithRetry(tmp, file);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {}); // Don't leave half a temp file beside the document.
      throw e;
    }
  });
  queues.set(file, next);
  next.finally(() => { if (queues.get(file) === next) queues.delete(file); }).catch(() => {});
  return next;
}

/**
 * Identifies what a document file says, so that a save can tell the file has been changed by
 * something else since the app read or wrote it. Its content, not its modified time: a backup
 * or sync tool touching a file doesn't change it.
 * @param {string} text
 */
export const revisionOf = (text) => createHash('sha1').update(text).digest('hex');

/**
 * Reads a document file, with its revision.
 * @param {string} file
 */
export async function readDocChecked(file) {
  const text = await fs.readFile(file, 'utf8');
  return { text, revision: revisionOf(text) };
}

/** A name for the copy of a document that something else changed, beside it. @param {string} file */
async function outsideCopyPath(file) {
  const ext = path.extname(file);
  const d = new Date();
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;
  const stem = path.join(path.dirname(file), `${path.basename(file, ext)} (outside changes, ${stamp})`);
  for (let n = 1; ; n++) {
    const candidate = `${stem}${n > 1 ? ` ${n}` : ''}${ext}`;
    if (!existsSync(candidate)) return candidate;
  }
}

/**
 * Saves a document, unless the file has been changed by something else since `expected`, the
 * revision the app last read or wrote. Then what's in the file is kept in a copy beside it
 * before the app's text replaces it, so neither version is lost. With no `expected` (a document
 * the app made itself, or a file it hasn't read) it just saves.
 * @param {string} file
 * @param {string} data
 * @param {string | null | undefined} expected
 * @returns {Promise<{ revision: string, keptCopy?: string }>}
 */
export async function writeDocChecked(file, data, expected) {
  /** @type {string | undefined} */
  let keptCopy;
  await writeAtomic(file, data, async () => {
    if (!expected) return;
    /** @type {string | null} */
    let current = null;
    try {
      current = await fs.readFile(file, 'utf8');
    } catch (e) {
      if (errCode(e) !== 'ENOENT') throw e;
    }
    if (current === null || current === data || revisionOf(current) === expected) return;
    keptCopy = await outsideCopyPath(file);
    await writeAndSync(keptCopy, current);
  });
  return { revision: revisionOf(data), keptCopy };
}

/** @param {string} file */
const pendingWrite = (file) => queues.get(file) ?? Promise.resolve();

/** @param {unknown} p @returns {asserts p is string} */
export function assertDocPath(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || !hasDocExt(p)) {
    throw new Error(`Not an AuthorsNote document path: ${p}`);
  }
}

/** Characters Windows doesn't allow in file names. */
/** @param {unknown} name */
export const cleanName = (name) =>
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what this removes.
  (String(name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/[. ]+$/, '').trim() || 'Untitled document').slice(0, 120);

/**
 * Choosing a free name and then creating it must happen as one step. A file
 * doesn't exist until its write finishes, so without this, two documents created
 * together would both see "Untitled document.an" as free and share one file,
 * each overwriting the other. Everything that claims a name runs through here,
 * one at a time.
 */
/** @type {Promise<unknown>} */
let nameQueue = Promise.resolve();
/**
 * @template T
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
function claimingName(task) {
  const run = nameQueue.then(task);
  nameQueue = run.catch(() => {});
  return run;
}

/** `except` is the item being renamed: its own name counts as free, in any capitalisation. */
/** @param {string} candidate @param {string} [except] */
const isFree = (candidate, except) => candidate.toLowerCase() === except?.toLowerCase() || !existsSync(candidate);

/** "Chapter 1.an", or "Chapter 1 (2).an" if that already exists. */
/** @param {string} dir @param {string} base @param {string} ext @param {string} [except] */
function uniquePath(dir, base, ext, except) {
  for (let i = 1; ; i++) {
    const candidate = path.join(dir, `${base}${i === 1 ? '' : ` (${i})`}.${ext}`);
    if (isFree(candidate, except)) return candidate;
  }
}

/** "My Novel", or "My Novel (2)" if that folder already exists. */
/** @param {string} parent @param {string} base @param {string} [except] */
function uniqueDir(parent, base, except) {
  for (let i = 1; ; i++) {
    const candidate = path.join(parent, `${base}${i === 1 ? '' : ` (${i})`}`);
    if (isFree(candidate, except)) return candidate;
  }
}

/** @param {string} dir */
export const isProjectDir = (dir) => path.isAbsolute(dir) && existsSync(path.join(dir, PROJECT_FILE));

/** Project operations only ever touch folders that really are projects. */
/** @param {unknown} dir @returns {asserts dir is string} */
export function assertProjectDir(dir) {
  if (typeof dir !== 'string' || !isProjectDir(dir)) throw new Error(`Not an AuthorsNote project folder: ${dir}`);
}

// ---------- documents ----------

/** Creates a new document file in `dir`, named after the title, without overwriting anything. */
/** @param {string} dir @param {string} title @param {string} data */
export function createDocFile(dir, title, data) {
  return claimingName(async () => {
    const file = uniquePath(dir, cleanName(title), DOC_EXT);
    await writeAtomic(file, data);
    return file;
  });
}

/** Renames a document file to match its title; returns the (possibly unchanged) path. */
/** @param {string} file @param {string} title */
export function renameDocFile(file, title) {
  assertDocPath(file);
  return claimingName(async () => {
    const target = uniquePath(path.dirname(file), cleanName(title), extOf(file), file);
    if (target === file) return file;
    await pendingWrite(file);
    await renameWithRetry(file, target);
    await carryHistory(file, target);
    return target;
  });
}

/** Moves a document's file into another folder, never overwriting; returns its new path. */
/** @param {string} file @param {string} destDir */
export function moveDocFile(file, destDir) {
  assertDocPath(file);
  return claimingName(async () => {
    if (path.resolve(path.dirname(file)).toLowerCase() === path.resolve(destDir).toLowerCase()) return file;
    await fs.mkdir(destDir, { recursive: true });
    const target = uniquePath(destDir, path.basename(file, path.extname(file)), extOf(file));
    await pendingWrite(file);
    try {
      await renameWithRetry(file, target);
    } catch (e) {
      if (errCode(e) !== 'EXDEV') throw e; // different drive: rename can't work, so copy then delete
      await fs.copyFile(file, target);
      await fs.unlink(file);
    }
    await carryHistory(file, target);
    return target;
  });
}

// ---------- version history: a folder beside each document that has versions ----------

const INDEX_FILE = 'index.json';
/** Version IDs become file names, so nothing else may reach the disk. Matches VERSION_ID in src/lib/versions.ts. */
const VERSION_ID = /^[a-z0-9-]{1,64}$/;

/** "Chapter 1.an" keeps its versions in "Chapter 1.an.history". */
/** @param {string} file */
export const historyDir = (file) => `${file}.history`;

/** @param {unknown} id @returns {asserts id is string} */
function assertVersionId(id) {
  if (typeof id !== 'string' || !VERSION_ID.test(id)) throw new Error(`Not a version ID: ${id}`);
}

/** @param {string} file @param {string} id */
function snapshotPath(file, id) {
  assertDocPath(file);
  assertVersionId(id);
  return path.join(historyDir(file), `${id}.json.gz`);
}

/**
 * @template T
 * @param {unknown} e
 * @param {T} value
 * @returns {T}
 */
const orMissing = (e, value) => {
  if (errCode(e) === 'ENOENT') return value;
  throw e;
};

/** @param {string} file */
export async function readHistoryIndex(file) {
  assertDocPath(file);
  return fs.readFile(path.join(historyDir(file), INDEX_FILE), 'utf8').catch((e) => orMissing(e, null));
}

/** @param {string} file @param {string} data */
export async function writeHistoryIndex(file, data) {
  assertDocPath(file);
  await writeAtomic(path.join(historyDir(file), INDEX_FILE), data);
}

/** @param {string} file @param {string} id */
export const readVersionSnapshot = async (file, id) => fs.readFile(snapshotPath(file, id));

/** @param {string} file @param {string} id @param {Uint8Array} bytes */
export const writeVersionSnapshot = async (file, id, bytes) => {
  await writeAtomic(snapshotPath(file, id), Buffer.from(bytes));
};

/** @param {string} file @param {string} id */
export const deleteVersionSnapshot = async (file, id) => {
  await fs.unlink(snapshotPath(file, id)).catch((e) => orMissing(e, undefined));
};

/** Moves a sidecar out of the way under a new name, so nothing in it is ever overwritten. */
/** @param {string} file */
export async function setAsideHistory(file) {
  assertDocPath(file);
  const dir = historyDir(file);
  if (existsSync(dir)) await renameWithRetry(dir, `${dir}.old-${randomUUID().slice(0, 8)}`);
}

/** Takes a sidecar from `from` to `to`. A different drive means copying it, then deleting the original. */
/** @param {string} from @param {string} to @param {(from: string, to: string) => Promise<void>} [rename] */
async function moveHistoryDir(from, to, rename) {
  const source = historyDir(from);
  const target = historyDir(to);
  if (!existsSync(source)) return;
  // When only the capitals differ, on Windows the target "already exists" and is this same folder.
  if (source.toLowerCase() !== target.toLowerCase()) await setAsideHistory(to);
  try {
    await renameWithRetry(source, target, rename);
  } catch (e) {
    if (errCode(e) !== 'EXDEV') throw e;
    await fs.cp(source, target, { recursive: true });
    await fs.rm(source, { recursive: true });
  }
}

/**
 * A document's move has already succeeded when this runs, and a problem with its
 * history must not undo or fail that. The sidecar then stays where it was, which
 * the app notices and tells the writer about.
 */
/** @param {string} from @param {string} to @param {(from: string, to: string) => Promise<void>} [rename] */
export async function carryHistory(from, to, rename) {
  await moveHistoryDir(from, to, rename).catch(() => {});
}

/** Save As: the new file gets its own copy of the history, and the old file keeps its own. */
/** @param {string} from @param {string} to */
export async function copyHistoryDir(from, to) {
  assertDocPath(from);
  assertDocPath(to);
  const source = historyDir(from);
  if (from.toLowerCase() === to.toLowerCase() || !existsSync(source)) return;
  await setAsideHistory(to);
  await fs.cp(source, historyDir(to), { recursive: true });
}

// ---------- project versions: a folder inside the project ----------

/** Can't clash with a document's history, as those are named after files ending in .an or .nwd. */
export const PROJECT_HISTORY_DIR = 'project.history';

/** @param {string} dir */
function projectHistoryDir(dir) {
  assertProjectDir(dir);
  return path.join(dir, PROJECT_HISTORY_DIR);
}

/** @param {string} dir @param {string} id */
function keptCopyPath(dir, id) {
  const folder = projectHistoryDir(dir);
  assertVersionId(id);
  return path.join(folder, `${id}.json.gz`);
}

/** @param {string} dir */
export async function readProjectHistoryIndex(dir) {
  return fs.readFile(path.join(projectHistoryDir(dir), INDEX_FILE), 'utf8').catch((e) => orMissing(e, null));
}

/** @param {string} dir @param {string} data */
export async function writeProjectHistoryIndex(dir, data) {
  await writeAtomic(path.join(projectHistoryDir(dir), INDEX_FILE), data);
}

/** A deleted document's version, kept for the project versions that use it. Null if there's no copy. */
/** @param {string} dir @param {string} id */
export const readKeptCopy = async (dir, id) => fs.readFile(keptCopyPath(dir, id)).catch((e) => orMissing(e, null));

/** @param {string} dir @param {string} id @param {Uint8Array} bytes */
export const writeKeptCopy = async (dir, id, bytes) => {
  await writeAtomic(keptCopyPath(dir, id), Buffer.from(bytes));
};

/** @param {string} dir @param {string} id */
export const deleteKeptCopy = async (dir, id) => {
  await fs.unlink(keptCopyPath(dir, id)).catch((e) => orMissing(e, undefined));
};

/** Moves damaged records out of the way under a new name, so nothing in them is ever overwritten. */
/** @param {string} dir */
export async function setAsideProjectHistory(dir) {
  const folder = projectHistoryDir(dir);
  if (existsSync(folder)) await renameWithRetry(folder, `${folder}.old-${randomUUID().slice(0, 8)}`);
}

// ---------- projects: a folder holding project.json and the project's document files ----------

/** Creates a new project folder inside `parentDir`, without reusing an existing folder. */
/** @param {string} parentDir @param {string} name @param {string} data */
export function createProjectDir(parentDir, name, data) {
  return claimingName(async () => {
    const dir = uniqueDir(parentDir, cleanName(name));
    await writeAtomic(path.join(dir, PROJECT_FILE), data);
    return dir;
  });
}

/** Reads a project folder: its project.json and the document files in it. Null if it isn't one. */
/** @param {string} dir */
export async function readProjectDir(dir) {
  if (typeof dir !== 'string' || !isProjectDir(dir)) return null;
  const entries = await fs.readdir(dir);
  return {
    data: await fs.readFile(path.join(dir, PROJECT_FILE), 'utf8'),
    docs: entries.filter(hasDocExt).map((f) => path.join(dir, f)),
  };
}

/** @param {string} dir @param {string} data */
export async function writeProjectFile(dir, data) {
  assertProjectDir(dir);
  await writeAtomic(path.join(dir, PROJECT_FILE), data);
}

/** Renames a project's folder to match its name; returns the (possibly unchanged) path. */
/** @param {string} dir @param {string} name */
export async function renameProjectDir(dir, name) {
  assertProjectDir(dir);
  return claimingName(async () => {
    const target = uniqueDir(path.dirname(dir), cleanName(name), dir);
    if (target !== dir) await renameWithRetry(dir, target);
    return target;
  });
}

/** Stops a folder being a project: removes project.json, and the folder too if that leaves it empty. */
/** @param {string} dir */
export async function dissolveProjectDir(dir) {
  assertProjectDir(dir);
  await fs.unlink(path.join(dir, PROJECT_FILE));
  await fs.rmdir(dir).catch(() => {}); // not empty: other files stay where they are
}

/** Creates "<parent>\<name>" (never reusing a folder) and writes the files into it. */
/** @param {string} parentDir @param {string} name @param {{ name: string, bytes: Uint8Array }[]} files */
export async function writeExportFolder(parentDir, name, files) {
  const dir = await claimingName(async () => {
    const free = uniqueDir(parentDir, cleanName(name));
    await fs.mkdir(free, { recursive: true });
    return free;
  });
  for (const f of files) await writeAtomic(path.join(dir, path.basename(f.name)), Buffer.from(f.bytes));
  return dir;
}
