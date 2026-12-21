/**
 * The app's state in memory: its shape, its defaults, and how it changes. Nothing here
 * reads or writes storage. See persistence.ts for that, and index.ts for the actions.
 */
import type { JSONContent } from '@tiptap/core';
import { useStore } from '../createStore';
import { DEFAULT_SPRINT_MINUTES } from '../sprint';
import type { CustomFormat } from '../customFormat';
import type { DayKey, MonthKey } from '../dates';
import type { SpellLanguage } from '../desktop';

/**
 * Where a document's content is:
 * - web app: in IndexedDB (`contentStore` is 'idb'), with only the list entry in localStorage, and
 *   read at startup ('loading'). Where the browser has no IndexedDB it's in localStorage with
 *   everything else, and the status is always 'ready'.
 * - desktop app: in its own file at `filePath`. localStorage keeps only the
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
  /** Desktop only: the file holding this document. */
  filePath?: string;
  /** Web app only: the text is in IndexedDB, not in this document's localStorage entry. */
  contentStore?: 'idb';
  /**
   * Desktop only: what the file said when the app last read or wrote it (see revisionOf in
   * electron/files.mjs). A save gives it back, so a change made by something else isn't overwritten unawares.
   */
  revision?: string;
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
   * On the desktop it's also in the file and its history folder, so a folder
   * left by some other document of the same name is never mistaken for this one's.
   */
  historyId?: string;
}

/**
 * A group of documents with its own name, description and goals.
 * On the desktop it's a folder (`dirPath`) holding project.json and the
 * project's document files. In the browser it's a record in localStorage.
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
  /** Desktop only: the dictionary to spell check with; null means the computer's language. */
  spellLanguage: SpellLanguage | null;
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
  /** What has gone wrong, for the writer. See problems.ts. */
  problems: Problem[];
  /** The browser hasn't agreed to keep this site's data, and the writer hasn't closed the warning. */
  storageAtRisk: boolean;
  /** What couldn't be read from storage and was set aside, in words, for the writer. */
  recoveredData: string[];
  /** Desktop: what happened to files that something else changed, in words, for the writer. */
  fileNotices: string[];
}

/** What part of the app a problem came from. */
export type ProblemSource = 'save' | 'browser-storage' | 'file' | 'project' | 'history' | 'recovery';

export interface Problem {
  /** One problem per id: the source, and which of its things (a document's id, say) it is about. */
  id: string;
  source: ProblemSource;
  message: string;
}

export const DEFAULT_GOAL = 50000;

export const DEFAULT_SETTINGS: Settings = {
  goals: {}, countSince: null, lastEditedId: null, weekStartsOn: 0, defaultSaveDir: null, lastDir: null, theme: null,
  customFormats: [],
  chatTipHidden: false,
  storageWarningHidden: false,
  splitRatio: 0.5,
  splitSide: 'right',
  typewriterMode: false,
  sprintMinutes: DEFAULT_SPRINT_MINUTES,
  spellLanguage: null,
};

/**
 * The state until initStore() reads storage: no documents, default settings. Importing
 * the store therefore has no side effects, and a test that never starts it sees this.
 */
const emptyState = (): AppState => ({
  docs: {}, projects: {}, docLog: {}, daily: {}, settings: DEFAULT_SETTINGS,
  problems: [], storageAtRisk: false, recoveredData: [], fileNotices: [],
});

/**
 * The current state. Modules in the store read it directly (an ES module export is a live
 * binding, so they always see the latest), and only setState changes it. Code outside the
 * store uses getState() or useAppStore().
 */
export let state: AppState = emptyState();
const listeners = new Set<() => void>();

export function setState(next: Partial<AppState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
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

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
