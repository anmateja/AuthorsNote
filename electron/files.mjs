// File operations for documents and projects. Everything here is plain Node with
// no Electron imports, so it can be unit-tested against real temporary folders.
// main.mjs exposes these to the app through IPC.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export const DOC_EXT = 'nwd';
export const PROJECT_FILE = 'project.json';

/** Same rule as the app's word counter (src/lib/wordcount.ts), for menu labels. */
export const countWords = (text) => text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;

/**
 * On Windows, antivirus or the search indexer can hold a just-written file open
 * for a moment, and renaming it then fails. Those locks clear quickly, so retry
 * briefly before giving up.
 */
export async function renameWithRetry(from, to, rename = fs.rename) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (e) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      await new Promise((r) => setTimeout(r, 50 * 2 ** attempt)); // 50 ms up to 1.6 s
    }
  }
}

/** Writes go through a per-file queue and a temp file + rename, so a crash mid-save never leaves half a document. */
const queues = new Map();
export function writeAtomic(file, data) {
  const prev = queues.get(file) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
    await fs.writeFile(tmp, data);
    await renameWithRetry(tmp, file);
  });
  queues.set(file, next);
  next.finally(() => { if (queues.get(file) === next) queues.delete(file); }).catch(() => {});
  return next;
}

const pendingWrite = (file) => queues.get(file) ?? Promise.resolve();

export function assertDocPath(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || path.extname(p).toLowerCase() !== `.${DOC_EXT}`) {
    throw new Error(`Not an AuthorsNote document path: ${p}`);
  }
}

/** Characters Windows doesn't allow in file names. */
export const cleanName = (name) =>
  (String(name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/[. ]+$/, '').trim() || 'Untitled document').slice(0, 120);

/**
 * Choosing a free name and then creating it must happen as one step. A file
 * doesn't exist until its write finishes, so without this, two documents created
 * together would both see "Untitled document.nwd" as free and share one file,
 * each overwriting the other. Everything that claims a name runs through here,
 * one at a time.
 */
let nameQueue = Promise.resolve();
function claimingName(task) {
  const run = nameQueue.then(task);
  nameQueue = run.catch(() => {});
  return run;
}

/** `except` is the item being renamed: its own name counts as free, in any capitalisation. */
const isFree = (candidate, except) => candidate.toLowerCase() === except?.toLowerCase() || !existsSync(candidate);

/** "Chapter 1.nwd", or "Chapter 1 (2).nwd" if that already exists. */
function uniquePath(dir, base, ext, except) {
  for (let i = 1; ; i++) {
    const candidate = path.join(dir, `${base}${i === 1 ? '' : ` (${i})`}.${ext}`);
    if (isFree(candidate, except)) return candidate;
  }
}

/** "My Novel", or "My Novel (2)" if that folder already exists. */
function uniqueDir(parent, base, except) {
  for (let i = 1; ; i++) {
    const candidate = path.join(parent, `${base}${i === 1 ? '' : ` (${i})`}`);
    if (isFree(candidate, except)) return candidate;
  }
}

export const isProjectDir = (dir) => path.isAbsolute(dir) && existsSync(path.join(dir, PROJECT_FILE));

/** Project operations only ever touch folders that really are projects. */
export function assertProjectDir(dir) {
  if (typeof dir !== 'string' || !isProjectDir(dir)) throw new Error(`Not an AuthorsNote project folder: ${dir}`);
}

// ---------- documents ----------

/** Creates a new document file in `dir`, named after the title, without overwriting anything. */
export function createDocFile(dir, title, data) {
  return claimingName(async () => {
    const file = uniquePath(dir, cleanName(title), DOC_EXT);
    await writeAtomic(file, data);
    return file;
  });
}

/** Renames a document file to match its title; returns the (possibly unchanged) path. */
export function renameDocFile(file, title) {
  assertDocPath(file);
  return claimingName(async () => {
    const target = uniquePath(path.dirname(file), cleanName(title), DOC_EXT, file);
    if (target === file) return file;
    await pendingWrite(file);
    await renameWithRetry(file, target);
    await carryHistory(file, target);
    return target;
  });
}

/** Moves a document's file into another folder, never overwriting; returns its new path. */
export function moveDocFile(file, destDir) {
  assertDocPath(file);
  return claimingName(async () => {
    if (path.resolve(path.dirname(file)).toLowerCase() === path.resolve(destDir).toLowerCase()) return file;
    await fs.mkdir(destDir, { recursive: true });
    const target = uniquePath(destDir, path.basename(file, path.extname(file)), DOC_EXT);
    await pendingWrite(file);
    try {
      await renameWithRetry(file, target);
    } catch (e) {
      if (e.code !== 'EXDEV') throw e; // different drive: rename can't work, so copy then delete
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

/** "Chapter 1.nwd" keeps its versions in "Chapter 1.nwd.history". */
export const historyDir = (file) => `${file}.history`;

function assertVersionId(id) {
  if (typeof id !== 'string' || !VERSION_ID.test(id)) throw new Error(`Not a version ID: ${id}`);
}

function snapshotPath(file, id) {
  assertDocPath(file);
  assertVersionId(id);
  return path.join(historyDir(file), `${id}.json.gz`);
}

const orMissing = (e, value) => {
  if (e.code === 'ENOENT') return value;
  throw e;
};

export async function readHistoryIndex(file) {
  assertDocPath(file);
  return fs.readFile(path.join(historyDir(file), INDEX_FILE), 'utf8').catch((e) => orMissing(e, null));
}

export async function writeHistoryIndex(file, data) {
  assertDocPath(file);
  await writeAtomic(path.join(historyDir(file), INDEX_FILE), data);
}

export const readVersionSnapshot = async (file, id) => fs.readFile(snapshotPath(file, id));

export const writeVersionSnapshot = async (file, id, bytes) => {
  await writeAtomic(snapshotPath(file, id), Buffer.from(bytes));
};

export const deleteVersionSnapshot = async (file, id) => {
  await fs.unlink(snapshotPath(file, id)).catch((e) => orMissing(e));
};

/** Moves a sidecar out of the way under a new name, so nothing in it is ever overwritten. */
export async function setAsideHistory(file) {
  assertDocPath(file);
  const dir = historyDir(file);
  if (existsSync(dir)) await renameWithRetry(dir, `${dir}.old-${randomUUID().slice(0, 8)}`);
}

/** Takes a sidecar from `from` to `to`. A different drive means copying it, then deleting the original. */
async function moveHistoryDir(from, to, rename) {
  const source = historyDir(from);
  const target = historyDir(to);
  if (!existsSync(source)) return;
  // When only the capitals differ, on Windows the target "already exists" and is this same folder.
  if (source.toLowerCase() !== target.toLowerCase()) await setAsideHistory(to);
  try {
    await renameWithRetry(source, target, rename);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    await fs.cp(source, target, { recursive: true });
    await fs.rm(source, { recursive: true });
  }
}

/**
 * A document's move has already succeeded when this runs, and a problem with its
 * history must not undo or fail that. The sidecar then stays where it was, which
 * the app notices and tells the writer about.
 */
export async function carryHistory(from, to, rename) {
  await moveHistoryDir(from, to, rename).catch(() => {});
}

/** Save As: the new file gets its own copy of the history, and the old file keeps its own. */
export async function copyHistoryDir(from, to) {
  assertDocPath(from);
  assertDocPath(to);
  const source = historyDir(from);
  if (from.toLowerCase() === to.toLowerCase() || !existsSync(source)) return;
  await setAsideHistory(to);
  await fs.cp(source, historyDir(to), { recursive: true });
}

// ---------- project versions: a folder inside the project ----------

/** Can't clash with a document's history, as those are named after files ending in .nwd. */
export const PROJECT_HISTORY_DIR = 'project.history';

function projectHistoryDir(dir) {
  assertProjectDir(dir);
  return path.join(dir, PROJECT_HISTORY_DIR);
}

function keptCopyPath(dir, id) {
  const folder = projectHistoryDir(dir);
  assertVersionId(id);
  return path.join(folder, `${id}.json.gz`);
}

export async function readProjectHistoryIndex(dir) {
  return fs.readFile(path.join(projectHistoryDir(dir), INDEX_FILE), 'utf8').catch((e) => orMissing(e, null));
}

export async function writeProjectHistoryIndex(dir, data) {
  await writeAtomic(path.join(projectHistoryDir(dir), INDEX_FILE), data);
}

/** A deleted document's version, kept for the project versions that use it. Null if there's no copy. */
export const readKeptCopy = async (dir, id) => fs.readFile(keptCopyPath(dir, id)).catch((e) => orMissing(e, null));

export const writeKeptCopy = async (dir, id, bytes) => {
  await writeAtomic(keptCopyPath(dir, id), Buffer.from(bytes));
};

export const deleteKeptCopy = async (dir, id) => {
  await fs.unlink(keptCopyPath(dir, id)).catch((e) => orMissing(e));
};

/** Moves damaged records out of the way under a new name, so nothing in them is ever overwritten. */
export async function setAsideProjectHistory(dir) {
  const folder = projectHistoryDir(dir);
  if (existsSync(folder)) await renameWithRetry(folder, `${folder}.old-${randomUUID().slice(0, 8)}`);
}

// ---------- projects: a folder holding project.json and the project's .nwd files ----------

/** Creates a new project folder inside `parentDir`, without reusing an existing folder. */
export function createProjectDir(parentDir, name, data) {
  return claimingName(async () => {
    const dir = uniqueDir(parentDir, cleanName(name));
    await writeAtomic(path.join(dir, PROJECT_FILE), data);
    return dir;
  });
}

/** Reads a project folder: its project.json and the .nwd files in it. Null if it isn't one. */
export async function readProjectDir(dir) {
  if (typeof dir !== 'string' || !isProjectDir(dir)) return null;
  const entries = await fs.readdir(dir);
  return {
    data: await fs.readFile(path.join(dir, PROJECT_FILE), 'utf8'),
    docs: entries.filter((f) => f.toLowerCase().endsWith(`.${DOC_EXT}`)).map((f) => path.join(dir, f)),
  };
}

export async function writeProjectFile(dir, data) {
  assertProjectDir(dir);
  await writeAtomic(path.join(dir, PROJECT_FILE), data);
}

/** Renames a project's folder to match its name; returns the (possibly unchanged) path. */
export async function renameProjectDir(dir, name) {
  assertProjectDir(dir);
  return claimingName(async () => {
    const target = uniqueDir(path.dirname(dir), cleanName(name), dir);
    if (target !== dir) await renameWithRetry(dir, target);
    return target;
  });
}

/** Stops a folder being a project: removes project.json, and the folder too if that leaves it empty. */
export async function dissolveProjectDir(dir) {
  assertProjectDir(dir);
  await fs.unlink(path.join(dir, PROJECT_FILE));
  await fs.rmdir(dir).catch(() => {}); // not empty: other files stay where they are
}

/** Creates "<parent>\<name>" (never reusing a folder) and writes the files into it. */
export async function writeExportFolder(parentDir, name, files) {
  const dir = await claimingName(async () => {
    const free = uniqueDir(parentDir, cleanName(name));
    await fs.mkdir(free, { recursive: true });
    return free;
  });
  for (const f of files) await writeAtomic(path.join(dir, path.basename(f.name)), Buffer.from(f.bytes));
  return dir;
}
