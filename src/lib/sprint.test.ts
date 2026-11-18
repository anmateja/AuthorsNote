import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SPRINT_MINUTES, clampMinutes, elapsedMs, formatClock, getSprint, remainingMs, sprintActions, sprintWords, wordsPerMinute,
} from './sprint';

const MIN = 60_000;
const advance = (ms: number) => vi.advanceTimersByTime(ms);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-18T10:00:00')); });
afterEach(() => { sprintActions.dismiss(); vi.useRealTimers(); });

describe('clampMinutes', () => {
  it('keeps whole minutes in range', () => {
    expect(clampMinutes(25)).toBe(25);
    expect(clampMinutes('12')).toBe(12);
    expect(clampMinutes(7.6)).toBe(8);
    expect(clampMinutes(0)).toBe(1);
    expect(clampMinutes(-5)).toBe(1);
    expect(clampMinutes(1000)).toBe(180);
  });
  it('uses the default for anything that is not a number', () => {
    for (const v of ['', '  ', 'abc', NaN, Infinity, null, undefined, {}]) expect(clampMinutes(v)).toBe(DEFAULT_SPRINT_MINUTES);
  });
});

describe('formatClock', () => {
  it('shows minutes and seconds', () => {
    expect(formatClock(15 * MIN)).toBe('15:00');
    expect(formatClock(65_000)).toBe('1:05');
    expect(formatClock(9_000)).toBe('0:09');
  });
  it('rounds up, so it only reads 0:00 at the very end', () => {
    expect(formatClock(1)).toBe('0:01');
    expect(formatClock(999)).toBe('0:01');
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(-50)).toBe('0:00');
  });
  it('adds hours from an hour up', () => {
    expect(formatClock(60 * MIN)).toBe('1:00:00');
    expect(formatClock(90 * MIN + 5000)).toBe('1:30:05');
  });
});

describe('wordsPerMinute', () => {
  it('divides words by minutes used', () => {
    expect(wordsPerMinute(300, 15 * MIN)).toBe(20);
    expect(wordsPerMinute(100, 3 * MIN)).toBe(33);
  });
  it('says nothing before a minute has passed, or for a negative count', () => {
    expect(wordsPerMinute(50, 59_999)).toBeNull();
    expect(wordsPerMinute(-20, 2 * MIN)).toBe(0);
  });
});

describe('a sprint', () => {
  it('starts running with the full time left and no words', () => {
    sprintActions.start(10);
    const s = getSprint();
    expect(s.phase).toBe('running');
    expect(remainingMs(s)).toBe(10 * MIN);
    expect(sprintWords(s)).toBe(0);
  });

  it('counts down as time passes', () => {
    sprintActions.start(10);
    advance(4 * MIN + 30_000);
    expect(remainingMs(getSprint())).toBe(5 * MIN + 30_000);
    expect(elapsedMs(getSprint())).toBe(4 * MIN + 30_000);
  });

  it('adds the words recorded while it runs', () => {
    sprintActions.start(10);
    sprintActions.record(5);
    sprintActions.record(3);
    expect(sprintWords(getSprint())).toBe(8);
  });

  it('takes words back when they are deleted, but shows no less than zero', () => {
    sprintActions.start(10);
    sprintActions.record(4);
    sprintActions.record(-9);
    expect(getSprint().words).toBe(-5);
    expect(sprintWords(getSprint())).toBe(0);
    sprintActions.record(8); // writing again makes up for it
    expect(sprintWords(getSprint())).toBe(3);
  });

  it('ignores words when no sprint is running', () => {
    sprintActions.record(10);
    expect(getSprint().words).toBe(0);
    sprintActions.start(10);
    sprintActions.pause();
    sprintActions.record(10);
    expect(getSprint().words).toBe(0);
  });

  it('finishes by itself when the time is up, keeping the words', () => {
    sprintActions.start(5);
    sprintActions.record(120);
    advance(5 * MIN - 1);
    expect(getSprint().phase).toBe('running');
    advance(1);
    const s = getSprint();
    expect(s.phase).toBe('done');
    expect(s.endedEarly).toBe(false);
    expect(sprintWords(s)).toBe(120);
    expect(elapsedMs(s)).toBe(5 * MIN);
    expect(remainingMs(s)).toBe(0);
  });

  it('stops counting words once it is done', () => {
    sprintActions.start(1);
    advance(MIN);
    sprintActions.record(50);
    expect(getSprint().words).toBe(0);
  });

  it('can be ended early, with the time used so far', () => {
    sprintActions.start(10);
    sprintActions.record(40);
    advance(3 * MIN);
    sprintActions.end();
    const s = getSprint();
    expect(s.phase).toBe('done');
    expect(s.endedEarly).toBe(true);
    expect(elapsedMs(s)).toBe(3 * MIN);
    advance(20 * MIN);
    expect(elapsedMs(getSprint())).toBe(3 * MIN); // the clock stays put
  });

  describe('pausing', () => {
    it('stops the clock and keeps the time used', () => {
      sprintActions.start(10);
      advance(2 * MIN);
      sprintActions.pause();
      expect(getSprint().phase).toBe('paused');
      advance(30 * MIN);
      expect(remainingMs(getSprint())).toBe(8 * MIN);
      expect(getSprint().phase).toBe('paused'); // it did not run out in the meantime
    });

    it('carries on from where it stopped', () => {
      sprintActions.start(10);
      advance(2 * MIN);
      sprintActions.pause();
      advance(5 * MIN);
      sprintActions.resume();
      advance(7 * MIN + 59_000);
      expect(getSprint().phase).toBe('running');
      advance(1000);
      expect(getSprint().phase).toBe('done');
    });

    it('can be ended while paused', () => {
      sprintActions.start(10);
      advance(MIN);
      sprintActions.pause();
      sprintActions.end();
      expect(getSprint().phase).toBe('done');
      expect(elapsedMs(getSprint())).toBe(MIN);
    });

    it('does nothing when there is nothing to pause or resume', () => {
      sprintActions.pause();
      sprintActions.resume();
      expect(getSprint().phase).toBe('idle');
    });
  });

  it('cannot be started while one is going, so the first one is not lost', () => {
    sprintActions.start(10);
    sprintActions.record(7);
    sprintActions.start(30);
    expect(remainingMs(getSprint())).toBe(10 * MIN);
    expect(getSprint().words).toBe(7);
  });

  it('starts fresh after a finished one', () => {
    sprintActions.start(1);
    sprintActions.record(9);
    advance(MIN);
    sprintActions.start(2);
    expect(getSprint().phase).toBe('running');
    expect(getSprint().words).toBe(0);
    expect(remainingMs(getSprint())).toBe(2 * MIN);
  });

  it('dismiss clears it, and stops it finishing later', () => {
    sprintActions.start(1);
    sprintActions.dismiss();
    expect(getSprint().phase).toBe('idle');
    advance(5 * MIN);
    expect(getSprint().phase).toBe('idle');
  });

  it('clamps the length', () => {
    sprintActions.start(9999);
    expect(remainingMs(getSprint())).toBe(180 * MIN);
  });
});
