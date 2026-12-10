/**
 * Version history: saving, listing and restoring a document's versions, and project
 * versions, which mark a whole project at once. Where history is kept is in history.ts.
 */
// One action calls another through `actions`, the object everyone else calls, rather
// than through versionActions: replacing one there (as tests do, to make it fail) then
// affects the actions that use it. index.ts imports this module before `actions` exists,
// which is fine, as `actions` is only used once an action runs.
import type { JSONContent } from '@tiptap/core';
import { desktop } from '../desktop';
import {
  decodeSnapshot, describeChange, encodeSnapshot, hashContent, holdsContent, VERSION_SCHEMA, type Snapshot, type VersionKind, type VersionMeta,
} from '../versions';
import {
  nameBeforeRestoring, planRestore, projectVersionLabel, type PlanDoc, type ProjectVersion, type ProjectVersionEntry, type RestoreItem,
} from '../projectVersions';
import { putMakingRoom, thinRecoveryPoints } from '../versionStore';
import { errorText, newId, setState, state, type WritingDoc } from './state';
import { enqueueFileTask } from './fileQueue';
import { putDoc, updateDoc } from './documents';
import { canStoreVersions, historyRef, projectRef, requireHistory, versions } from './history';
import { actions } from './index';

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

/** A failed recovery point gets one mention until one succeeds again, as they're saved without being asked for. */
let warnedAboutRecovery = false;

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
  return enqueueFileTask(async () => {
    const { checkFitsEditor } = await import('../contentCheck');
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

// ---------- actions ----------

export const versionActions = {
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
};
