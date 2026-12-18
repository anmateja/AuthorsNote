import { describe, expect, it } from 'vitest';
import { metricsFileName, parseMetrics, planMerge, serializeMetrics } from './metricsData';

const file = (data: object) => JSON.stringify({ format: 'authorsnote-data', version: 1, daily: {}, goals: {}, ...data });

describe('serializeMetrics / parseMetrics', () => {
  it('round-trips, leaving out empty days', () => {
    const text = serializeMetrics({ daily: { '2026-11-01': 10, '2026-11-02': 0 }, goals: { '2026-11': 500 } });
    expect(parseMetrics(text)).toEqual({ daily: { '2026-11-01': 10 }, goals: { '2026-11': 500 }, skipped: 0 });
  });

  it.each([
    ['not json at all', "isn't valid JSON"],
    ['{"format":"something-else"}', "isn't an AuthorsNote data file"],
    ['{"format":"authorsnote-data","version":2}', 'newer version'],
  ])('rejects %s', (text, message) => {
    expect(() => parseMetrics(text)).toThrow(message);
  });

  it('reads a file from before the rename', () => {
    const old = JSON.stringify({ format: 'nanowriter-data', version: 1, daily: { '2026-11-01': 4 }, goals: {} });
    expect(parseMetrics(old).daily).toEqual({ '2026-11-01': 4 });
    expect(JSON.parse(serializeMetrics({ daily: {}, goals: {} })).format).toBe('authorsnote-data');
  });

  it('skips invalid entries and counts them', () => {
    const parsed = parseMetrics(file({
      daily: { '2026-11-01': 10, yesterday: 5, '2026-11-02': -3, '2026-11-03': 'lots', '2026-11-04': 7.6 },
      goals: { '2026-11': 1000, Nov: 5 },
    }));
    expect(parsed.daily).toEqual({ '2026-11-01': 10, '2026-11-04': 8 });
    expect(parsed.goals).toEqual({ '2026-11': 1000 });
    expect(parsed.skipped).toBe(4);
  });
});

describe('planMerge keeps the larger number', () => {
  const current = { daily: { '2026-11-01': 1800, '2026-11-02': 500, '2026-11-03': 900 }, goals: { '2026-11': 50000 } };
  const incoming = {
    daily: { '2026-11-02': 1200, '2026-11-03': 400, '2026-11-04': 700 },
    goals: { '2026-11': 40000, '2026-12': 30000 },
  };

  it('per day', () => {
    expect(planMerge(current, incoming).merged.daily).toEqual({
      '2026-11-01': 1800, '2026-11-02': 1200, '2026-11-03': 900, '2026-11-04': 700,
    });
  });

  it('per month goal, filling in months that have none', () => {
    expect(planMerge(current, incoming).merged.goals).toEqual({ '2026-11': 50000, '2026-12': 30000 });
  });

  it('reports what will happen', () => {
    expect(planMerge(current, incoming)).toMatchObject({
      newDays: 1, raisedDays: 1, keptDays: 1, goalsChanged: 1, totalBefore: 3200, totalAfter: 4600,
      range: ['2026-11-02', '2026-11-04'],
    });
  });

  it('importing the same file twice changes nothing', () => {
    const once = planMerge(current, incoming).merged;
    const twice = planMerge(once, incoming);
    expect(twice.merged).toEqual(once);
    expect(twice.newDays + twice.raisedDays + twice.goalsChanged).toBe(0);
  });

  it('never changes its inputs', () => {
    const copy = JSON.parse(JSON.stringify(current));
    planMerge(current, incoming);
    expect(current).toEqual(copy);
  });

  it('handles an empty file', () => {
    expect(planMerge(current, { daily: {}, goals: {} }).range).toBeNull();
  });
});

describe('metricsFileName', () => {
  it('includes the date', () => {
    expect(metricsFileName(new Date(2026, 0, 5))).toBe('AuthorsNote data 2026-01-05.json');
  });
});
