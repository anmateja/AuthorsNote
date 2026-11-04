import { describe, expect, it } from 'vitest';
import { addDays, daysInMonth, fromDayKey, rangeKeys, startOfMonth, startOfWeek, toDayKey, toMonthKey } from './dates';
import { buildDays, sumRange } from './series';

describe('day keys', () => {
  it('uses the local calendar day and pads numbers', () => {
    expect(toDayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(toMonthKey(new Date(2026, 10, 30))).toBe('2026-11');
  });

  it('round-trips', () => {
    expect(toDayKey(fromDayKey('2026-11-04'))).toBe('2026-11-04');
  });
});

describe('date arithmetic', () => {
  it('crosses month and year ends', () => {
    expect(toDayKey(addDays(new Date(2026, 11, 31), 1))).toBe('2027-01-01');
    expect(toDayKey(addDays(new Date(2026, 2, 1), -1))).toBe('2026-02-28');
  });

  it('does not change the date passed in', () => {
    const d = new Date(2026, 0, 1);
    addDays(d, 5);
    expect(toDayKey(d)).toBe('2026-01-01');
  });

  it('knows month lengths, including leap years', () => {
    expect(daysInMonth(new Date(2026, 10, 15))).toBe(30);
    expect(daysInMonth(new Date(2024, 1, 1))).toBe(29);
    expect(daysInMonth(new Date(2026, 1, 1))).toBe(28);
  });

  it('finds the start of the month', () => {
    expect(toDayKey(startOfMonth(new Date(2026, 10, 30)))).toBe('2026-11-01');
  });

  it('finds the start of the week, for a Sunday or Monday start', () => {
    const wed = new Date(2026, 10, 4); // a Wednesday
    expect(toDayKey(startOfWeek(wed, 0))).toBe('2026-11-01');
    expect(toDayKey(startOfWeek(wed, 1))).toBe('2026-11-02');
    const sun = new Date(2026, 10, 1);
    expect(toDayKey(startOfWeek(sun, 0))).toBe('2026-11-01');
    expect(toDayKey(startOfWeek(sun, 1))).toBe('2026-10-26');
  });

  it('rangeKeys lists consecutive days', () => {
    expect(rangeKeys(new Date(2026, 9, 30), 3)).toEqual(['2026-10-30', '2026-10-31', '2026-11-01']);
  });
});

describe('sumRange', () => {
  const daily = { '2026-10-31': 100, '2026-11-01': 10, '2026-11-02': 20, '2026-11-03': 40 };

  it('includes both ends and nothing outside', () => {
    expect(sumRange(daily, '2026-11-01', '2026-11-02')).toBe(30);
  });

  it('is zero for an empty range', () => {
    expect(sumRange(daily, '2027-01-01', '2027-01-31')).toBe(0);
  });
});

describe('buildDays', () => {
  it('fills in days with no writing and flags today and the future', () => {
    const today = new Date();
    const days = buildDays({ [toDayKey(today)]: 5 }, addDays(today, -1), 3, (d) => String(d.getDate()));
    expect(days.map((d) => d.words)).toEqual([0, 5, 0]);
    expect(days.map((d) => d.isToday)).toEqual([false, true, false]);
    expect(days.map((d) => d.isFuture)).toEqual([false, false, true]);
  });
});
