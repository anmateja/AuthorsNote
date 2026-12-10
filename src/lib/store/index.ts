/**
 * The app's store: its state, and the actions that change it and save it. The state's
 * shape and defaults are in state.ts, localStorage in persistence.ts, the desktop file
 * queue in fileQueue.ts, documents in documents.ts, versions in versions.ts, projects in
 * projects.ts, and where version history is kept in history.ts. Nothing happens on
 * import: main.tsx calls initStore().
 */
import { clampMinutes } from '../sprint';
import { cleanCustomFormat, type CustomFormat } from '../customFormat';
import { toMonthKey, type DayKey, type MonthKey } from '../dates';
import { decodeSources, decodeWork, emptyWork, encodeSources, encodeWork, type ComposeSession, type ComposeSource, type ComposeSources, type ComposeWork } from '../compose';
import { desktop, parseProject, serializeDoc, serializeProject, type SpellLanguage } from '../desktop';
import { VERSION_SCHEMA } from '../versions';
import {
  clampSplit, DEFAULT_GOAL, errorText, newId, setState, state,
  type Settings, type SplitSide, type Theme,
} from './state';
import {
  DAILY_KEY, DOC_LOG_KEY, DOC_PREFIX, forgetSetAside, load, loadSettings, PROJECT_PREFIX, readDaily, readDocEntry, readDocLog,
  readProjectEntry, SETTINGS_KEY, startReporting, write,
} from './persistence';
import { enqueueFileTask } from './fileQueue';
import {
  addDocFromFile, assignProject, documentActions, projectForPath, readDocFile, readFromFile, samePath, saveDir, updateDoc,
} from './documents';
import { historyRef, requireHistory, versions } from './history';
import { updateSettings } from './settings';
import { askToKeepData, requestPersistentStorage, versionActions } from './versions';
import { projectActions, updateProject } from './projects';

export {
  clampSplit, DEFAULT_GOAL, getState, newId, SPLIT_MAX, SPLIT_MIN, useAppStore,
  type AppState, type DocLog, type DocStatus, type Project, type SaveState, type Settings, type SplitSide, type Theme, type WritingDoc,
} from './state';
export { getSaveState, registerFlusher, saveEverything, useSaveState } from './fileQueue';
export { projectDaily, projectGoalFor } from './projects';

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

// ---------- actions ----------

export const actions = {
  ...documentActions,
  ...versionActions,
  ...projectActions,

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
