/**
 * Where version history is kept, and what happens to it when a document goes. The actions
 * for saving and restoring versions are in index.ts.
 */
import { desktop } from '../desktop';
import {
  createDesktopStore, createIndexedDbStore, type HistoryRef, type ProjectRef, type VersionStore,
} from '../versionStore';
import { errorText, state, type WritingDoc } from './state';
import { reportProblem } from './problems';
import { enqueueFileTask } from './fileQueue';

let versionStore: VersionStore | null = null;

/** Opened on first use, so a browser without IndexedDB only loses version history, and only when asked for it. */
export function versions(): VersionStore {
  if (!versionStore) {
    if (desktop) versionStore = createDesktopStore(desktop);
    else if (typeof indexedDB !== 'undefined') versionStore = createIndexedDbStore(indexedDB);
    else throw new Error("This browser can't store version history.");
  }
  return versionStore;
}

export const canStoreVersions = () => !!desktop || typeof indexedDB !== 'undefined';

export const historyRef = (doc: WritingDoc): HistoryRef | null =>
  doc.historyId ? { historyId: doc.historyId, filePath: doc.filePath } : null;

export const projectRef = (id: string): ProjectRef => {
  const project = state.projects[id];
  if (!project) throw new Error('This project could not be found.');
  return { projectId: id, dirPath: project.dirPath };
};

/**
 * Copies out what project versions need of a document that's about to be deleted,
 * as its versions are going. The document is what matters, so a problem here
 * doesn't stop that: it's mentioned instead.
 */
export async function keepForProjectVersions(doc: WritingDoc | undefined, exceptProject?: string) {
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
    reportProblem('history', doc.id, `"${doc.title}" was deleted, but a project version that includes it may not be able to bring it back: ${errorText(e)}`);
  }
}

/** The history of a document that's in the list, for an action that can't go ahead without one. */
export function requireHistory(id: string): HistoryRef {
  const ref = state.docs[id] && historyRef(state.docs[id]);
  if (!ref) throw new Error('This version could not be found.');
  return ref;
}

/**
 * Takes a document's history along when it's deleted for good. The document is
 * what matters, so a problem here doesn't stop that. On the desktop the history
 * has already gone to the Recycle Bin with its file.
 */
export function deleteHistory(doc: WritingDoc | undefined) {
  const ref = doc && historyRef(doc);
  if (!ref || desktop) return;
  try {
    versions().removeHistory(ref).catch(() => {});
  } catch { /* no version storage here, so nothing to remove */ }
}
