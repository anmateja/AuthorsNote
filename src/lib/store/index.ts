/**
 * The app's store: its state, and the actions that change it and save it. The state's
 * shape and defaults are in state.ts, localStorage in persistence.ts, the desktop file
 * queue in fileQueue.ts, documents in documents.ts, and where version history is kept in
 * history.ts. Nothing happens on import: main.tsx calls initStore().
 */
import type { JSONContent } from '@tiptap/core';
import { clampMinutes } from '../sprint';
import { cleanCustomFormat, type CustomFormat } from '../customFormat';
import { toMonthKey, type DayKey, type MonthKey } from '../dates';
import { decodeSources, decodeWork, emptyWork, encodeSources, encodeWork, type ComposeSession, type ComposeSource, type ComposeSources, type ComposeWork } from '../compose';
import { desktop, dirName, parseProject, serializeDoc, serializeProject, type SpellLanguage } from '../desktop';
import {
  decodeSnapshot, describeChange, encodeSnapshot, hashContent, holdsContent, VERSION_SCHEMA, type Snapshot, type VersionKind, type VersionMeta,
} from '../versions';
import {
  nameBeforeRestoring, planRestore, projectVersionLabel, type PlanDoc, type ProjectVersion, type ProjectVersionEntry, type RestoreItem,
} from '../projectVersions';
import { putMakingRoom, thinRecoveryPoints } from '../versionStore';
import {
  clampSplit, DEFAULT_GOAL, errorText, newId, setState, state,
  type DocLog, type Project, type Settings, type SplitSide, type Theme, type WritingDoc,
} from './state';
import {
  DAILY_KEY, DOC_LOG_KEY, DOC_PREFIX, forgetSetAside, load, loadSettings, PROJECT_PREFIX, readDaily, readDocEntry, readDocLog,
  readProjectEntry, SETTINGS_KEY, startReporting, write,
} from './persistence';
import { enqueueFileTask } from './fileQueue';
import {
  addDocFromFile, assignProject, documentActions, forgetDoc, projectForPath, putDoc, readDocFile, readFromFile, samePath, saveDir,
  updateDoc, warnIfHistoryLeftBehind,
} from './documents';
import {
  canStoreVersions, deleteHistory, historyRef, keepForProjectVersions, projectRef, requireHistory, versions,
} from './history';
import { updateSettings } from './settings';

export {
  clampSplit, DEFAULT_GOAL, getState, newId, SPLIT_MAX, SPLIT_MIN, useAppStore,
  type AppState, type DocLog, type DocStatus, type Project, type SaveState, type Settings, type SplitSide, type Theme, type WritingDoc,
} from './state';
export { getSaveState, registerFlusher, saveEverything, useSaveState } from './fileQueue';

// ---------- projects ----------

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


let started = false;

/**
 * Starts the store: reads what's stored, applies the colour theme, and then either reads
 * the desktop app's files or listens for the browser app's other tabs. main.tsx calls it
 * once, before the app is drawn. Until then the state is empty and nothing is read.
 */
export function initStore() {
  if (started) return;
  started = true;
  setState(load());
  startReporting();
  applyTheme(state.settings.theme);
  if (desktop) void initDesktop();
  else window.addEventListener('storage', onOtherTabChange);
}

// ---------- version history ----------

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

export const actions = {
  ...documentActions,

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
    forgetSetAside();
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

  setSpellLanguage(spellLanguage: SpellLanguage | null) {
    updateSettings({ spellLanguage });
    void desktop?.setSpellLanguage(spellLanguage);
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
