import { useSyncExternalStore } from 'react';
import type { JSONContent } from '@tiptap/core';
import { EMPTY_DOC } from './extensions';
import { todayKey, toMonthKey, type DayKey, type MonthKey } from './dates';

export interface WritingDoc {
  id: string;
  title: string;
  content: JSONContent;
  wordCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface Settings {
  /** Word goal per month, keyed "YYYY-MM". Missing months default to DEFAULT_GOAL. */
  goals: Record<MonthKey, number>;
  /** Start date for the "total since" figure; null means the 1st of the current month. */
  countSince: DayKey | null;
  lastEditedId: string | null;
  weekStartsOn: 0 | 1;
}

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

const DEFAULT_SETTINGS: Settings = { goals: {}, countSince: null, lastEditedId: null, weekStartsOn: 0 };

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
      if (doc?.id) docs[doc.id] = doc;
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

function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    if (state.storageError) setState({ storageError: null });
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

function putDoc(doc: WritingDoc, extra: Partial<AppState> = {}) {
  write(DOC_PREFIX + doc.id, doc);
  setState({ docs: { ...state.docs, [doc.id]: doc }, ...extra });
}

function updateSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch };
  write(SETTINGS_KEY, settings);
  setState({ settings });
}

export const actions = {
  createDoc(title = 'Untitled document', content: JSONContent = EMPTY_DOC, wordCount = 0): string {
    const now = Date.now();
    const doc: WritingDoc = { id: newId(), title, content, wordCount, createdAt: now, updatedAt: now };
    putDoc(doc);
    updateSettings({ lastEditedId: doc.id });
    return doc.id;
  },

  /** Creates a document from an imported file and credits its words to today. */
  importDoc(title: string, content: JSONContent, wordCount: number): string {
    const id = actions.createDoc(title, content, wordCount);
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

  renameDoc(id: string, title: string) {
    const doc = state.docs[id];
    if (doc) putDoc({ ...doc, title, updatedAt: Date.now() });
  },

  deleteDoc(id: string) {
    const docs = { ...state.docs };
    delete docs[id];
    write(DOC_PREFIX + id, null);
    setState({ docs });
    if (state.settings.lastEditedId === id) updateSettings({ lastEditedId: null });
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
};

export const goalFor = (s: Settings, month: MonthKey = toMonthKey(new Date())) =>
  s.goals[month] ?? DEFAULT_GOAL;
