import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import {
  decodeSnapshot, describeChange, encodeSnapshot, nameInUse, searchVersions, TOMBSTONE_MS, toTombstone, VERSION_SCHEMA,
  versionLabel, withoutExpired, wordDeltaLabel, type VersionMeta,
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
