/**
 * The desktop app's file queue, and whether each document's latest text has been saved.
 */
import { useSyncExternalStore } from 'react';
import { desktop, fileName, serializeDoc } from '../desktop';
import { errorText, setState, state, type SaveState } from './state';
import { reportProblem, resolveProblem } from './problems';
import { writeListEntry } from './persistence';
import { contentStore } from './content';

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

const savedListeners = new Set<(id: string) => void>();

/** Calls `listener` with a document's id each time all its text, as the store was given it, has reached its storage. */
export function onDocSaved(listener: (id: string) => void) {
  savedListeners.add(listener);
}

export function setSaveState(id: string, next: SaveState) {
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

export function enqueueFileTask<T>(task: () => Promise<T>): Promise<T> {
  const run = fileQueue.then(task);
  fileQueue = run.catch(() => {});
  return run;
}

export function scheduleFileSave(id: string) {
  // Desktop: the document's file. Browser: its text in IndexedDB, if the browser has it.
  if (!desktop && !contentStore()) return;
  setSaveState(id, 'saving');
  if (saveQueued.has(id)) return;
  saveQueued.add(id);
  // Another save queued while this one ran has the final say, as it has newer text.
  const finish = (result: SaveState) => {
    if (saveQueued.has(id)) return;
    setSaveState(id, result);
    if (result === 'saved') savedListeners.forEach((l) => l(id));
  };
  enqueueFileTask(async () => {
    saveQueued.delete(id);
    const doc = state.docs[id];
    if (!desktop) {
      if (doc?.contentStore === 'idb' && doc.status === 'ready') {
        // The text first, then the entry that points at it, so an entry never points at nothing.
        await contentStore()!.put(id, doc.content);
        const latest = state.docs[id];
        if (latest && !writeListEntry(latest)) throw new Error('Browser storage is full.');
        resolveProblem('save', id);
      }
    } else if (doc?.filePath && doc.status === 'ready') {
      const { revision, keptCopy } = await desktop!.writeDoc(doc.filePath, serializeDoc(doc), doc.revision);
      const now = state.docs[id];
      if (now) setState({ docs: { ...state.docs, [id]: { ...now, revision } } });
      resolveProblem('save', id);
      if (keptCopy) {
        setState({
          fileNotices: [...state.fileNotices, `"${doc.title}" was changed outside AuthorsNote while it was open. Your text is saved, and what the other change left in the file is kept as "${fileName(keptCopy)}", in the same folder`],
        });
      }
    }
    finish('saved');
  }).catch((e) => {
    finish('failed');
    reportProblem('save', id, `Couldn't save "${state.docs[id]?.title}": ${errorText(e)}`);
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
