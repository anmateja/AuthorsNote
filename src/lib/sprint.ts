import { useSyncExternalStore } from 'react';

/**
 * Word sprints: a countdown, and the words written while it runs. The count
 * comes from the same credit as "written today", so deleting takes words back
 * and a "keep credit" deletion doesn't. It's kept in memory, so it carries on
 * while moving between pages, but a reload ends it.
 */

export const SPRINT_PRESETS = [10, 15, 20, 30, 45, 60] as const;
export const SPRINT_MIN = 1;
export const SPRINT_MAX = 180;
export const DEFAULT_SPRINT_MINUTES = 15;

/** A whole number of minutes from SPRINT_MIN to SPRINT_MAX; anything else becomes the default. */
export function clampMinutes(value: unknown): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULT_SPRINT_MINUTES;
  return Math.min(SPRINT_MAX, Math.max(SPRINT_MIN, Math.round(n)));
}

export type SprintPhase = 'idle' | 'running' | 'paused' | 'done';

export interface Sprint {
  phase: SprintPhase;
  /** The length it was set for. */
  durationMs: number;
  /** Time used before the current run started, so pausing keeps what's gone. */
  elapsedMs: number;
  /** When the current run started; only while running. */
  startedAt: number | null;
  /** Net words credited since the start; can dip below zero while deleting. */
  words: number;
  /** Done because it was ended, not because the time ran out. */
  endedEarly: boolean;
}

const IDLE: Sprint = { phase: 'idle', durationMs: 0, elapsedMs: 0, startedAt: null, words: 0, endedEarly: false };

let sprint: Sprint = IDLE;
let finishTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: Sprint) {
  sprint = next;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

export const getSprint = () => sprint;
export const useSprint = () => useSyncExternalStore(subscribe, getSprint);

/** Time used so far. */
export const elapsedMs = (s: Sprint, now = Date.now()) =>
  Math.min(s.durationMs, s.elapsedMs + (s.phase === 'running' && s.startedAt !== null ? Math.max(0, now - s.startedAt) : 0));

/** Time left, never below zero. */
export const remainingMs = (s: Sprint, now = Date.now()) => Math.max(0, s.durationMs - elapsedMs(s, now));

/** Words written, shown as zero rather than negative. */
export const sprintWords = (s: Sprint) => Math.max(0, s.words);

/** Words per minute over the time used, as a whole number; null before there's a minute's worth to judge by. */
export function wordsPerMinute(words: number, ms: number): number | null {
  if (ms < 60_000) return null;
  return Math.round(Math.max(0, words) / (ms / 60_000));
}

/** "14:05", or "1:05:00" for an hour or more. Rounds up, so it reads 0:01 until the very end. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

function schedule() {
  clearTimeout(finishTimer);
  finishTimer = undefined;
  if (sprint.phase !== 'running') return;
  finishTimer = setTimeout(() => finish(false), remainingMs(sprint));
}

function finish(endedEarly: boolean) {
  clearTimeout(finishTimer);
  finishTimer = undefined;
  if (sprint.phase !== 'running' && sprint.phase !== 'paused') return;
  set({ ...sprint, phase: 'done', elapsedMs: elapsedMs(sprint), startedAt: null, endedEarly });
}

export const sprintActions = {
  /** Starts a sprint of this many minutes, replacing one that has finished. */
  start(minutes: number) {
    if (sprint.phase === 'running' || sprint.phase === 'paused') return;
    set({ ...IDLE, phase: 'running', durationMs: clampMinutes(minutes) * 60_000, startedAt: Date.now() });
    schedule();
  },

  pause() {
    if (sprint.phase !== 'running') return;
    set({ ...sprint, phase: 'paused', elapsedMs: elapsedMs(sprint), startedAt: null });
    schedule();
  },

  resume() {
    if (sprint.phase !== 'paused') return;
    set({ ...sprint, phase: 'running', startedAt: Date.now() });
    schedule();
  },

  /** Ends it now and shows what was written. */
  end() {
    finish(true);
  },

  /** Closes the result, or cancels without one. */
  dismiss() {
    clearTimeout(finishTimer);
    finishTimer = undefined;
    set(IDLE);
  },

  /** Adds words credited by an edit. Only counts while the clock is running. */
  record(delta: number) {
    if (sprint.phase !== 'running' || !delta) return;
    set({ ...sprint, words: sprint.words + delta });
  },
};
