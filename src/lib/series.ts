import type { DayDatum } from '../components/WordsChart';
import { addDays, fmtShort, fmtWeekday, toDayKey, todayKey, type DayKey } from './dates';

export function buildDays(
  daily: Record<DayKey, number>,
  start: Date,
  count: number,
  label: (d: Date) => string,
): DayDatum[] {
  const today = todayKey();
  return Array.from({ length: count }, (_, i) => {
    const d = addDays(start, i);
    const key = toDayKey(d);
    return {
      key,
      label: label(d),
      fullLabel: `${fmtWeekday(d)}, ${fmtShort(d)}`,
      words: daily[key] ?? 0,
      isToday: key === today,
      isFuture: key > today,
    };
  });
}

/** Sum of daily counts for keys in [from, to] inclusive. */
export function sumRange(daily: Record<DayKey, number>, from: DayKey, to: DayKey): number {
  let total = 0;
  for (const [key, n] of Object.entries(daily)) if (key >= from && key <= to) total += n;
  return total;
}
