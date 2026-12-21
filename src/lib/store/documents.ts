/**
 * Documents: storing them, their files on the desktop, the words credited to them, and the
 * actions that create, save, rename, move between files and remove them.
 */
import type { JSONContent } from '@tiptap/core';
import { EMPTY_DOC } from '../emptyDoc';
import { todayKey, type DayKey } from '../dates';
import { desktop, dirName, parseDoc, serializeDoc } from '../desktop';
import { errorText, newId, setState, state, type AppState, type DocLog, type WritingDoc } from './state';
import { reportProblem, resolveProblem } from './problems';
import { DAILY_KEY, DOC_LOG_KEY, DOC_PREFIX, readDaily, readDocEntry, readDocLog, write, writeListEntry } from './persistence';
import { contentStore, contentStoreTried, startContentStore } from './content';
import { enqueueFileTask, getSaveState, onDocSaved, scheduleFileSave, setSaveState } from './fileQueue';
import { updateSettings } from './settings';
import { deleteHistory, keepForProjectVersions } from './history';

// ---------- words credited ----------

/**
 * Words earned in text that hasn't reached storage yet, by document. They count at once in what
 * the app shows, but are only written to storage once the text has been saved. Then a save that
 * fails doesn't leave words stored that were never kept, which would count again when typed again.
 */
const owed = new Map<string, { day: DayKey; credit: number }[]>();

/** Day counts with the owed words added (`sign` 1) or taken off (-1). */
function dailyWithOwed(daily: Record<DayKey, number>, sign: 1 | -1): Record<DayKey, number> {
  const out = { ...daily };
  for (const entries of owed.values()) for (const e of entries) out[e.day] = (out[e.day] ?? 0) + sign * e.credit;
  return out;
}

/** Documents' daily logs with the owed words added (`sign` 1) or taken off (-1). */
function logWithOwed(log: Record<string, DocLog>, sign: 1 | -1): Record<string, DocLog> {
  const out = { ...log };
  for (const [id, entries] of owed) {
    for (const e of entries) {
      const entry = out[id] ?? { projectId: state.docs[id]?.projectId ?? null, days: {} };
      out[id] = { ...entry, days: { ...entry.days, [e.day]: (entry.days[e.day] ?? 0) + sign * e.credit } };
    }
  }
  return out;
}

function addToToday(delta: number): Record<DayKey, number> {
  if (!delta) return state.daily;
  const key = todayKey();
  // From storage, not memory: another tab may have added to it a moment ago.
  const latest = readDaily() ?? dailyWithOwed(state.daily, -1);
  const next = { ...latest, [key]: (latest[key] ?? 0) + delta };
  write(DAILY_KEY, next);
  return dailyWithOwed(next, 1);
}

function writeDocLog(docLog: Record<string, DocLog>) {
  write(DOC_LOG_KEY, docLog);
  return logWithOwed(docLog, 1);
}

/** Writes what a document's saved text has earned to storage, and keeps it counted in what the app shows. */
function settleCredit(id: string) {
  const entries = owed.get(id);
  if (!entries?.length) {
    owed.delete(id);
    return;
  }
  // The stored counts, which don't have the owed words in them yet.
  const daily = { ...(readDaily() ?? dailyWithOwed(state.daily, -1)) };
  const log = { ...(readDocLog() ?? logWithOwed(state.docLog, -1)) };
  for (const e of entries) {
    daily[e.day] = Math.max(0, (daily[e.day] ?? 0) + e.credit);
    const entry = log[id] ?? { projectId: state.docs[id]?.projectId ?? null, days: {} };
    log[id] = { ...entry, days: { ...entry.days, [e.day]: Math.max(0, (entry.days[e.day] ?? 0) + e.credit) } };
  }
  write(DAILY_KEY, daily);
  write(DOC_LOG_KEY, log);
  owed.delete(id);
  setState({ daily: dailyWithOwed(daily, 1), docLog: logWithOwed(log, 1) });
}

onDocSaved(settleCredit);

/** Adds words to a document's daily log. */
function logWords(doc: WritingDoc, credit: number): Record<string, DocLog> {
  if (!credit) return state.docLog;
  // From storage, not memory: another tab may have added to it a moment ago.
  const latest = readDocLog() ?? logWithOwed(state.docLog, -1);
  const entry = latest[doc.id] ?? { projectId: doc.projectId ?? null, days: {} };
  const day = todayKey();
  const days = { ...entry.days, [day]: (entry.days[day] ?? 0) + credit };
  return writeDocLog({ ...latest, [doc.id]: { ...entry, days } });
}

// ---------- storing documents ----------

/**
 * Stores a document: the list entry in localStorage, and the content in its file (desktop) or in
 * IndexedDB (browser, where there is any). `saveFile: false` is for a change that leaves the text alone.
 */
export function putDoc(doc: WritingDoc, extra: Partial<AppState> = {}, { saveFile = true } = {}) {
  if (doc.filePath) {
    writeListEntry(doc);
    setState({ docs: { ...state.docs, [doc.id]: doc }, ...extra });
    if (saveFile) scheduleFileSave(doc.id);
    return;
  }
  if (doc.contentStore) {
    // The entry is written by the save, after the text. Without a save, only the entry is, and
    // a document that hasn't been read yet has no text to save.
    setState({ docs: { ...state.docs, [doc.id]: doc }, ...extra });
    if (saveFile && doc.status === 'ready') scheduleFileSave(doc.id);
    else writeListEntry(doc);
    return;
  }
  const written = writeListEntry(doc);
  setState({ docs: { ...state.docs, [doc.id]: doc }, ...extra });
  setSaveState(doc.id, written ? 'saved' : 'failed');
}

export function updateDoc(id: string, patch: Partial<WritingDoc>, opts?: { saveFile?: boolean }) {
  const doc = state.docs[id];
  if (doc) putDoc({ ...doc, ...patch }, {}, opts);
}

/** Drops a document from the list (and storage). Its words stay credited to the days they were written. */
export function forgetDoc(id: string) {
  const docs = { ...state.docs };
  const doc = docs[id];
  delete docs[id];
  write(DOC_PREFIX + id, null);
  setState({ docs });
  // In its turn, so a save of its text still waiting can't bring it back.
  const text = contentStore();
  if (doc?.contentStore && text) void enqueueFileTask(() => text.remove(id)).catch(() => {});
  setSaveState(id, 'saved');
  resolveProblem('save', id);
  if (state.settings.lastEditedId === id) updateSettings({ lastEditedId: null });
}

/** Records which project a document is in, on the document and on its daily log. */
export function assignProject(id: string, projectId: string | null, patch: Partial<WritingDoc> = {}) {
  updateDoc(id, { ...patch, projectId }, { saveFile: false });
  const entry = state.docLog[id];
  if (entry && entry.projectId !== projectId) {
    setState({ docLog: writeDocLog({ ...state.docLog, [id]: { ...entry, projectId } }) });
  }
}

/** Adds a file to the document list, or refreshes the existing entry for it. */
export async function addDocFromFile(path: string): Promise<string> {
  const known = Object.values(state.docs).find((d) => samePath(d.filePath, path));
  const editedAt = known?.updatedAt;
  const file = await readDocFile(path);
  if (known) {
    // Re-read it: the file may have been changed or restored since. Unless the writer typed
    // while it was being read: what they typed is newer than the file.
    if (state.docs[known.id]?.updatedAt === editedAt) assignProject(known.id, projectForPath(path), readFromFile(file));
    return known.id;
  }
  const doc: WritingDoc = {
    id: newId(), ...file, filePath: path, autoNamed: false, status: 'ready', projectId: projectForPath(path),
  };
  putDoc(doc, {}, { saveFile: false });
  return doc.id;
}

/** Where a new document goes: its project's folder, else the default folder. */
export async function saveDir(projectId?: string | null): Promise<string> {
  const projectDir = projectId ? state.projects[projectId]?.dirPath : undefined;
  if (projectDir) return projectDir;
  const chosen = state.settings.defaultSaveDir;
  if (chosen && (await desktop!.exists(chosen))) return chosen;
  return desktop!.defaultDocsDir();
}

/**
 * Reads a document file, in its turn in the file queue. A save still on its way to the file
 * finishes first, so what's read is never older than what the writer last typed.
 * Opening isn't writing, so no words are credited.
 */
export function readDocFile(path: string) {
  return enqueueFileTask(async () => {
    const { text, revision } = await desktop!.readDoc(path);
    return { ...parseDoc(text), revision };
  });
}

/** What a document becomes once its file has been read. */
export const readFromFile = (file: Awaited<ReturnType<typeof readDocFile>>) => ({ ...file, status: 'ready' as const, unreadable: undefined });

export const samePath = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Desktop: the project whose folder a file is in, if any. A document's folder decides its project. */
export const projectForPath = (path: string) =>
  Object.values(state.projects).find((p) => samePath(p.dirPath, dirName(path)))?.id ?? null;

/** After a move, the history should have gone with the document. If it didn't, say where it is. */
export async function warnIfHistoryLeftBehind(doc: WritingDoc, oldPath: string, newPath: string) {
  if (!doc.historyId || oldPath.toLowerCase() === newPath.toLowerCase()) return;
  const left = `${oldPath}.history`;
  if (await desktop!.exists(left).catch(() => false)) {
    reportProblem('history', doc.id, `"${doc.title}" moved, but its version history couldn't. It's still in ${left}`);
  }
}

/**
 * Browser: reads a document's text from IndexedDB and puts it in the document, which is `entry`
 * with whatever it says now. Not if the writer changed the text in the meantime, as that's newer.
 * Gives whether it was read. If it wasn't, a document that's still not ready is marked as unreadable.
 */
export async function loadContent(id: string, entry: WritingDoc): Promise<boolean> {
  const editedAt = state.docs[id]?.updatedAt;
  let content: WritingDoc['content'] | null = null;
  let problem = "Its text isn't in this browser's storage.";
  try {
    // One that didn't work when the app started may now, so try it again.
    const text = contentStore() ?? ((await startContentStore()) ? contentStore() : null);
    if (!text) problem = "This browser can't read the stored text of documents (it may be a private window).";
    else content = await text.get(id);
  } catch (e) {
    problem = errorText(e);
  }
  const now = state.docs[id];
  if (!now || now.updatedAt !== editedAt) return !!content;
  if (content) {
    setState({ docs: { ...state.docs, [id]: { ...entry, content, status: 'ready', unreadable: undefined } } });
  } else if (now?.status !== 'ready') {
    setState({ docs: { ...state.docs, [id]: { ...entry, content: EMPTY_DOC, status: 'missing', unreadable: problem } } });
  }
  return !!content;
}

// ---------- actions ----------

export const documentActions = {
  /** Creates a document. On desktop it's saved straight away as a file in its project's or the default folder. */
  async createDoc(
    title = 'Untitled document', content: JSONContent = EMPTY_DOC, wordCount = 0, projectId: string | null = null,
  ): Promise<string> {
    const now = Date.now();
    await contentStoreTried();
    const doc: WritingDoc = {
      id: newId(), title, content, wordCount, createdAt: now, updatedAt: now, status: 'ready', projectId,
      ...(contentStore() && { contentStore: 'idb' as const }),
    };
    if (desktop) {
      doc.filePath = await desktop.createDoc(await saveDir(projectId), title, serializeDoc(doc));
      doc.autoNamed = true;
    }
    // A desktop file has just been written. A browser document's text is yet to be.
    putDoc(doc, {}, { saveFile: !desktop });
    updateSettings({ lastEditedId: doc.id });
    return doc.id;
  },

  /** Creates a document from an imported file and credits its words to today. */
  async importDoc(title: string, content: JSONContent, wordCount: number, projectId: string | null = null): Promise<string> {
    const id = await documentActions.createDoc(title, content, wordCount, projectId);
    setState({ daily: addToToday(wordCount), docLog: logWords(state.docs[id], wordCount) });
    return id;
  },

  /**
   * Saves editor content, and adds `credit` (words gained or lost since the last save, as worked
   * out by CreditTracker) to today's tally, never taking it below zero. It counts at once, and is
   * written to storage once the text has been. If the save fails, that waits for one that works.
   */
  saveContent(id: string, content: JSONContent, wordCount: number, credit: number) {
    const doc = state.docs[id];
    if (!doc) return;
    // Counted at once in what's shown, and written to storage once the text is.
    const day = todayKey();
    const today = state.daily[day] ?? 0;
    const applied = credit < 0 ? Math.max(credit, -Math.max(0, today)) : credit;
    if (applied) {
      owed.set(id, [...(owed.get(id) ?? []), { day, credit: applied }]);
      const entry = state.docLog[id] ?? { projectId: doc.projectId ?? null, days: {} };
      setState({
        daily: { ...state.daily, [day]: today + applied },
        docLog: { ...state.docLog, [id]: { ...entry, days: { ...entry.days, [day]: (entry.days[day] ?? 0) + applied } } },
      });
    }
    putDoc({ ...doc, content, wordCount, updatedAt: Date.now() });
    // In the browser the text is stored by now. On the desktop it's the file save that settles it.
    if (!doc.filePath && getSaveState(id) === 'saved') settleCredit(id);
    if (state.settings.lastEditedId !== id) updateSettings({ lastEditedId: id });
  },

  setSceneMarker(id: string, sceneMarker: string) {
    updateDoc(id, { sceneMarker: sceneMarker.trim() || undefined });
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
      }).catch((e) => reportProblem('file', id, `Couldn't rename the file: ${errorText(e)}`));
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

  /** Desktop: opens document files, adding them to the list. Returns the opened documents' ids. */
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
          reportProblem('history', id, `Saved "${doc.title}", but couldn't copy its version history: ${errorText(e)}`);
        });
      }
      return path;
    });
    if (!filePath) return null;
    assignProject(id, projectForPath(filePath), { filePath, autoNamed: false, status: 'ready', revision: undefined });
    updateSettings({ lastDir: dirName(filePath) });
    return filePath;
  },

  /** Desktop: reads the file of a document that couldn't be read, in case it can be now. */
  async reopenDoc(id: string) {
    const path = state.docs[id]?.filePath;
    if (!path) return;
    const editedAt = state.docs[id]?.updatedAt;
    const file = await readDocFile(path);
    if (state.docs[id]?.updatedAt === editedAt) assignProject(id, projectForPath(path), readFromFile(file));
  },

  /**
   * Browser: picks up the latest stored copy of a document, which another tab may have just
   * saved, or tries again to read one that couldn't be. Waits until it has.
   */
  async refreshDoc(id: string) {
    if (desktop) return;
    const entry = readDocEntry(DOC_PREFIX + id);
    if (!entry) return;
    if (entry.contentStore !== 'idb') {
      setState({ docs: { ...state.docs, [id]: entry } });
      return;
    }
    await loadContent(id, entry);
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

  markOpened(id: string) {
    if (state.settings.lastEditedId !== id) updateSettings({ lastEditedId: id });
  },
};

/** Desktop: the folder new documents will be saved in (for display). */
export const resolveSaveDir = () => (desktop ? saveDir() : Promise.resolve(null));
