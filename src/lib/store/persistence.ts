/**
 * Reading and writing the app's records in localStorage. In the desktop app this holds
 * the lists, settings and word counts, while each document's text is in its own file
 * (see fileQueue.ts). Stored data that can't be read is set aside, never overwritten.
 */
import { clampMinutes } from '../sprint';
import { EMPTY_DOC } from '../emptyDoc';
import { cleanCustomFormat, type CustomFormat } from '../customFormat';
import type { DayKey } from '../dates';
import { desktop, SPELL_LANGUAGE_NAMES } from '../desktop';
import {
  clampSplit, DEFAULT_SETTINGS, setState, type AppState, type DocLog, type Project, type Settings, type WritingDoc,
} from './state';
import { reportProblem, resolveProblem } from './problems';

// These names are stored on writers' machines, so they stay as they are.
const PREFIX = 'authorsnote:';
/** What every key started with before the app was renamed. See moveLegacyKeys. */
const LEGACY_PREFIX = 'nanowriter:';
export const DOC_PREFIX = `${PREFIX}doc:`;
export const PROJECT_PREFIX = `${PREFIX}project:`;
export const DOC_LOG_KEY = `${PREFIX}doclog`;
export const DAILY_KEY = `${PREFIX}daily`;
export const SETTINGS_KEY = `${PREFIX}settings`;
/** Where stored data that can't be read is moved to, rather than being overwritten. */
const CORRUPT_PREFIX = `${PREFIX}corrupt:`;

/** Saved settings, with anything missing filled in and custom formats checked. */
export function loadSettings(): Settings {
  const saved = { ...DEFAULT_SETTINGS, ...readStored<Partial<Settings>>(SETTINGS_KEY, isPlainObject, 'your settings') };
  const formats = Array.isArray(saved.customFormats) ? saved.customFormats : [];
  return {
    ...saved,
    customFormats: formats.map(cleanCustomFormat).filter((f): f is CustomFormat => !!f),
    splitRatio: clampSplit(saved.splitRatio),
    splitSide: saved.splitSide === 'left' ? 'left' : 'right',
    typewriterMode: saved.typewriterMode === true,
    sprintMinutes: clampMinutes(saved.sprintMinutes),
    spellLanguage: saved.spellLanguage && saved.spellLanguage in SPELL_LANGUAGE_NAMES ? saved.spellLanguage : null,
  };
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isDayCounts = (value: unknown) => isPlainObject(value) && Object.values(value).every(Number.isFinite);
const isDocLog = (value: unknown) => isPlainObject(value) && Object.values(value).every((entry) => isPlainObject(entry) && isDayCounts(entry.days));
const hasId = (value: unknown): value is Record<string, unknown> => isPlainObject(value) && typeof value.id === 'string' && !!value.id;
/** A list entry has no content when that's in a file (desktop) or in IndexedDB (browser). Anything else without a document in it has lost its text. */
const isStoredDoc = (value: unknown) =>
  hasId(value) && (typeof value.filePath === 'string' || value.contentStore === 'idb' || (isPlainObject(value.content) && value.content.type === 'doc'));

/** What's been set aside since the writer last closed the notice. */
const setAsideData = new Set<string>();
/** Unreadable data there was no room to copy. It stays where it is, so nothing may write over it. */
const protectedKeys = new Set<string>();
/** Whether the first load is done, after which something set aside is shown straight away. */
let reporting = false;

/** Called once the first load has been put into state. */
export function startReporting() {
  reporting = true;
}

/** The writer closed the notice about data that was set aside. */
export function forgetSetAside() {
  setAsideData.clear();
}

/**
 * Moves stored data that can't be read out of the way, so that the next save doesn't
 * replace it with an empty record and the writer can be told. It may still be repairable.
 */
function setAside(key: string, raw: string, description: string) {
  setAsideData.add(description);
  try {
    localStorage.setItem(`${CORRUPT_PREFIX}${Date.now()}:${key}`, raw);
    localStorage.removeItem(key);
    protectedKeys.delete(key);
  } catch {
    protectedKeys.add(key);
  }
  if (reporting) setState({ recoveredData: [...setAsideData] });
}

/** Reads a stored value, or gives null if there's none or it isn't what it should be. */
function readStored<T>(key: string, isValid: (value: unknown) => boolean, description: string): T | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return null; // Storage unavailable (private mode etc.), which is no sign of damage.
  }
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (isValid(value)) return value as T;
  } catch { /* set aside below */ }
  setAside(key, raw, description);
  return null;
}

export const readDaily = () => readStored<Record<DayKey, number>>(DAILY_KEY, isDayCounts, 'your daily word counts');
export const readDocLog = () => readStored<Record<string, DocLog>>(DOC_LOG_KEY, isDocLog, 'your word counts per document');

export function readDocEntry(key: string): WritingDoc | null {
  const doc = readStored<WritingDoc>(key, isStoredDoc, 'a document');
  if (!doc) return null;
  // These list entries carry no content; initDesktop() reads it from the file, and initBrowser() from IndexedDB.
  return doc.filePath || doc.contentStore === 'idb' ? { ...doc, content: EMPTY_DOC, status: 'loading' } : { ...doc, status: 'ready' };
}

export function readProjectEntry(key: string): Project | null {
  const project = readStored<Project>(key, hasId, 'a project');
  return project && { ...project, status: project.dirPath ? 'loading' : 'ready' };
}

/**
 * Moves what an older copy of the app stored, under the name it had then, to the new name. Each is
 * copied and read back before its old key is removed, so nothing is ever only half moved. One that
 * can't be (the storage is full, or the new key is already there) stays where it is, and the writer
 * is told, since the app only reads the new names.
 */
export function moveLegacyKeys() {
  let keys: string[];
  try {
    keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k): k is string => !!k?.startsWith(LEGACY_PREFIX));
  } catch {
    return; // Storage unavailable (private mode etc.).
  }
  for (const key of keys) {
    const next = PREFIX + key.slice(LEGACY_PREFIX.length);
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) continue;
      if (localStorage.getItem(next) === null) localStorage.setItem(next, raw);
      if (localStorage.getItem(next) !== raw) throw new Error('already there');
      localStorage.removeItem(key);
    } catch {
      setAsideData.add('something saved before AuthorsNote was renamed. It is still in your browser under its old name, but the app can\'t see it');
    }
  }
}

/** Everything in storage, as the app's state. */
export function load(): AppState {
  moveLegacyKeys();
  const docs: Record<string, WritingDoc> = {};
  const projects: Record<string, Project> = {};
  try {
    // Listed first, as setting something aside changes the keys.
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) {
      if (key?.startsWith(PROJECT_PREFIX)) {
        const project = readProjectEntry(key);
        if (project) projects[project.id] = project;
      } else if (key?.startsWith(DOC_PREFIX)) {
        const doc = readDocEntry(key);
        if (doc) docs[doc.id] = doc;
      }
    }
  } catch {
    // Storage unavailable (private mode etc.): start empty.
  }
  return {
    docs,
    projects,
    docLog: readDocLog() ?? {},
    daily: readDaily() ?? {},
    settings: loadSettings(),
    problems: [],
    storageAtRisk: false,
    recoveredData: [...setAsideData],
    fileNotices: [],
  };
}

/** What goes in a document's localStorage entry: everything but the text, where that's in a file or in IndexedDB. */
function listEntry(doc: WritingDoc) {
  const { status: _status, unreadable: _unreadable, revision: _revision, ...stored } = doc;
  return doc.filePath || doc.contentStore === 'idb' ? { ...stored, content: undefined } : stored;
}

/** Stores a document's localStorage entry. Gives whether it was stored. If not, the writer has been told. */
export const writeListEntry = (doc: WritingDoc) => write(DOC_PREFIX + doc.id, listEntry(doc));

/** Gives whether it was stored. If not, the writer has been told. */
export function write(key: string, value: unknown): boolean {
  if (protectedKeys.has(key)) return false;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    resolveProblem('browser-storage');
    return true;
  } catch (e) {
    reportProblem(
      'browser-storage',
      undefined,
      e instanceof DOMException && e.name === 'QuotaExceededError'
        ? 'Browser storage is full. Export your work to a file to keep it safe.'
        : 'Could not save to browser storage.',
    );
    return false;
  }
}

// ---------- asking the browser to keep this site's data ----------

let askedToPersist = false;

/**
 * Asks the browser not to clear this site's data under storage pressure. That's
 * up to the browser, and Firefox asks the writer. It covers the documents too,
 * since a browser clears a site's data all together.
 */
export function requestPersistentStorage() {
  if (desktop || askedToPersist) return;
  askedToPersist = true;
  void askToKeepData().then((kept) => {
    if (!kept) setState({ storageAtRisk: true });
  });
}

/** Whether the browser agreed. One too old to be asked counts as agreeing, since nothing can be done about it. */
export async function askToKeepData(): Promise<boolean> {
  if (!navigator.storage?.persist) return true;
  return navigator.storage.persist().catch(() => false);
}
