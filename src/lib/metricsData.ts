import type { DayKey, MonthKey } from './dates';

/**
 * A metrics backup: daily word counts and monthly goals, as a .json file.
 * Used to back them up or move them between the browser and desktop apps.
 * Documents aren't included; they move as files (export/import or .an).
 */
export interface MetricsFile {
  format: 'authorsnote-data';
  version: 1;
  exportedAt: string;
  daily: Record<DayKey, number>;
  goals: Record<MonthKey, number>;
}

export interface Metrics {
  daily: Record<DayKey, number>;
  goals: Record<MonthKey, number>;
}

export function serializeMetrics(m: Metrics): string {
  const file: MetricsFile = {
    format: 'authorsnote-data',
    version: 1,
    exportedAt: new Date().toISOString(),
    // Days with no words carry no information, so leave them out.
    daily: Object.fromEntries(Object.entries(m.daily).filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b))),
    goals: Object.fromEntries(Object.entries(m.goals).sort(([a], [b]) => a.localeCompare(b))),
  };
  return JSON.stringify(file, null, 2);
}

export const metricsFileName = (date = new Date()) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `AuthorsNote data ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`;
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/** Reads a metrics backup. Entries that aren't valid are skipped and counted, not fatal. */
export function parseMetrics(text: string): Metrics & { skipped: number } {
  let data: Partial<MetricsFile>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file isn't an AuthorsNote data file (it isn't valid JSON).");
  }
  // A file made before the rename says 'nanowriter-data'.
  if (data?.format !== 'authorsnote-data' && (data?.format as string | undefined) !== 'nanowriter-data') {
    throw new Error("This file isn't an AuthorsNote data file. Use one made with Export data.");
  }
  if (data.version !== 1) {
    throw new Error('This data file was made by a newer version of AuthorsNote.');
  }
  let skipped = 0;
  const pick = (obj: unknown, keyRe: RegExp) => {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(obj && typeof obj === 'object' ? obj : {})) {
      if (keyRe.test(k) && isCount(v)) out[k] = Math.round(v);
      else skipped++;
    }
    return out;
  };
  return { daily: pick(data.daily, DAY_RE), goals: pick(data.goals, MONTH_RE), skipped };
}

export interface MergePlan {
  merged: Metrics;
  /** Days only in the file. */
  newDays: number;
  /** Days in both, where the file's count is larger and will be used. */
  raisedDays: number;
  /** Days in both, where this app's count is equal or larger and is kept. */
  keptDays: number;
  goalsChanged: number;
  /** Total words across all days, before and after. */
  totalBefore: number;
  totalAfter: number;
  range: [DayKey, DayKey] | null;
}

/** For every day (and month's goal) in either set, keep the larger number. Never double-counts. */
export function planMerge(current: Metrics, incoming: Metrics): MergePlan {
  const daily = { ...current.daily };
  let newDays = 0, raisedDays = 0, keptDays = 0;
  for (const [day, n] of Object.entries(incoming.daily)) {
    if (n <= 0) continue;
    const have = current.daily[day];
    if (have === undefined || have <= 0) {
      daily[day] = n;
      newDays++;
    } else if (n > have) {
      daily[day] = n;
      raisedDays++;
    } else {
      keptDays++;
    }
  }
  const goals = { ...current.goals };
  let goalsChanged = 0;
  for (const [month, goal] of Object.entries(incoming.goals)) {
    if (goals[month] === undefined || goal > goals[month]) {
      if (goals[month] !== goal) goalsChanged++;
      goals[month] = goal;
    }
  }
  const sum = (d: Record<string, number>) => Object.values(d).reduce((s, n) => s + Math.max(0, n), 0);
  const days = Object.keys(incoming.daily).filter((d) => incoming.daily[d] > 0).sort();
  return {
    merged: { daily, goals },
    newDays,
    raisedDays,
    keptDays,
    goalsChanged,
    totalBefore: sum(current.daily),
    totalAfter: sum(daily),
    range: days.length ? [days[0], days[days.length - 1]] : null,
  };
}
