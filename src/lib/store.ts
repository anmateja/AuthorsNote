import { useSyncExternalStore } from 'react';
import type { JSONContent } from '@tiptap/core';
import { EMPTY_DOC } from './extensions';
import { todayKey, toMonthKey, type DayKey, type MonthKey } from './dates';
import { desktop, dirName, parseDoc, serializeDoc } from './desktop';

/**
 * Where a document's content is:
 * - web app: in localStorage with everything else (status is always 'ready').
 * - desktop app: in its own .nwd file at `filePath`. localStorage keeps only the
 *   list entry, and the content is read from the file at startup ('loading'),
 *   or marked 'missing' if the file has gone.
 */
export type DocStatus = 'ready' | 'loading' | 'missing';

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
}

export interface Settings {
  /** Word goal per month, keyed "YYYY-MM". Missing months default to DEFAULT_GOAL. */
  goals: Record<MonthKey, number>;
  /** Start date for the "total since" figure; null means the 1st of the current month. */
  countSince: DayKey | null;
  lastEditedId: string | null;
  weekStartsOn: 0 | 1;
  /** Desktop only: folder new documents are saved in; null means Documents\NaNo Writer. */
  defaultSaveDir: string | null;
  /** Desktop only: the folder the last open/save/export dialog ended up in. */
  lastDir: string | null;
  /** Light or dark colours; null until chosen, meaning "follow the system setting". */
  theme: Theme | null;
}

export type Theme = 'light' | 'dark';

export interface AppState {
  docs: Record<string, WritingDoc>;
  /** Net words credited per day: deletions subtract, but never below zero. */
  daily: Record<DayKey, number>;
  settings: Settings;
  storageError: string | null;
}

export const DEFAULT_GOAL = 50000;

const PREFIX = 'nanowriter:';
const DOC_PREFIX = `${PREFIX}doc:`;
const DAILY_KEY = `${PREFIX}daily`;
const SETTINGS_KEY = `${PREFIX}settings`;

const DEFAULT_SETTINGS: Settings = {
  goals: {}, countSince: null, lastEditedId: null, weekStartsOn: 0, defaultSaveDir: null, lastDir: null, theme: null,
};

function readJSON<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function load(): AppState {
  const docs: Record<string, WritingDoc> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(DOC_PREFIX)) continue;
      const doc = readJSON<WritingDoc>(key);
      if (!doc?.id) continue;
      // Desktop list entries carry no content; it's read from the file by initDesktop().
      docs[doc.id] = doc.filePath
        ? { ...doc, content: EMPTY_DOC, status: 'loading' }
        : { ...doc, status: 'ready' };
    }
  } catch {
    // Storage unavailable (private mode etc.): start empty.
  }
  return {
    docs,
    daily: readJSON<Record<DayKey, number>>(DAILY_KEY) ?? {},
    settings: { ...DEFAULT_SETTINGS, ...readJSON<Partial<Settings>>(SETTINGS_KEY) },
    storageError: null,
  };
}

let state: AppState = load();
const listeners = new Set<() => void>();

function setState(next: Partial<AppState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    if (state.storageError?.includes('browser storage')) setState({ storageError: null });
  } catch (e) {
    setState({
      storageError:
        e instanceof DOMException && e.name === 'QuotaExceededError'
          ? 'Browser storage is full. Export your work to a file to keep it safe.'
          : 'Could not save to browser storage.',
    });
  }
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, () => state);
}

export const getState = () => state;

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function addToToday(delta: number): Record<DayKey, number> {
  if (!delta) return state.daily;
  const key = todayKey();
  const next = { ...state.daily, [key]: (state.daily[key] ?? 0) + delta };
  write(DAILY_KEY, next);
  return next;
}

// ---------- document files (desktop) ----------

/**
 * File operations for a document run one at a time, in order, so a rename can't
 * race a save. Each save writes the document as it is when the save runs, and
 * at most one save per document waits in the queue.
 */
const fileQueues = new Map<string, Promise<void>>();
const saveQueued = new Set<string>();

function enqueueFileTask<T>(id: string, task: () => Promise<T>): Promise<T> {
  const run = (fileQueues.get(id) ?? Promise.resolve()).then(task);
  fileQueues.set(id, run.then(() => {}, () => {}));
  return run;
}

function scheduleFileSave(id: string) {
  if (!desktop || saveQueued.has(id)) return;
  saveQueued.add(id);
  enqueueFileTask(id, async () => {
    saveQueued.delete(id);
    const doc = state.docs[id];
    if (!doc?.filePath || doc.status !== 'ready') return;
    await desktop!.writeDoc(doc.filePath, serializeDoc(doc));
    if (state.storageError) setState({ storageError: null });
  }).catch((e) => setState({ storageError: `Couldn't save "${state.docs[id]?.title}": ${errorText(e)}` }));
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
 */
export async function saveEverything() {
  flushers.forEach((flush) => flush());
  // A queue can gain a new task while we wait (e.g. a save after a rename), so repeat until it's quiet.
  for (let round = 0; round < 5; round++) {
    const pending = [...fileQueues.values()];
    await Promise.all(pending);
    if ([...fileQueues.values()].every((p, i) => p === pending[i]) && fileQueues.size === pending.length) return;
  }
}

/** Stores a document: the list entry in localStorage, and (desktop) the content in its file. */
function putDoc(doc: WritingDoc, extra: Partial<AppState> = {}, { saveFile = true } = {}) {
  const { status: _status, ...stored } = doc;
  write(DOC_PREFIX + doc.id, doc.filePath ? { ...stored, content: undefined } : stored);
  setState({ docs: { ...state.docs, [doc.id]: doc }, ...extra });
  if (saveFile && doc.filePath) scheduleFileSave(doc.id);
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

/** The folder new documents go in: the one chosen in Settings, or Documents\NaNo Writer. */
async function saveDir(): Promise<string> {
  const chosen = state.settings.defaultSaveDir;
  if (chosen && (await desktop!.exists(chosen))) return chosen;
  return desktop!.defaultDocsDir();
}

/** Reads a document file. Opening isn't writing, so no words are credited. */
async function readDocFile(path: string) {
  return parseDoc(await desktop!.readDoc(path));
}

const samePath = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Desktop startup: read every listed document's file, and move any browser-only documents into files. */
async function initDesktop() {
  for (const doc of Object.values(state.docs)) {
    if (doc.filePath) {
      try {
        if (!(await desktop!.exists(doc.filePath))) throw new Error('missing');
        const file = await readDocFile(doc.filePath);
        updateDoc(doc.id, { ...file, status: 'ready' }, { saveFile: false });
      } catch {
        updateDoc(doc.id, { status: 'missing' }, { saveFile: false });
      }
    } else {
      // Created before this was a desktop app (e.g. in the dev server's browser storage).
      try {
        const filePath = await desktop!.createDoc(await saveDir(), doc.title, serializeDoc(doc));
        updateDoc(doc.id, { filePath, autoNamed: true, status: 'ready' }, { saveFile: false });
      } catch (e) {
        setState({ storageError: `Couldn't move "${doc.title}" into a file: ${errorText(e)}` });
      }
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

/** Drops a document from the list (and storage). Its words stay credited to the days they were written. */
function forgetDoc(id: string) {
  const docs = { ...state.docs };
  delete docs[id];
  write(DOC_PREFIX + id, null);
  setState({ docs });
  if (state.settings.lastEditedId === id) updateSettings({ lastEditedId: null });
}

// ---------- actions ----------

export const actions = {
  /** Creates a document. On desktop it's saved straight away as a file in the default folder. */
  async createDoc(title = 'Untitled document', content: JSONContent = EMPTY_DOC, wordCount = 0): Promise<string> {
    const now = Date.now();
    const doc: WritingDoc = { id: newId(), title, content, wordCount, createdAt: now, updatedAt: now, status: 'ready' };
    if (desktop) {
      doc.filePath = await desktop.createDoc(await saveDir(), title, serializeDoc(doc));
      doc.autoNamed = true;
    }
    putDoc(doc, {}, { saveFile: false });
    updateSettings({ lastEditedId: doc.id });
    return doc.id;
  },

  /** Creates a document from an imported file and credits its words to today. */
  async importDoc(title: string, content: JSONContent, wordCount: number): Promise<string> {
    const id = await actions.createDoc(title, content, wordCount);
    setState({ daily: addToToday(wordCount) });
    return id;
  },

  /**
   * Saves editor content and adds `credit` (words gained or lost since the last
   * save, as worked out by CreditTracker) to today's tally, never taking it below zero.
   */
  saveContent(id: string, content: JSONContent, wordCount: number, credit: number) {
    const doc = state.docs[id];
    if (!doc) return;
    const today = state.daily[todayKey()] ?? 0;
    const daily = addToToday(credit < 0 ? Math.max(credit, -Math.max(0, today)) : credit);
    putDoc({ ...doc, content, wordCount, updatedAt: Date.now() }, { daily });
    if (state.settings.lastEditedId !== id) updateSettings({ lastEditedId: id });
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
      enqueueFileTask(id, async () => {
        const current = state.docs[id];
        if (!current?.filePath) return;
        const filePath = await desktop!.renameDoc(current.filePath, current.title);
        if (filePath !== current.filePath) updateDoc(id, { filePath }, { saveFile: false });
      }).catch((e) => setState({ storageError: `Couldn't rename the file: ${errorText(e)}` }));
    }
  },

  /** Removes a document. On desktop its file goes to the Recycle Bin. */
  async deleteDoc(id: string) {
    const doc = state.docs[id];
    if (desktop && doc?.filePath) {
      const filePath = doc.filePath;
      await enqueueFileTask(id, () => desktop!.trashDoc(filePath));
    }
    forgetDoc(id);
  },

  /** Desktop: takes a document off the list but leaves its file where it is. */
  async removeFromList(id: string) {
    // Let any save still queued for it finish first, so the file has the latest text.
    await enqueueFileTask(id, async () => {});
    forgetDoc(id);
  },

  /** Desktop: opens .nwd files, adding them to the list. Returns the opened documents' ids. */
  async openPaths(paths: string[]): Promise<string[]> {
    const ids: string[] = [];
    for (const path of paths) {
      const known = Object.values(state.docs).find((d) => samePath(d.filePath, path));
      const file = await readDocFile(path);
      if (known) {
        // Re-read it: the file may have been changed or restored since.
        updateDoc(known.id, { ...file, status: 'ready' }, { saveFile: false });
        ids.push(known.id);
      } else {
        const doc: WritingDoc = { id: newId(), ...file, filePath: path, autoNamed: false, status: 'ready' };
        putDoc(doc, {}, { saveFile: false });
        ids.push(doc.id);
      }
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
    const filePath = await enqueueFileTask(id, () => desktop!.saveDocAs(start, doc.title, serializeDoc(state.docs[id])));
    if (!filePath) return null;
    updateDoc(id, { filePath, autoNamed: false, status: 'ready' }, { saveFile: false });
    updateSettings({ lastDir: dirName(filePath) });
    return filePath;
  },

  /** Desktop: points a document whose file has moved at its new location. */
  async relocate(id: string): Promise<boolean> {
    if (!desktop) return false;
    const [path] = await desktop.openDocDialog(state.settings.lastDir);
    if (!path) return false;
    const file = await readDocFile(path);
    updateDoc(id, { ...file, filePath: path, autoNamed: false, status: 'ready' }, { saveFile: false });
    updateSettings({ lastDir: dirName(path) });
    return true;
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
