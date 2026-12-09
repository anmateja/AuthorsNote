import { useSyncExternalStore } from 'react';
import { useStore } from './createStore';
import { clampMinutes, DEFAULT_SPRINT_MINUTES } from './sprint';
import type { JSONContent } from '@tiptap/core';
import { getSchema } from '@tiptap/core';
import { baseExtensions, EMPTY_DOC } from './extensions';
import { cleanCustomFormat, type CustomFormat } from './docFormats';
import { todayKey, toMonthKey, type DayKey, type MonthKey } from './dates';
import { decodeSources, decodeWork, emptyWork, encodeSources, encodeWork, type ComposeSession, type ComposeSource, type ComposeSources, type ComposeWork } from './compose';
import { desktop, dirName, parseDoc, parseProject, serializeDoc, serializeProject } from './desktop';
import {
  decodeSnapshot, describeChange, encodeSnapshot, hashContent, holdsContent, VERSION_SCHEMA, type Snapshot, type VersionKind, type VersionMeta,
} from './versions';
import {
  nameBeforeRestoring, planRestore, projectVersionLabel, type PlanDoc, type ProjectVersion, type ProjectVersionEntry, type RestoreItem,
} from './projectVersions';
import {
  createDesktopStore, createIndexedDbStore, putMakingRoom, thinRecoveryPoints, type HistoryRef, type ProjectRef, type VersionStore,
} from './versionStore';

/**
 * Where a document's content is:
 * - web app: in localStorage with everything else (status is always 'ready').
 * - desktop app: in its own .nwd file at `filePath`. localStorage keeps only the
 *   list entry, and the content is read from the file at startup ('loading'),
 *   or marked 'missing' if the file has gone.
 */
export type DocStatus = 'ready' | 'loading' | 'missing';

/** Whether a document's latest text has reached its storage. See getSaveState. */
export type SaveState = 'saved' | 'saving' | 'failed';

export interface WritingDoc {
  id: string;
  title: string;
  content: JSONContent;
  wordCount: number;
  createdAt: number;
  updatedAt: number;
  /** Desktop only: the .nwd file holding this document. */
  filePath?: string;
  /** Desktop only: the file name was chosen by the app, so it follows the title when renamed. */
  autoNamed?: boolean;
  status?: DocStatus;
  /**
   * Desktop: the file is there but can't be read, and why. Its status is 'missing' too, as
   * everything that keeps away from a missing file should keep away from this one.
   */
  unreadable?: string;
  /** The project this document belongs to, if any. */
  projectId?: string | null;
  /** The line that marks a scene break in this document, for composing. See matchesSceneMarker. */
  sceneMarker?: string;
  /**
   * Identifies its version history, and is added when the first version is saved.
   * On the desktop it's also in the .nwd file and its history folder, so a folder
   * left by some other document of the same name is never mistaken for this one's.
   */
  historyId?: string;
}

/**
 * A group of documents with its own name, description and goals.
 * On the desktop it's a folder (`dirPath`) holding project.json and the
 * project's .nwd files. In the browser it's a record in localStorage.
 */
export interface Project {
  id: string;
  name: string;
  description: string;
  /** Word goal per month, like Settings.goals. Missing months default to DEFAULT_GOAL. */
  goals: Record<MonthKey, number>;
  createdAt: number;
  dirPath?: string;
  status?: DocStatus;
}

/**
 * Words credited to one document per day. Project metrics add these up by
 * `projectId`, so moving a document moves its history, and a deleted document's
 * words still count towards its project, just as they stay in the daily totals.
 */
export interface DocLog {
  projectId: string | null;
  days: Record<DayKey, number>;
}

export interface Settings {
  /** Word goal per month, keyed "YYYY-MM". Missing months default to DEFAULT_GOAL. */
  goals: Record<MonthKey, number>;
  /** Start date for the "total since" figure; null means the 1st of the current month. */
  countSince: DayKey | null;
  lastEditedId: string | null;
  weekStartsOn: 0 | 1;
  /** Desktop only: folder new documents are saved in; null means Documents\AuthorsNote. */
  defaultSaveDir: string | null;
  /** Desktop only: the folder the last open/save/export dialog ended up in. */
  lastDir: string | null;
  /** Light or dark colours; null until chosen, meaning "follow the system setting". */
  theme: Theme | null;
  /** Formats the writer has made, in the order they were made. */
  customFormats: CustomFormat[];
  /** The writer ticked "Don't show this again" on the tip about typing in text messages. */
  chatTipHidden: boolean;
  /** The writer ticked "Don't show this again" on the warning that the browser may clear their work. */
  storageWarningHidden: boolean;
  /** Side by side: the left document's share of the width, from SPLIT_MIN to SPLIT_MAX. */
  splitRatio: number;
  /** Side by side: which side a newly opened document lands on. */
  splitSide: SplitSide;
  /** Focus mode: keep the line being written in the middle of the screen. */
  typewriterMode: boolean;
  /** Word sprints: the length last used, in minutes. */
  sprintMinutes: number;
}

export type SplitSide = 'left' | 'right';

export const SPLIT_MIN = 0.2;
export const SPLIT_MAX = 0.8;
export const clampSplit = (ratio: unknown) =>
  typeof ratio === 'number' && Number.isFinite(ratio) ? Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, ratio)) : 0.5;

export type Theme = 'light' | 'dark';

export interface AppState {
  docs: Record<string, WritingDoc>;
  projects: Record<string, Project>;
  docLog: Record<string, DocLog>;
  /** Net words credited per day: deletions subtract, but never below zero. */
  daily: Record<DayKey, number>;
  settings: Settings;
  storageError: string | null;
  /** The browser hasn't agreed to keep this site's data, and the writer hasn't closed the warning. */
  storageAtRisk: boolean;
  /** What couldn't be read from storage and was set aside, in words, for the writer. */
  recoveredData: string[];
}

export const DEFAULT_GOAL = 50000;

const PREFIX = 'nanowriter:';
const DOC_PREFIX = `${PREFIX}doc:`;
const PROJECT_PREFIX = `${PREFIX}project:`;
const DOC_LOG_KEY = `${PREFIX}doclog`;
const DAILY_KEY = `${PREFIX}daily`;
const SETTINGS_KEY = `${PREFIX}settings`;
/** Where stored data that can't be read is moved to, rather than being overwritten. */
const CORRUPT_PREFIX = `${PREFIX}corrupt:`;

const DEFAULT_SETTINGS: Settings = {
  goals: {}, countSince: null, lastEditedId: null, weekStartsOn: 0, defaultSaveDir: null, lastDir: null, theme: null,
  customFormats: [],
  chatTipHidden: false,
  storageWarningHidden: false,
  splitRatio: 0.5,
  splitSide: 'right',
  typewriterMode: false,
  sprintMinutes: DEFAULT_SPRINT_MINUTES,
};

/** Saved settings, with anything missing filled in and custom formats checked. */
function loadSettings(): Settings {
  const saved = { ...DEFAULT_SETTINGS, ...readStored<Partial<Settings>>(SETTINGS_KEY, isPlainObject, 'your settings') };
  const formats = Array.isArray(saved.customFormats) ? saved.customFormats : [];
  return {
    ...saved,
    customFormats: formats.map(cleanCustomFormat).filter((f): f is CustomFormat => !!f),
    splitRatio: clampSplit(saved.splitRatio),
    splitSide: saved.splitSide === 'left' ? 'left' : 'right',
    typewriterMode: saved.typewriterMode === true,
    sprintMinutes: clampMinutes(saved.sprintMinutes),
  };
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isDayCounts = (value: unknown) => isPlainObject(value) && Object.values(value).every(Number.isFinite);
const isDocLog = (value: unknown) => isPlainObject(value) && Object.values(value).every((entry) => isPlainObject(entry) && isDayCounts(entry.days));
const hasId = (value: unknown): value is Record<string, unknown> => isPlainObject(value) && typeof value.id === 'string' && !!value.id;
/** A desktop list entry has no content, as that's in its file. Anything else without a document in it has lost its text. */
const isStoredDoc = (value: unknown) =>
  hasId(value) && (typeof value.filePath === 'string' || (isPlainObject(value.content) && value.content.type === 'doc'));

/** What's been set aside since the writer last closed the notice. */
const setAsideData = new Set<string>();
/** Unreadable data there was no room to copy. It stays where it is, so nothing may write over it. */
const protectedKeys = new Set<string>();
let started = false;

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
  if (started) setState({ recoveredData: [...setAsideData] });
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

const readDaily = () => readStored<Record<DayKey, number>>(DAILY_KEY, isDayCounts, 'your daily word counts');
const readDocLog = () => readStored<Record<string, DocLog>>(DOC_LOG_KEY, isDocLog, 'your word counts per document');

function readDocEntry(key: string): WritingDoc | null {
  const doc = readStored<WritingDoc>(key, isStoredDoc, 'a document');
  if (!doc) return null;
  // Desktop list entries carry no content; it's read from the file by initDesktop().
  return doc.filePath ? { ...doc, content: EMPTY_DOC, status: 'loading' } : { ...doc, status: 'ready' };
}

function readProjectEntry(key: string): Project | null {
  const project = readStored<Project>(key, hasId, 'a project');
  return project && { ...project, status: project.dirPath ? 'loading' : 'ready' };
}

function load(): AppState {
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
    storageError: null,
    storageAtRisk: false,
    recoveredData: [...setAsideData],
  };
}

let state: AppState = load();
started = true;
const listeners = new Set<() => void>();

function setState(next: Partial<AppState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Gives whether it was stored. If not, the writer has been told. */
function write(key: string, value: unknown): boolean {
  if (protectedKeys.has(key)) return false;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    if (state.storageError?.includes('browser storage')) setState({ storageError: null });
    return true;
  } catch (e) {
    setState({
      storageError:
        e instanceof DOMException && e.name === 'QuotaExceededError'
          ? 'Browser storage is full. Export your work to a file to keep it safe.'
          : 'Could not save to browser storage.',
    });
    return false;
  }
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** Reads part of the app's state, and redraws the component only when that part changes. See useStore. */
export const useAppStore = <S,>(select: (state: AppState) => S): S => useStore({ get: () => state, subscribe }, select);

export const getState = () => state;

export const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function addToToday(delta: number): Record<DayKey, number> {
  if (!delta) return state.daily;
  const key = todayKey();
  // From storage, not memory: another tab may have added to it a moment ago.
  const latest = readDaily() ?? state.daily;
  const next = { ...latest, [key]: (latest[key] ?? 0) + delta };
  write(DAILY_KEY, next);
  return next;
}

// ---------- document files (desktop) ----------

/**
 * File operations run one at a time, in order, across all documents and projects,
 * so nothing can race a rename: moving or renaming a project changes many files'
 * paths at once. Each save writes the document as it is when the save runs, and
 * at most one save per document waits in the queue.
 */
let fileQueue: Promise<unknown> = Promise.resolve();
const saveQueued = new Set<string>();

/** Documents whose latest text hasn't reached their storage. The rest are 'saved'. */
const saveStates = new Map<string, Exclude<SaveState, 'saved'>>();
const saveListeners = new Set<() => void>();

function setSaveState(id: string, next: SaveState) {
  if ((saveStates.get(id) ?? 'saved') === next) return;
  if (next === 'saved') saveStates.delete(id);
  else saveStates.set(id, next);
  saveListeners.forEach((l) => l());
}

/** Whether a document's latest text, as the store was given it, has reached its file or browser storage. */
export const getSaveState = (id: string): SaveState => saveStates.get(id) ?? 'saved';

export function useSaveState(id: string): SaveState {
  return useSyncExternalStore(
    (l) => {
      saveListeners.add(l);
      return () => {
        saveListeners.delete(l);
      };
    },
    () => getSaveState(id),
  );
}

function enqueueFileTask<T>(task: () => Promise<T>): Promise<T> {
  const run = fileQueue.then(task);
  fileQueue = run.catch(() => {});
  return run;
}

function scheduleFileSave(id: string) {
  if (!desktop) return;
  setSaveState(id, 'saving');
  if (saveQueued.has(id)) return;
  saveQueued.add(id);
  // Another save queued while this one ran has the final say, as it has newer text.
  const finish = (result: SaveState) => { if (!saveQueued.has(id)) setSaveState(id, result); };
  enqueueFileTask(async () => {
    saveQueued.delete(id);
    const doc = state.docs[id];
    if (doc?.filePath && doc.status === 'ready') {
      await desktop!.writeDoc(doc.filePath, serializeDoc(doc));
      if (state.storageError) setState({ storageError: null });
    }
    finish('saved');
  }).catch((e) => {
    finish('failed');
    setState({ storageError: `Couldn't save "${state.docs[id]?.title}": ${errorText(e)}` });
  });
}

/** Editors with unsaved changes register a function that saves them now. */
const flushers = new Set<() => void>();

export function registerFlusher(flush: () => void) {
  flushers.add(flush);
  return () => {
    flushers.delete(flush);
  };
}

/**
 * Saves anything still pending and waits until every document file is written.
 * Used before the desktop window closes or restarts to install an update.
 * A save that failed earlier gets another try. Whatever still isn't saved at the
 * end is named in what this gives back, so that nothing closes on it unawares.
 */
export async function saveEverything(): Promise<string[]> {
  flushers.forEach((flush) => flush());
  for (const [id, saving] of saveStates) if (saving === 'failed') scheduleFileSave(id);
  // More can be queued while we wait (e.g. a save after a rename), so repeat until it's quiet.
  for (let round = 0; round < 5; round++) {
    const pending = fileQueue;
    await pending;
    if (pending === fileQueue) break;
  }
  return [...saveStates.keys()].flatMap((id) => (state.docs[id] ? [state.docs[id].title] : []));
}

/** Stores a document: the list entry in localStorage, and (desktop) the content in its file. */
function putDoc(doc: WritingDoc, extra: Partial<AppState> = {}, { saveFile = true } = {}) {
  const { status: _status, unreadable: _unreadable, ...stored } = doc;
  const written = write(DOC_PREFIX + doc.id, doc.filePath ? { ...stored, content: undefined } : stored);
  setState({ docs: { ...state.docs, [doc.id]: doc }, ...extra });
  if (!doc.filePath) setSaveState(doc.id, written ? 'saved' : 'failed');
  else if (saveFile) scheduleFileSave(doc.id);
}

function updateDoc(id: string, patch: Partial<WritingDoc>, opts?: { saveFile?: boolean }) {
  const doc = state.docs[id];
  if (doc) putDoc({ ...doc, ...patch }, {}, opts);
}

function updateSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch };
  write(SETTINGS_KEY, settings);
  setState({ settings });
}

/** Where a new document goes: its project's folder, else the default folder. */
async function saveDir(projectId?: string | null): Promise<string> {
  const projectDir = projectId ? state.projects[projectId]?.dirPath : undefined;
  if (projectDir) return projectDir;
  const chosen = state.settings.defaultSaveDir;
  if (chosen && (await desktop!.exists(chosen))) return chosen;
  return desktop!.defaultDocsDir();
}

/** Reads a document file. Opening isn't writing, so no words are credited. */
async function readDocFile(path: string) {
  return parseDoc(await desktop!.readDoc(path));
}

/** What a document becomes once its file has been read. */
const readFromFile = (file: Awaited<ReturnType<typeof readDocFile>>) => ({ ...file, status: 'ready' as const, unreadable: undefined });

const samePath = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Desktop: the project whose folder a file is in, if any. A document's folder decides its project. */
const projectForPath = (path: string) =>
  Object.values(state.projects).find((p) => samePath(p.dirPath, dirName(path)))?.id ?? null;

function putProject(project: Project, { saveFile = true } = {}) {
  const { status: _status, ...stored } = project;
  write(PROJECT_PREFIX + project.id, stored);
  setState({ projects: { ...state.projects, [project.id]: project } });
  if (saveFile && project.dirPath) {
    enqueueFileTask(async () => {
      const current = state.projects[project.id];
      if (current?.dirPath) await desktop!.writeProject(current.dirPath, serializeProject(current));
    }).catch((e) => setState({ storageError: `Couldn't save project "${project.name}": ${errorText(e)}` }));
  }
}

function updateProject(id: string, patch: Partial<Project>, opts?: { saveFile?: boolean }) {
  const project = state.projects[id];
  if (project) putProject({ ...project, ...patch }, opts);
}

function forgetProject(id: string) {
  const projects = { ...state.projects };
  delete projects[id];
  write(PROJECT_PREFIX + id, null);
  setState({ projects });
}

function writeDocLog(docLog: Record<string, DocLog>) {
  write(DOC_LOG_KEY, docLog);
  return docLog;
}

/** Adds words to a document's daily log. */
function logWords(doc: WritingDoc, credit: number): Record<string, DocLog> {
  if (!credit) return state.docLog;
  // From storage, not memory: another tab may have added to it a moment ago.
  const latest = readDocLog() ?? state.docLog;
  const entry = latest[doc.id] ?? { projectId: doc.projectId ?? null, days: {} };
  const day = todayKey();
  const days = { ...entry.days, [day]: (entry.days[day] ?? 0) + credit };
  return writeDocLog({ ...latest, [doc.id]: { ...entry, days } });
}

/** Records which project a document is in, on the document and on its daily log. */
function assignProject(id: string, projectId: string | null, patch: Partial<WritingDoc> = {}) {
  updateDoc(id, { ...patch, projectId }, { saveFile: false });
  const entry = state.docLog[id];
  if (entry && entry.projectId !== projectId) {
    setState({ docLog: writeDocLog({ ...state.docLog, [id]: { ...entry, projectId } }) });
  }
}

/** Adds a file to the document list, or refreshes the existing entry for it. */
async function addDocFromFile(path: string): Promise<string> {
  const known = Object.values(state.docs).find((d) => samePath(d.filePath, path));
  const file = await readDocFile(path);
  if (known) {
    // Re-read it: the file may have been changed or restored since.
    assignProject(known.id, projectForPath(path), readFromFile(file));
    return known.id;
  }
  const doc: WritingDoc = {
    id: newId(), ...file, filePath: path, autoNamed: false, status: 'ready', projectId: projectForPath(path),
  };
  putDoc(doc, {}, { saveFile: false });
  return doc.id;
}

/** Desktop startup: read each project folder and document file, and move browser-only items into files. */
async function initDesktop() {
  for (const project of Object.values(state.projects)) {
    try {
      if (!project.dirPath) {
        // Created before this was a desktop app (e.g. in the dev server's browser storage).
        const dirPath = await desktop!.createProject(await saveDir(), project.name, serializeProject(project));
        updateProject(project.id, { dirPath, status: 'ready' }, { saveFile: false });
        continue;
      }
      const found = await desktop!.readProject(project.dirPath);
      if (!found) throw new Error('missing');
      updateProject(project.id, { ...parseProject(found.data), status: 'ready' }, { saveFile: false });
    } catch {
      updateProject(project.id, { status: 'missing' }, { saveFile: false });
    }
  }
  for (const doc of Object.values(state.docs)) {
    if (doc.filePath) {
      let there = false;
      try {
        there = await desktop!.exists(doc.filePath);
        if (!there) throw new Error('missing');
        const file = await readDocFile(doc.filePath);
        assignProject(doc.id, projectForPath(doc.filePath), readFromFile(file));
      } catch (e) {
        updateDoc(doc.id, { status: 'missing', unreadable: there ? errorText(e) : undefined }, { saveFile: false });
      }
    } else {
      try {
        const filePath = await desktop!.createDoc(await saveDir(doc.projectId), doc.title, serializeDoc(doc));
        updateDoc(doc.id, { filePath, autoNamed: true, status: 'ready' }, { saveFile: false });
      } catch (e) {
        setState({ storageError: `Couldn't move "${doc.title}" into a file: ${errorText(e)}` });
      }
    }
  }
  // Documents put into a project's folder from outside the app.
  for (const project of Object.values(state.projects)) {
    if (project.status !== 'ready' || !project.dirPath) continue;
    const found = await desktop!.readProject(project.dirPath).catch(() => null);
    for (const path of found?.docs ?? []) {
      if (!Object.values(state.docs).some((d) => samePath(d.filePath, path))) await addDocFromFile(path).catch(() => {});
    }
  }
}

if (desktop) void initDesktop();

/**
 * Applies the colour theme: data-theme on <html> switches the CSS colours
 * (styles.css), and on the desktop the window frame and menus follow too.
 * index.html sets data-theme before the app loads, so there's no flash of
 * the wrong colours; this keeps it in step afterwards.
 */
function applyTheme(theme: Theme | null) {
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  desktop?.setTheme(theme ?? 'system');
}

applyTheme(state.settings.theme);

/**
 * Another tab of the browser app changed the storage they share. This tab catches up, so
 * that it doesn't show old figures, or write them back. (Two tabs can't edit one document:
 * see docLock.ts.) The desktop app only ever runs once.
 */
function onOtherTabChange(e: StorageEvent) {
  if (e.storageArea && e.storageArea !== localStorage) return;
  const { key } = e;
  if (key === null) setState(load());
  else if (key === DAILY_KEY) setState({ daily: readDaily() ?? {} });
  else if (key === DOC_LOG_KEY) setState({ docLog: readDocLog() ?? {} });
  else if (key === SETTINGS_KEY) {
    const settings = loadSettings();
    const newTheme = settings.theme !== state.settings.theme;
    setState({ settings });
    if (newTheme) applyTheme(settings.theme);
  } else if (key.startsWith(DOC_PREFIX)) {
    const id = key.slice(DOC_PREFIX.length);
    const { [id]: _old, ...docs } = state.docs;
    const doc = readDocEntry(key);
    setState({ docs: doc ? { ...state.docs, [id]: doc } : docs });
  } else if (key.startsWith(PROJECT_PREFIX)) {
    const id = key.slice(PROJECT_PREFIX.length);
    const { [id]: _old, ...projects } = state.projects;
    const project = readProjectEntry(key);
    setState({ projects: project ? { ...state.projects, [id]: project } : projects });
  }
}

if (!desktop) window.addEventListener('storage', onOtherTabChange);

/** Drops a document from the list (and storage). Its words stay credited to the days they were written. */
function forgetDoc(id: string) {
  const docs = { ...state.docs };
  delete docs[id];
  write(DOC_PREFIX + id, null);
  setState({ docs });
  setSaveState(id, 'saved');
  if (state.settings.lastEditedId === id) updateSettings({ lastEditedId: null });
}

// ---------- version history ----------

let versionStore: VersionStore | null = null;

/** Opened on first use, so a browser without IndexedDB only loses version history, and only when asked for it. */
function versions(): VersionStore {
  if (!versionStore) {
    if (desktop) versionStore = createDesktopStore(desktop);
    else if (typeof indexedDB !== 'undefined') versionStore = createIndexedDbStore(indexedDB);
    else throw new Error("This browser can't store version history.");
  }
  return versionStore;
}

const canStoreVersions = () => !!desktop || typeof indexedDB !== 'undefined';

let askedToPersist = false;

/**
 * Asks the browser not to clear this site's data under storage pressure. That's
 * up to the browser, and Firefox asks the writer. It covers the documents too,
 * since a browser clears a site's data all together.
 */
function requestPersistentStorage() {
  if (desktop || askedToPersist) return;
  askedToPersist = true;
  void askToKeepData().then((kept) => {
    if (!kept) setState({ storageAtRisk: true });
  });
}

/** Whether the browser agreed. One too old to be asked counts as agreeing, since nothing can be done about it. */
async function askToKeepData(): Promise<boolean> {
  if (!navigator.storage?.persist) return true;
  return navigator.storage.persist().catch(() => false);
}

/** A failed recovery point gets one mention until one succeeds again, as they're saved without being asked for. */
let warnedAboutRecovery = false;

const historyRef = (doc: WritingDoc): HistoryRef | null =>
  doc.historyId ? { historyId: doc.historyId, filePath: doc.filePath } : null;

const projectRef = (id: string): ProjectRef => {
  const project = state.projects[id];
  if (!project) throw new Error('This project could not be found.');
  return { projectId: id, dirPath: project.dirPath };
};

/** Checks text against what the editor can show, before it's put in a document that isn't open. */
function checkFitsEditor(content: JSONContent) {
  schemaForChecks ??= getSchema(baseExtensions);
  schemaForChecks.nodeFromJSON(content).check();
}
let schemaForChecks: ReturnType<typeof getSchema> | undefined;

/**
 * Why the editor can't show this text, or null if it can. Given something it can't turn
 * into a document, such as a kind of block from a newer copy of the app, the editor opens
 * empty, and the next keystroke would save that over the real text. This only asks what
 * makes it do that: text it can turn into a document but that's slightly out of order
 * opens as it is, and refusing that would shut the writer out of their work for nothing.
 */
export function contentProblem(content: JSONContent): string | null {
  schemaForChecks ??= getSchema(baseExtensions);
  try {
    schemaForChecks.nodeFromJSON(content);
    return null;
  } catch (e) {
    return errorText(e);
  }
}

/**
 * Copies out what project versions need of a document that's about to be deleted,
 * as its versions are going. The document is what matters, so a problem here
 * doesn't stop that: it's mentioned instead.
 */
async function keepForProjectVersions(doc: WritingDoc | undefined, exceptProject?: string) {
  const ref = doc && historyRef(doc);
  if (!ref || !canStoreVersions() || doc.status === 'missing') return;
  const projects = Object.values(state.projects).filter((p) => p.id !== exceptProject && p.status !== 'missing' && (!desktop || p.dirPath));
  if (!projects.length) return;
  try {
    await enqueueFileTask(async () => {
      const store = versions();
      for (const project of projects) {
        const target: ProjectRef = { projectId: project.id, dirPath: state.projects[project.id]?.dirPath };
        const records = await store.listProjectVersions(target);
        const needed = new Set(records.flatMap((v) => v.entries).filter((e) => e.historyId === ref.historyId).map((e) => e.versionId));
        for (const versionId of needed) {
          if (await store.readKeptCopy(target, versionId)) continue;
          await store.writeKeptCopy(target, versionId, await store.getSnapshot(ref, versionId));
        }
      }
    });
  } catch (e) {
    setState({ storageError: `"${doc.title}" was deleted, but a project version that includes it may not be able to bring it back: ${errorText(e)}` });
  }
}

/** The history of a document that's in the list, for an action that can't go ahead without one. */
function requireHistory(id: string): HistoryRef {
  const ref = state.docs[id] && historyRef(state.docs[id]);
  if (!ref) throw new Error('This version could not be found.');
  return ref;
}

/** After a move, the history should have gone with the document. If it didn't, say where it is. */
async function warnIfHistoryLeftBehind(doc: WritingDoc, oldPath: string, newPath: string) {
  if (!doc.historyId || oldPath.toLowerCase() === newPath.toLowerCase()) return;
  const left = `${oldPath}.history`;
  if (await desktop!.exists(left).catch(() => false)) {
    setState({ storageError: `"${doc.title}" moved, but its version history couldn't. It's still in ${left}` });
  }
}

/** A saved version that already says exactly what the document says, so it needn't be saved again. */
async function sameSavedVersion(doc: WritingDoc): Promise<VersionMeta | null> {
  if (!doc.historyId) return null;
  const hash = await hashContent(doc.content);
  const readContent = (version: VersionMeta) => actions.readVersion(doc.id, version.id).then((snapshot) => snapshot.content).catch(() => null);
  for (const version of await actions.listVersions(doc.id)) {
    if (version.kind !== 'saved' || version.wordCount !== doc.wordCount) continue;
    if (await holdsContent(version, doc.content, hash, readContent)) return version;
  }
  return null;
}

function planFor(version: ProjectVersion): Promise<RestoreItem[]> {
  if (Object.values(state.docs).some((d) => d.status === 'loading')) {
    return Promise.reject(new Error('Some documents are still opening. Try again in a moment.'));
  }
  return enqueueFileTask(() => {
    const ref = projectRef(version.projectId);
    const store = versions();
    /** From the document's own history if it's there, otherwise from the copy kept when it was deleted. */
    const read = async (entry: ProjectVersionEntry, doc: PlanDoc | undefined) => {
      const own = doc?.historyId ? await store.getSnapshot({ historyId: doc.historyId, filePath: state.docs[doc.id]?.filePath }, entry.versionId).catch(() => null) : null;
      const bytes = own ?? await store.readKeptCopy(ref, entry.versionId);
      return bytes && decodeSnapshot(bytes);
    };
    return planRestore(version, Object.values(state.docs), read, checkFitsEditor);
  });
}

/**
 * Takes a document's history along when it's deleted for good. The document is
 * what matters, so a problem here doesn't stop that. On the desktop the history
 * has already gone to the Recycle Bin with its file.
 */
function deleteHistory(doc: WritingDoc | undefined) {
  const ref = doc && historyRef(doc);
  if (!ref || desktop) return;
  try {
    versions().removeHistory(ref).catch(() => {});
  } catch { /* no version storage here, so nothing to remove */ }
}

// ---------- actions ----------

export const actions = {
  /** Creates a document. On desktop it's saved straight away as a file in its project's or the default folder. */
  async createDoc(
    title = 'Untitled document', content: JSONContent = EMPTY_DOC, wordCount = 0, projectId: string | null = null,
  ): Promise<string> {
    const now = Date.now();
    const doc: WritingDoc = {
      id: newId(), title, content, wordCount, createdAt: now, updatedAt: now, status: 'ready', projectId,
    };
    if (desktop) {
      doc.filePath = await desktop.createDoc(await saveDir(projectId), title, serializeDoc(doc));
      doc.autoNamed = true;
    }
    putDoc(doc, {}, { saveFile: false });
    updateSettings({ lastEditedId: doc.id });
    return doc.id;
  },

  /** Creates a document from an imported file and credits its words to today. */
  async importDoc(title: string, content: JSONContent, wordCount: number, projectId: string | null = null): Promise<string> {
    const id = await actions.createDoc(title, content, wordCount, projectId);
    setState({ daily: addToToday(wordCount), docLog: logWords(state.docs[id], wordCount) });
    return id;
  },

  /**
   * Saves editor content and adds `credit` (words gained or lost since the last
   * save, as worked out by CreditTracker) to today's tally, never taking it below zero.
   */
  saveContent(id: string, content: JSONContent, wordCount: number, credit: number) {
    const doc = state.docs[id];
    if (!doc) return;
    const today = (readDaily() ?? state.daily)[todayKey()] ?? 0;
    const applied = credit < 0 ? Math.max(credit, -Math.max(0, today)) : credit;
    const daily = addToToday(applied);
    putDoc({ ...doc, content, wordCount, updatedAt: Date.now() }, { daily, docLog: logWords(doc, applied) });
    if (state.settings.lastEditedId !== id) updateSettings({ lastEditedId: id });
  },

  /**
   * Saves a version of the document as it's stored at this moment, so the editor
   * should save first, or `content` and `wordCount` can say what to keep instead.
   * Versions are kept apart from the document: if this fails, it throws, and the
   * document itself carries on saving as normal.
   *
   * A recovery point the same as any existing version isn't saved, and gives null.
   * Nor is one for an empty document with no history, or where versions can't be stored.
   */
  async saveVersion(id: string, details: {
    name: string; note?: string; kind?: VersionKind; content?: JSONContent; wordCount?: number;
  }): Promise<VersionMeta | null> {
    const kind = details.kind ?? 'saved';
    const start = state.docs[id];
    if (!start || start.status === 'loading' || start.status === 'missing') {
      throw new Error("This document isn't open.");
    }
    const content = details.content ?? start.content;
    const wordCount = details.wordCount ?? start.wordCount;
    if (kind === 'recovery' && (!canStoreVersions() || (!start.historyId && !wordCount))) return null;
    // Before anything can decide there's nothing new to store: the writer's work is at risk regardless.
    requestPersistentStorage();
    // Before the task below, so the ID is saved into the file first.
    if (!start.historyId) updateDoc(id, { historyId: newId() });
    return enqueueFileTask(async () => {
      const ref = requireHistory(id);
      const store = versions();
      const existing = await store.list(ref);
      // An unreadable earlier version only costs this entry its description.
      const read = (v: VersionMeta) => store.getSnapshot(ref, v.id).then(decodeSnapshot).catch(() => null);
      const contentHash = await hashContent(content);
      if (kind === 'recovery') {
        for (const v of existing.filter((e) => e.wordCount === wordCount)) {
          if (await holdsContent(v, content, contentHash, async (version) => (await read(version))?.content)) return null;
        }
      }
      // An entry describes the change since the one before it in its list, so a
      // saved version compares with the last saved one, not with recovery points.
      const latest = kind === 'saved' ? existing.find((v) => v.kind === 'saved') : existing[0];
      const previous = latest ? await read(latest) : null;
      const title = state.docs[id].title;
      const snapshot = await encodeSnapshot(title, content);
      const now = Date.now();
      const meta: VersionMeta = {
        schemaVersion: VERSION_SCHEMA,
        id: newId(),
        historyId: ref.historyId,
        kind,
        name: details.name.trim(),
        note: details.note?.trim() ?? '',
        title,
        wordCount,
        wordDelta: latest ? wordCount - latest.wordCount : null,
        ...describeChange(previous?.content ?? null, content),
        bytes: snapshot.length,
        ...(contentHash && { contentHash }),
        createdAt: now,
        updatedAt: now,
      };
      await putMakingRoom(store, ref, meta, snapshot);
      // A failure here leaves a few too many recovery points, which the next one tidies up.
      if (kind === 'recovery') await thinRecoveryPoints(store, ref).catch(() => {});
      return meta;
    });
  },

  /**
   * Saves a recovery point, which the writer didn't ask for and may not be waiting
   * on, so a failure is mentioned rather than thrown. Gives what saveVersion gives.
   */
  async saveRecoveryPoint(id: string, name: string, kept?: { content: JSONContent; wordCount: number }) {
    const doc = state.docs[id];
    if (!doc || doc.status === 'loading' || doc.status === 'missing') return null;
    try {
      const meta = await actions.saveVersion(id, { name, kind: 'recovery', ...kept });
      warnedAboutRecovery = false;
      return meta;
    } catch (e) {
      if (state.docs[id] && !warnedAboutRecovery) {
        warnedAboutRecovery = true;
        setState({ storageError: `Couldn't save a recovery point, but your document is still saving as normal. ${errorText(e)}` });
      }
      return null;
    }
  },

  /** How much version history there is, across all documents. */
  async versionHistoryUsage(): Promise<{ saved: number; recovery: number; bytes: number }> {
    const usage = { saved: 0, recovery: 0, bytes: 0 };
    await enqueueFileTask(async () => {
      for (const doc of Object.values(state.docs)) {
        const ref = doc.status === 'missing' ? null : historyRef(doc);
        if (!ref) continue;
        const store = versions();
        for (const v of await store.list(ref)) {
          usage[v.kind] += 1;
          usage.bytes += v.bytes ?? (await store.getSnapshot(ref, v.id).catch(() => new Uint8Array())).length;
        }
      }
    });
    return usage;
  },

  /** Deletes every document's recovery points. Saved versions stay. */
  async clearRecoveryPoints() {
    await enqueueFileTask(async () => {
      for (const doc of Object.values(state.docs)) {
        const ref = doc.status === 'missing' ? null : historyRef(doc);
        if (!ref) continue;
        const store = versions();
        for (const v of await store.list(ref)) {
          if (v.kind === 'recovery') await store.remove(ref, v.id);
        }
      }
    });
  },

  // ---------- an unfinished composition ----------

  /** Starts composing, replacing any composition already under way. */
  async startCompose(id: string, base: ComposeSource, other: ComposeSource): Promise<ComposeSession> {
    const doc = state.docs[id];
    if (!doc || doc.status === 'loading' || doc.status === 'missing') throw new Error("This document isn't open.");
    requestPersistentStorage();
    if (!doc.historyId) updateDoc(id, { historyId: newId() });
    const sources: ComposeSources = { schemaVersion: VERSION_SCHEMA, base, other, startedAt: Date.now(), docUpdatedAt: state.docs[id].updatedAt };
    const work = emptyWork();
    const [sourceBytes, workBytes] = await Promise.all([encodeSources(sources), encodeWork(work)]);
    await enqueueFileTask(async () => {
      const ref = requireHistory(id);
      const store = versions();
      await store.removeCompose(ref);
      // The drafts go first, since a composition counts as there once its work is.
      await store.writeCompose(ref, 'sources', sourceBytes);
      await store.writeCompose(ref, 'work', workBytes);
    });
    return { sources, work };
  },

  /** The composition under way, or null if there's none. */
  async readCompose(id: string): Promise<ComposeSession | null> {
    return enqueueFileTask(async () => {
      const ref = state.docs[id] && historyRef(state.docs[id]);
      if (!ref) return null;
      const store = versions();
      const workBytes = await store.readCompose(ref, 'work');
      const sourceBytes = workBytes && await store.readCompose(ref, 'sources');
      if (!workBytes || !sourceBytes) return null;
      return { sources: await decodeSources(sourceBytes), work: await decodeWork(workBytes) };
    });
  },

  /** Whether a composition is under way, without reading its drafts. */
  async hasCompose(id: string): Promise<boolean> {
    return enqueueFileTask(async () => {
      const ref = state.docs[id] && historyRef(state.docs[id]);
      return !!ref && (await versions().readCompose(ref, 'work')) !== null;
    });
  },

  async saveComposeWork(id: string, work: ComposeWork) {
    const bytes = await encodeWork(work);
    await enqueueFileTask(() => versions().writeCompose(requireHistory(id), 'work', bytes));
  },

  /** Ends a composition, keeping nothing of it. The document isn't touched. */
  async endCompose(id: string) {
    await enqueueFileTask(async () => {
      const ref = state.docs[id] && historyRef(state.docs[id]);
      if (ref) await versions().removeCompose(ref);
    });
  },

  setSceneMarker(id: string, sceneMarker: string) {
    updateDoc(id, { sceneMarker: sceneMarker.trim() || undefined });
  },

  /** A document's versions, newest first. */
  async listVersions(id: string): Promise<VersionMeta[]> {
    return enqueueFileTask(async () => {
      const ref = state.docs[id] && historyRef(state.docs[id]);
      return ref ? versions().list(ref) : [];
    });
  },

  async readVersion(id: string, versionId: string): Promise<Snapshot> {
    return enqueueFileTask(async () => decodeSnapshot(await versions().getSnapshot(requireHistory(id), versionId)));
  },

  /** Changes a version's name and note, or keeps a recovery point as a saved version. What it holds never changes. */
  async updateVersion(id: string, version: VersionMeta, details: { name: string; note: string; kind?: VersionKind }) {
    await enqueueFileTask(() => versions().update(requireHistory(id), {
      ...version,
      name: details.name.trim(),
      note: details.note.trim(),
      kind: details.kind ?? version.kind,
      updatedAt: Date.now(),
    }));
  },

  async deleteVersion(id: string, versionId: string) {
    await enqueueFileTask(() => versions().remove(requireHistory(id), versionId));
  },

  // ---------- project versions ----------

  async listProjectVersions(projectId: string): Promise<ProjectVersion[]> {
    if (!canStoreVersions()) return [];
    return enqueueFileTask(() => versions().listProjectVersions(projectRef(projectId)));
  },

  /** Marks the project as it is now: a saved version of each document that needs one, and a record pointing at them all. */
  async saveProjectVersion(projectId: string, details: { name: string; note: string }, { beforeRestore = false, docIds }: {
    beforeRestore?: boolean;
    /** Only these documents, rather than everything in the project. */
    docIds?: string[];
  } = {}): Promise<ProjectVersion> {
    const inProject = docIds
      ? docIds.map((id) => state.docs[id]).filter(Boolean)
      : Object.values(state.docs).filter((d) => d.projectId === projectId);
    if (inProject.some((d) => d.status === 'loading')) throw new Error('Some of its documents are still opening. Try again in a moment.');
    requestPersistentStorage();
    const entries: ProjectVersionEntry[] = [];
    const skipped: string[] = [];
    for (const doc of inProject) {
      if (doc.status === 'missing') {
        skipped.push(doc.title);
        continue;
      }
      try {
        const meta = await sameSavedVersion(doc) ?? await actions.saveVersion(doc.id, { name: details.name, note: details.note });
        // A saved version always gets saved. Only a recovery point can come back with nothing.
        entries.push({ historyId: state.docs[doc.id].historyId!, versionId: meta!.id, title: doc.title, wordCount: doc.wordCount });
      } catch (e) {
        throw new Error(`"${doc.title}" couldn't be saved. ${errorText(e)}`);
      }
    }
    const now = Date.now();
    const version: ProjectVersion = {
      schemaVersion: VERSION_SCHEMA,
      id: newId(),
      projectId,
      name: details.name.trim(),
      note: details.note.trim(),
      entries,
      skipped,
      ...(beforeRestore && { beforeRestore }),
      createdAt: now,
      updatedAt: now,
    };
    await enqueueFileTask(() => versions().putProjectVersion(projectRef(projectId), version));
    return version;
  },

  async updateProjectVersion(projectId: string, version: ProjectVersion, details: { name: string; note: string }) {
    await enqueueFileTask(() => versions().putProjectVersion(projectRef(projectId), {
      ...version, name: details.name.trim(), note: details.note.trim(), updatedAt: Date.now(),
    }));
  },

  /** Deletes the record, and any copies only it needed. The documents' own versions stay. */
  async deleteProjectVersion(projectId: string, versionId: string) {
    await enqueueFileTask(async () => {
      const ref = projectRef(projectId);
      const store = versions();
      const all = await store.listProjectVersions(ref);
      await store.removeProjectVersion(ref, versionId);
      const stillUsed = new Set(all.filter((v) => v.id !== versionId).flatMap((v) => v.entries).map((e) => e.versionId));
      for (const entry of all.find((v) => v.id === versionId)?.entries ?? []) {
        if (!stillUsed.has(entry.versionId)) await store.removeKeptCopy(ref, entry.versionId).catch(() => {});
      }
    });
  },

  /** What restoring a project version would do. Nothing changes. */
  async previewProjectRestore(projectId: string, versionId: string): Promise<RestoreItem[]> {
    const version = (await actions.listProjectVersions(projectId)).find((v) => v.id === versionId);
    if (!version) throw new Error('This project version could not be found.');
    return planFor(version);
  },

  /**
   * Restores the chosen documents, given by their history IDs, to a project
   * version. What they say now is kept first as a project version of its own,
   * which is what undoing restores, so if that can't be saved nothing changes.
   * Word counts follow the text, and today's total and each document's log don't.
   */
  async restoreProjectVersion(projectId: string, versionId: string, historyIds: string[]) {
    const version = (await actions.listProjectVersions(projectId)).find((v) => v.id === versionId);
    if (!version) throw new Error('This project version could not be found.');
    const chosen = new Set(historyIds);
    const plan = await planFor(version);
    const changing = plan.filter((i): i is Extract<RestoreItem, { kind: 'change' }> => i.kind === 'change' && chosen.has(i.historyId));
    const comingBack = plan.filter((i): i is Extract<RestoreItem, { kind: 'bringBack' }> => i.kind === 'bringBack' && chosen.has(i.historyId));
    const before = changing.length
      ? await actions.saveProjectVersion(projectId, { name: nameBeforeRestoring(version), note: '' }, { beforeRestore: true, docIds: changing.map((i) => i.docId) })
      : null;
    for (const item of changing) {
      const doc = state.docs[item.docId];
      if (doc) putDoc({ ...doc, content: item.content, wordCount: item.to, updatedAt: Date.now() });
    }
    const failed: string[] = [];
    let broughtBack = 0;
    for (const item of comingBack) {
      try {
        const id = await actions.createDoc(item.title, item.content, item.to, projectId);
        // The same history, so the versions that point at it still find their way here.
        updateDoc(id, { historyId: item.historyId });
        broughtBack += 1;
      } catch {
        failed.push(item.title);
      }
    }
    return { restored: changing.length, broughtBack, failed, before };
  },

  /** The names of the project versions that point at a document's version. */
  async projectVersionsUsing(versionId: string): Promise<string[]> {
    const names: string[] = [];
    if (!canStoreVersions()) return names;
    await enqueueFileTask(async () => {
      for (const project of Object.values(state.projects)) {
        if (project.status === 'missing' || (desktop && !project.dirPath)) continue;
        for (const v of await versions().listProjectVersions(projectRef(project.id))) {
          if (v.entries.some((e) => e.versionId === versionId)) names.push(projectVersionLabel(v));
        }
      }
    });
    return names;
  },

  /** Resets a doc's baseline word count without touching daily totals. */
  rebaseline(id: string, wordCount: number) {
    const doc = state.docs[id];
    if (doc && doc.wordCount !== wordCount) putDoc({ ...doc, wordCount });
  },

  /** Renames a document. On desktop, an app-named file is renamed to match. */
  renameDoc(id: string, title: string) {
    const doc = state.docs[id];
    if (!doc || doc.title === title) return;
    updateDoc(id, { title, updatedAt: Date.now() });
    if (desktop && doc.filePath && doc.autoNamed) {
      enqueueFileTask(async () => {
        const current = state.docs[id];
        if (!current?.filePath) return;
        const filePath = await desktop!.renameDoc(current.filePath, current.title);
        if (filePath !== current.filePath) {
          updateDoc(id, { filePath }, { saveFile: false });
          await warnIfHistoryLeftBehind(current, current.filePath, filePath);
        }
      }).catch((e) => setState({ storageError: `Couldn't rename the file: ${errorText(e)}` }));
    }
  },

  /** Removes a document. On desktop its file goes to the Recycle Bin. */
  async deleteDoc(id: string) {
    const doc = state.docs[id];
    await keepForProjectVersions(doc);
    if (desktop && doc?.filePath) {
      const filePath = doc.filePath;
      await enqueueFileTask(() => desktop!.trashDoc(filePath));
    }
    deleteHistory(doc);
    forgetDoc(id);
  },

  /** Desktop: takes a document off the list but leaves its file where it is. */
  async removeFromList(id: string) {
    // Let any save still queued for it finish first, so the file has the latest text.
    await enqueueFileTask(async () => {});
    forgetDoc(id);
  },

  /** Desktop: opens .nwd files, adding them to the list. Returns the opened documents' ids. */
  async openPaths(paths: string[]): Promise<string[]> {
    const ids: string[] = [];
    for (const path of paths) {
      ids.push(await addDocFromFile(path));
      updateSettings({ lastDir: dirName(path) });
    }
    if (ids.length) updateSettings({ lastEditedId: ids[ids.length - 1] });
    return ids;
  },

  /** Desktop: asks for a new location and saves a copy there, which becomes this document's file. */
  async saveAs(id: string): Promise<string | null> {
    const doc = state.docs[id];
    if (!desktop || !doc) return null;
    const start = state.settings.lastDir ?? (doc.filePath ? dirName(doc.filePath) : null);
    const filePath = await enqueueFileTask(async () => {
      const current = state.docs[id];
      const path = await desktop!.saveDocAs(start, doc.title, serializeDoc(current));
      if (path && current.filePath && current.historyId) {
        await desktop!.historyCopy(current.filePath, path).catch((e) => {
          setState({ storageError: `Saved "${doc.title}", but couldn't copy its version history: ${errorText(e)}` });
        });
      }
      return path;
    });
    if (!filePath) return null;
    assignProject(id, projectForPath(filePath), { filePath, autoNamed: false, status: 'ready' });
    updateSettings({ lastDir: dirName(filePath) });
    return filePath;
  },

  /** Desktop: reads the file of a document that couldn't be read, in case it can be now. */
  async reopenDoc(id: string) {
    const path = state.docs[id]?.filePath;
    if (!path) return;
    const file = await enqueueFileTask(() => readDocFile(path));
    assignProject(id, projectForPath(path), readFromFile(file));
  },

  /** Browser: picks up the latest stored copy of a document, which another tab may have just saved. */
  refreshDoc(id: string) {
    if (desktop) return;
    const doc = readDocEntry(DOC_PREFIX + id);
    if (doc) setState({ docs: { ...state.docs, [id]: doc } });
  },

  /** Desktop: points a document whose file has moved at its new location. */
  async relocate(id: string): Promise<boolean> {
    if (!desktop) return false;
    const [path] = await desktop.openDocDialog(state.settings.lastDir);
    if (!path) return false;
    const file = await readDocFile(path);
    assignProject(id, projectForPath(path), { ...readFromFile(file), filePath: path, autoNamed: false });
    updateSettings({ lastDir: dirName(path) });
    return true;
  },

  // ---------- projects ----------

  /** Creates a project. On desktop it's a new folder inside the default save folder. */
  async createProject(name: string, description: string): Promise<string> {
    const project: Project = {
      id: newId(), name, description, goals: {}, createdAt: Date.now(), status: 'ready',
    };
    if (desktop) project.dirPath = await desktop.createProject(await saveDir(), name, serializeProject(project));
    putProject(project, { saveFile: false });
    return project.id;
  },

  /** Updates a project's name or description. On desktop, its folder is renamed to match. */
  updateProject(id: string, patch: { name?: string; description?: string }) {
    const project = state.projects[id];
    if (!project) return;
    updateProject(id, patch);
    if (!project.dirPath || !patch.name || patch.name === project.name) return;
    enqueueFileTask(async () => {
      const current = state.projects[id];
      if (!current?.dirPath) return;
      const oldDir = current.dirPath;
      const dirPath = await desktop!.renameProject(oldDir, current.name);
      if (dirPath === oldDir) return;
      updateProject(id, { dirPath }, { saveFile: false });
      for (const doc of Object.values(state.docs)) {
        if (doc.filePath && samePath(dirName(doc.filePath), oldDir)) {
          updateDoc(doc.id, { filePath: dirPath + doc.filePath.slice(oldDir.length) }, { saveFile: false });
        }
      }
    }).catch((e) => setState({ storageError: `Couldn't rename the project folder: ${errorText(e)}` }));
  },

  setProjectGoal(id: string, month: MonthKey, goal: number) {
    const project = state.projects[id];
    if (project) updateProject(id, { goals: { ...project.goals, [month]: Math.max(0, Math.round(goal)) } });
  },

  /** Puts a document in a project (or none). On desktop its file moves to that folder. */
  async moveDocToProject(docId: string, projectId: string | null) {
    const doc = state.docs[docId];
    if (!doc || (doc.projectId ?? null) === projectId) return;
    if (!desktop || !doc.filePath || doc.status === 'missing') {
      assignProject(docId, projectId);
      return;
    }
    const dest = await saveDir(projectId);
    await enqueueFileTask(async () => {
      const current = state.docs[docId];
      if (!current?.filePath) return;
      const filePath = await desktop!.moveDoc(current.filePath, dest);
      assignProject(docId, projectId, { filePath });
      await warnIfHistoryLeftBehind(current, current.filePath, filePath);
    });
  },

  /**
   * Deletes a project. With keepDocs, its documents leave the project first (on
   * desktop, back to the default folder); otherwise they go with it (on desktop,
   * the whole folder goes to the Recycle Bin). Daily word counts are kept.
   */
  async deleteProject(id: string, { keepDocs }: { keepDocs: boolean }) {
    const project = state.projects[id];
    if (!project) return;
    const docs = Object.values(state.docs).filter((d) => d.projectId === id);
    if (keepDocs) {
      for (const doc of docs) await actions.moveDocToProject(doc.id, null);
    } else {
      for (const doc of docs) await keepForProjectVersions(doc, id);
    }
    const dir = project.dirPath;
    if (dir) {
      await enqueueFileTask(() => (keepDocs ? desktop!.dissolveProject(dir) : desktop!.trashProject(dir)));
    }
    if (!keepDocs) {
      docs.forEach((d) => {
        deleteHistory(d);
        forgetDoc(d.id);
      });
    }
    if (!desktop && canStoreVersions()) await versions().removeProjectHistory({ projectId: id }).catch(() => {});
    forgetProject(id);
  },

  /** Desktop: a project whose folder is gone leaves the list, with its documents. */
  removeProjectFromList(id: string) {
    Object.values(state.docs).filter((d) => d.projectId === id).forEach((d) => forgetDoc(d.id));
    forgetProject(id);
  },

  /**
   * Desktop: adds an existing project folder, chosen with the Windows dialog,
   * and its documents. A project already in the list (whose folder may have
   * moved) is pointed at the new location. Returns its id, or null if cancelled.
   */
  async openProjectFolder(): Promise<string | null> {
    if (!desktop) return null;
    const dir = await desktop.pickFolder(state.settings.lastDir);
    if (!dir) return null;
    const found = await desktop.readProject(dir);
    if (!found) throw new Error("That folder has no project.json, so it isn't an AuthorsNote project.");
    const file = parseProject(found.data);
    const oldDir = state.projects[file.id]?.dirPath;
    putProject({ ...file, dirPath: dir, status: 'ready' }, { saveFile: false });
    // The folder moved: keep the existing documents (and their word history) at their new paths.
    if (oldDir && !samePath(oldDir, dir)) {
      for (const doc of Object.values(state.docs)) {
        if (doc.filePath && samePath(dirName(doc.filePath), oldDir)) {
          updateDoc(doc.id, { filePath: dir + doc.filePath.slice(oldDir.length) }, { saveFile: false });
        }
      }
    }
    for (const path of found.docs) await addDocFromFile(path);
    updateSettings({ lastDir: dir });
    return file.id;
  },

  markOpened(id: string) {
    if (state.settings.lastEditedId !== id) updateSettings({ lastEditedId: id });
  },

  setGoal(month: MonthKey, goal: number) {
    updateSettings({ goals: { ...state.settings.goals, [month]: Math.max(0, Math.round(goal)) } });
  },

  setCountSince(day: DayKey | null) {
    updateSettings({ countSince: day });
  },

  setWeekStartsOn(weekStartsOn: 0 | 1) {
    updateSettings({ weekStartsOn });
  },

  /** Adds a custom format, or replaces the saved one with the same id. Returns the format as saved. */
  saveCustomFormat(format: CustomFormat): CustomFormat {
    const clean = cleanCustomFormat(format);
    if (!clean) throw new Error('A custom format needs a name.');
    const list = state.settings.customFormats;
    const i = list.findIndex((f) => f.id === clean.id);
    updateSettings({ customFormats: i < 0 ? [...list, clean] : list.map((f, j) => (j === i ? clean : f)) });
    return clean;
  },

  setTypewriterMode(typewriterMode: boolean) {
    updateSettings({ typewriterMode });
  },

  setSprintMinutes(minutes: number) {
    updateSettings({ sprintMinutes: clampMinutes(minutes) });
  },

  setSplitRatio(ratio: number) {
    updateSettings({ splitRatio: clampSplit(ratio) });
  },

  setSplitSide(side: SplitSide) {
    updateSettings({ splitSide: side });
  },

  /** The writer asked to try again. Chrome and Edge decide afresh, and Firefox may ask the writer. */
  retryPersistentStorage() {
    return askToKeepData();
  },

  dismissStorageWarning(neverAgain = false) {
    setState({ storageAtRisk: false });
    if (neverAgain) updateSettings({ storageWarningHidden: true });
  },

  dismissRecoveredData() {
    setAsideData.clear();
    setState({ recoveredData: [] });
  },

  setStorageWarningHidden(storageWarningHidden: boolean) {
    updateSettings({ storageWarningHidden });
  },

  setChatTipHidden(chatTipHidden: boolean) {
    updateSettings({ chatTipHidden });
  },

  /** Documents already using the format keep their own copy of it. */
  deleteCustomFormat(id: string) {
    updateSettings({ customFormats: state.settings.customFormats.filter((f) => f.id !== id) });
  },

  setTheme(theme: Theme) {
    updateSettings({ theme });
    applyTheme(theme);
  },

  setDefaultSaveDir(dir: string | null) {
    updateSettings({ defaultSaveDir: dir });
  },

  setLastDir(dir: string) {
    updateSettings({ lastDir: dir });
  },

  /** Replaces daily counts and goals with an already-merged set (see metricsData.planMerge). */
  applyMetrics(daily: Record<DayKey, number>, goals: Record<MonthKey, number>) {
    write(DAILY_KEY, daily);
    setState({ daily });
    updateSettings({ goals });
  },
};

export const goalFor = (s: Settings, month: MonthKey = toMonthKey(new Date())) =>
  s.goals[month] ?? DEFAULT_GOAL;

/** Desktop: the folder new documents will be saved in (for display). */
export const resolveSaveDir = () => (desktop ? saveDir() : Promise.resolve(null));

export const projectGoalFor = (p: Project, month: MonthKey = toMonthKey(new Date())) =>
  p.goals[month] ?? DEFAULT_GOAL;

/**
 * Words per day for a project: the sum of its documents' logs. A day never shows
 * below zero, in line with the overall daily count.
 */
export function projectDaily(docLog: Record<string, DocLog>, projectId: string): Record<DayKey, number> {
  const totals: Record<DayKey, number> = {};
  for (const entry of Object.values(docLog)) {
    if (entry.projectId !== projectId) continue;
    for (const [day, n] of Object.entries(entry.days)) totals[day] = (totals[day] ?? 0) + n;
  }
  for (const day of Object.keys(totals)) totals[day] = Math.max(0, totals[day]);
  return totals;
}
