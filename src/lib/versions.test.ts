import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import {
  bytesLabel, decodeSnapshot, describeChange, encodeSnapshot, isLargeDeletion, nameInUse, recoveryPointsToThin,
  searchVersions, TOMBSTONE_MS, toTombstone, VERSION_SCHEMA, versionLabel, withoutExpired, wordDeltaLabel, type VersionMeta,
} from './versions';

const p = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const h = (text: string): JSONContent => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

const meta = (over: Partial<VersionMeta> = {}): VersionMeta => ({
  schemaVersion: VERSION_SCHEMA, id: 'a', historyId: 'h', kind: 'saved', name: '', note: '', title: 'T', wordCount: 0,
  wordDelta: null, location: null, excerpt: '', excerptRemoved: false, createdAt: 1000, updatedAt: 1000, ...over,
});

const gzip = (text: string) => new Uint8Array(gzipSync(text));

describe('snapshots', () => {
  it('come back exactly as they went in', async () => {
    const content = doc(h('Chapter 1'), p('Ünïcödé text, “quoted” — and ❄ too.'));
    const snapshot = await decodeSnapshot(await encodeSnapshot('My title', content));
    expect(snapshot).toEqual({ schemaVersion: VERSION_SCHEMA, title: 'My title', content });
  });

  it('are compressed', async () => {
    const content = doc(...Array.from({ length: 200 }, () => p('The ferry had already left when Ana reached the dock.')));
    const bytes = await encodeSnapshot('T', content);
    expect(bytes.length).toBeLessThan(JSON.stringify(content).length / 4);
  });

  it('refuse data that is damaged', async () => {
    const bytes = await encodeSnapshot('T', doc(p('text')));
    await expect(decodeSnapshot(bytes.slice(0, 10))).rejects.toThrow();
    await expect(decodeSnapshot(new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });

  it("refuse data that isn't a document", async () => {
    await expect(decodeSnapshot(gzip('{"schemaVersion":1,"content":{"type":"nope"}}'))).rejects.toThrow("isn't readable");
  });

  it('say so when a newer copy of the app made them', async () => {
    const newer = JSON.stringify({ schemaVersion: VERSION_SCHEMA + 1, title: 'T', content: doc() });
    await expect(decodeSnapshot(gzip(newer))).rejects.toThrow('newer copy');
  });
});

describe('describing a change, so an entry can be recognised', () => {
  it('with no earlier version, shows how the document opens', () => {
    expect(describeChange(null, doc(p('Once upon a time')))).toEqual({ location: null, excerpt: 'Once upon a time', excerptRemoved: false });
  });

  it('shows the first changed paragraph and the heading before it', () => {
    const before = doc(h('Chapter 1'), p('Same'), h('Chapter 2'), p('Old words'), p('End'));
    const after = doc(h('Chapter 1'), p('Same'), h('Chapter 2'), p('New words'), p('End'));
    expect(describeChange(before, after)).toEqual({ location: 'Chapter 2', excerpt: 'New words', excerptRemoved: false });
  });

  it('shows what was removed, when nothing took its place', () => {
    const before = doc(h('Chapter 1'), p('Keep'), p('Cut this scene'), p('End'));
    const after = doc(h('Chapter 1'), p('Keep'), p('End'));
    expect(describeChange(before, after)).toEqual({ location: 'Chapter 1', excerpt: 'Cut this scene', excerptRemoved: true });
  });

  it('copes with a paragraph added in the middle of identical ones', () => {
    expect(describeChange(doc(p('a'), p('a')), doc(p('a'), p('new'), p('a'))).excerpt).toBe('new');
  });

  it('skips empty paragraphs to find the words', () => {
    expect(describeChange(doc(p('a')), doc(p('a'), { type: 'paragraph' }, p('b'))).excerpt).toBe('b');
  });

  it('has nothing to say when only the layout changed', () => {
    const content = doc(p('a'));
    expect(describeChange(content, { ...content, attrs: { format: 'book' } })).toEqual({ location: null, excerpt: '', excerptRemoved: false });
  });

  it('cuts a long excerpt at a word', () => {
    const { excerpt } = describeChange(null, doc(p('word '.repeat(50))));
    expect(excerpt.length).toBeLessThanOrEqual(91);
    expect(excerpt).toMatch(/word…$/);
  });

  it('reads words inside lists and chats, with spaces between them', () => {
    const list = { type: 'bulletList', content: [
      { type: 'listItem', content: [p('first')] }, { type: 'listItem', content: [p('second')] },
    ] };
    expect(describeChange(null, doc(list)).excerpt).toBe('first second');
  });
});

describe('deleted versions', () => {
  it('leave a tombstone, which is kept for 30 days', () => {
    const stone = toTombstone(meta(), 5000);
    expect(stone).toMatchObject({ deletedAt: 5000, updatedAt: 5000 });
    expect(withoutExpired([stone, meta({ id: 'b' })], 5000 + TOMBSTONE_MS - 1)).toHaveLength(2);
    expect(withoutExpired([stone, meta({ id: 'b' })], 5000 + TOMBSTONE_MS).map((v) => v.id)).toEqual(['b']);
  });
});

describe('names', () => {
  it('may repeat, and a repeat among saved versions is noticed', () => {
    const versions = [meta({ name: 'John' }), meta({ id: 'b', kind: 'recovery', name: 'Before restoring' })];
    expect(nameInUse(versions, ' john ')).toBe(true);
    expect(nameInUse(versions, 'Before restoring')).toBe(false);
    expect(nameInUse(versions, '')).toBe(false);
  });

  it('fall back to the date when there is none', () => {
    expect(versionLabel({ name: 'Draft 1', createdAt: 0 })).toBe('Draft 1');
    expect(versionLabel({ name: '  ', createdAt: Date.UTC(2026, 11, 8, 12) })).toContain('2026');
  });

  it('can be searched, along with notes', () => {
    const versions = [meta({ id: 'a', name: 'Draft 1' }), meta({ id: 'b', note: 'before the DRAFT rewrite' }), meta({ id: 'c', name: 'Other' })];
    expect(searchVersions(versions, 'draft').map((v) => v.id)).toEqual(['a', 'b']);
    expect(searchVersions(versions, '  ')).toHaveLength(3);
  });
});

describe('word changes', () => {
  it('read clearly in either direction', () => {
    expect(wordDeltaLabel(null)).toBe('');
    expect(wordDeltaLabel(0)).toBe('+0');
    expect(wordDeltaLabel(1204)).toBe(`+${(1204).toLocaleString()}`);
    expect(wordDeltaLabel(-30)).toBe('−30');
  });
});

describe('a large deletion', () => {
  it.each([
    // words before, words after, is it large?
    [10_000, 9_501, false], // 499 removed: under the 500 that's enough in a long document
    [10_000, 9_500, true],
    [2_000, 1_601, false], // 399 removed: under 20%
    [2_000, 1_600, true],
    [400, 301, false], // 99 removed: 20% would be 80, but it's never under 100
    [400, 300, true],
    [100, 1, false],
    [100, 0, true],
    [50, 0, false], // the whole of a short draft
  ])('from %i to %i words: %s', (before, after, large) => {
    expect(isLargeDeletion(before, after)).toBe(large);
  });

  it("doesn't count adding words", () => {
    expect(isLargeDeletion(100, 900)).toBe(false);
  });
});

describe('thinning recovery points', () => {
  const NOW = new Date(2026, 11, 20, 12).getTime();
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const point = (id: string, age: number, over: Partial<VersionMeta> = {}) =>
    meta({ id, kind: 'recovery', createdAt: NOW - age, ...over });
  const thinned = (...versions: VersionMeta[]) => recoveryPointsToThin(versions, NOW).map((v) => v.id).sort();

  it('never includes a saved version, however old', () => {
    expect(thinned(meta({ id: 'saved', createdAt: NOW - 1000 * DAY }))).toEqual([]);
  });

  it('keeps everything from the last day, up to 20', () => {
    const recent = Array.from({ length: 22 }, (_, i) => point(`p${i}`, i * HOUR));
    expect(thinned(...recent.slice(0, 20))).toEqual([]);
    expect(thinned(...recent)).toEqual(['p20', 'p21']);
  });

  it('keeps the newest of each day until 30 days', () => {
    expect(thinned(point('newer', 3 * DAY), point('older', 3 * DAY + HOUR), point('other day', 4 * DAY))).toEqual(['older']);
  });

  it('keeps the newest of each week until 12 weeks', () => {
    // 7 days apart at most one per week, wherever the weeks happen to start.
    const weekly = [40, 47, 54].map((days) => point(`w${days}`, days * DAY));
    expect(thinned(...weekly)).toEqual([]);
    expect(thinned(point('a', 40 * DAY), point('b', 40 * DAY + HOUR))).toEqual(['b']);
  });

  it('drops everything past 12 weeks', () => {
    expect(thinned(point('old', 12 * 7 * DAY), point('inside', 12 * 7 * DAY - HOUR))).toEqual(['old']);
  });

  it('ignores tombstones, which have nothing left to remove', () => {
    expect(thinned(point('gone', 1000 * DAY, { deletedAt: NOW }))).toEqual([]);
  });

  it('is settled after one pass, so repeating it removes nothing more', () => {
    const all = Array.from({ length: 200 }, (_, i) => point(`p${i}`, i * 11 * HOUR));
    const removed = new Set(recoveryPointsToThin(all, NOW).map((v) => v.id));
    expect(recoveryPointsToThin(all.filter((v) => !removed.has(v.id)), NOW)).toEqual([]);
  });
});

describe('sizes', () => {
  it('read in the unit that fits', () => {
    expect(bytesLabel(0)).toBe('0 B');
    expect(bytesLabel(2048)).toBe('2 KB');
    expect(bytesLabel(1.5 * 1024 * 1024)).toBe((1.5).toLocaleString() + ' MB');
  });
});
