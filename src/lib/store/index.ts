/**
 * The app's store: its state, and the actions that change it and save it. This file starts
 * the store and puts the actions together, and the rest is in the modules beside it:
 * - state.ts: the state's shape, defaults and subscriptions
 * - persistence.ts: localStorage, and asking the browser to keep this site's data
 * - fileQueue.ts: the desktop file queue, and whether each document is saved
 * - documents.ts, versions.ts, projects.ts, compose.ts, settings.ts: their actions
 * - history.ts: where version history is kept
 * Nothing happens on import: main.tsx calls initStore().
 */
import { desktop, parseProject, serializeDoc, serializeProject } from '../desktop';
import { errorText, setState, state } from './state';
import { reportProblem } from './problems';
import { getSaveState } from './fileQueue';
import {
  DAILY_KEY, DOC_LOG_KEY, DOC_PREFIX, load, loadSettings, PROJECT_PREFIX, readDaily, readDocEntry, readDocLog, readProjectEntry,
  SETTINGS_KEY, startReporting,
} from './persistence';
import {
  addDocFromFile, assignProject, documentActions, loadContent, projectForPath, putDoc, readDocFile, readFromFile, samePath, saveDir, updateDoc,
} from './documents';
import { contentStore, startContentStore } from './content';
import { versionActions } from './versions';
import { projectActions, updateProject } from './projects';
import { composeActions } from './compose';
import { applyTheme, settingsActions } from './settings';

export {
  clampSplit, DEFAULT_GOAL, getState, newId, SPLIT_MAX, SPLIT_MIN, useAppStore,
  type AppState, type DocLog, type DocStatus, type Project, type SaveState, type Settings, type SplitSide, type Theme, type WritingDoc,
} from './state';
export { getSaveState, registerFlusher, saveEverything, useSaveState } from './fileQueue';
export { canDismiss as canDismissProblem } from './problems';
export { resolveSaveDir } from './documents';
export { projectDaily, projectGoalFor } from './projects';
export { goalFor } from './settings';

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
        reportProblem('file', doc.id, `Couldn't move "${doc.title}" into a file: ${errorText(e)}`);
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
 * Browser startup: reads each document's text from IndexedDB, and moves the text of documents
 * stored the old way, in localStorage, into it. Nothing is deleted before the new copy has been
 * read back: a document's text leaves its localStorage entry only then.
 */
async function initBrowser() {
  const works = await startContentStore();
  // Where it doesn't, these are marked as unreadable and left as they are, rather than seeming to be empty.
  await Promise.all(Object.values(state.docs).filter((d) => d.contentStore === 'idb' && d.status === 'loading').map((d) => loadContent(d.id, d)));
  if (works) await migrateToIndexedDb(); // Otherwise the text stays in localStorage, as it always was.
}

async function migrateToIndexedDb() {
  const text = contentStore();
  if (!text) return;
  for (const id of Object.keys(state.docs)) {
    // Again if the writer types while it's being copied, as they've changed what must be copied.
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = state.docs[id];
      if (!doc || doc.contentStore || doc.filePath || doc.status !== 'ready') break;
      const { content, updatedAt } = doc;
      try {
        await text.put(id, content);
        if (JSON.stringify(await text.get(id)) !== JSON.stringify(content)) throw new Error('It did not read back the same.');
      } catch {
        break; // It stays where it is, and is tried again the next time the app starts.
      }
      if (state.docs[id]?.updatedAt !== updatedAt) continue;
      putDoc({ ...state.docs[id], contentStore: 'idb' }, {}, { saveFile: false });
      break;
    }
  }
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
    const { [id]: old, ...docs } = state.docs;
    const doc = readDocEntry(key);
    // The text may be in IndexedDB, where nothing says it's changed. What this tab has stays until it's read.
    const merged = doc && old && doc.contentStore === 'idb' ? { ...doc, content: old.content, status: old.status } : doc;
    setState({ docs: merged ? { ...state.docs, [id]: merged } : docs });
    if (merged?.contentStore === 'idb' && getSaveState(id) === 'saved') void loadContent(id, merged);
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
  else {
    window.addEventListener('storage', onOtherTabChange);
    void initBrowser();
  }
}

// ---------- actions ----------

export const actions = {
  ...documentActions,
  ...versionActions,
  ...projectActions,
  ...composeActions,
  ...settingsActions,
};
