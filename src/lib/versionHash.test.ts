import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { freshStore } from '../../test/freshStore';

let store: typeof import('./store');
const paragraph = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

beforeEach(async () => {
  store = await freshStore();
});

/** Counts how many snapshots get opened while `task` runs. */
async function snapshotsOpened(task: () => Promise<unknown>) {
  let count = 0;
  const Real = globalThis.DecompressionStream;
  vi.stubGlobal('DecompressionStream', class extends Real {
    constructor(format: CompressionFormat) {
      super(format);
      count++;
    }
  });
  try {
    await task();
  } finally {
    vi.unstubAllGlobals();
  }
  return count;
}

async function docWithVersion(text: string) {
  const id = await store.actions.createDoc('Chapter', paragraph(text), 2);
  const version = await store.actions.saveVersion(id, { name: 'First' });
  return { id, version: version! };
}

describe('finding a version with the same text', () => {
  it('records a hash of the text, the same for the same text', async () => {
    const a = await docWithVersion('same words');
    const b = await docWithVersion('same words');
    const c = await docWithVersion('other words');
    expect(a.version.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(b.version.contentHash).toBe(a.version.contentHash);
    expect(c.version.contentHash).not.toBe(a.version.contentHash);
  });

  it("doesn't open a snapshot to see that a recovery point would repeat one", async () => {
    const { id } = await docWithVersion('same words');
    let result: unknown = 'not run';
    const opened = await snapshotsOpened(async () => {
      result = await store.actions.saveVersion(id, { name: 'Recovery', kind: 'recovery' });
    });
    expect(result).toBeNull();
    expect(opened).toBe(0);
  });

  it('still saves a recovery point when the word count is the same but the text is not', async () => {
    const { id } = await docWithVersion('same words');
    store.actions.saveContent(id, paragraph('other words'), 2, 0);
    expect(await store.actions.saveVersion(id, { name: 'Recovery', kind: 'recovery' })).not.toBeNull();
  });

  it("doesn't open a snapshot to reuse a saved version for a project version", async () => {
    const projectId = await store.actions.createProject('Novel', '');
    const id = await store.actions.createDoc('Chapter', paragraph('same words'), 2, projectId);
    const saved = await store.actions.saveVersion(id, { name: 'First' });
    let entries: { versionId: string }[] = [];
    const opened = await snapshotsOpened(async () => {
      ({ entries } = await store.actions.saveProjectVersion(projectId, { name: 'Whole project', note: '' }));
    });
    expect(entries[0].versionId).toBe(saved!.id);
    expect(opened).toBe(0);
  });

  it('still recognises a version saved before there were hashes, by opening it', async () => {
    const { id, version } = await docWithVersion('same words');
    const { contentHash: _hash, ...older } = version;
    await store.actions.updateVersion(id, older, { name: older.name, note: older.note });
    // updateVersion keeps what it's given, so this record now looks like one from before hashes.
    expect((await store.actions.listVersions(id))[0].contentHash).toBeUndefined();
    let result: unknown = 'not run';
    const opened = await snapshotsOpened(async () => {
      result = await store.actions.saveVersion(id, { name: 'Recovery', kind: 'recovery' });
    });
    expect(result).toBeNull();
    expect(opened).toBe(1);
  });

  it('works without hashing, as on a page that is not secure', async () => {
    const { id } = await docWithVersion('same words');
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { randomUUID: () => real.randomUUID(), subtle: undefined });
    try {
      expect(await store.actions.saveVersion(id, { name: 'Recovery', kind: 'recovery' })).toBeNull();
      store.actions.saveContent(id, paragraph('other words'), 2, 0);
      const version = await store.actions.saveVersion(id, { name: 'Another', kind: 'recovery' });
      expect(version).not.toBeNull();
      expect(version!.contentHash).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
