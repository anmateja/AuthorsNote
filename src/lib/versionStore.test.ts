import { IDBFactory } from 'fake-indexeddb';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDesktopStore, createIndexedDbStore, isOutOfSpace, putMakingRoom, thinRecoveryPoints, type HistoryRef, type ProjectRef, type VersionStore,
} from './versionStore';
import type { ProjectVersion } from './projectVersions';
import { TOMBSTONE_MS, VERSION_SCHEMA, type VersionMeta } from './versions';

const meta = (id: string, over: Partial<VersionMeta> = {}): VersionMeta => ({
  schemaVersion: VERSION_SCHEMA, id, historyId: 'h1', kind: 'saved', name: id, note: '', title: 'T', wordCount: 1,
  wordDelta: null, location: null, excerpt: '', excerptRemoved: false, createdAt: 1000, updatedAt: 1000, ...over,
});
const bytes = (...values: number[]) => new Uint8Array(values);

/** The desktop API, with folders held in memory. test/electron covers the real file code. */
function fakeSidecar() {
  const indexes = new Map<string, string>();
  const snapshots = new Map<string, Uint8Array>();
  return {
    indexes,
    snapshots,
    api: {
      historyReadIndex: async (f: string) => indexes.get(f) ?? null,
      historyWriteIndex: async (f: string, data: string) => { indexes.set(f, data); },
      historyReadSnapshot: async (f: string, id: string) => {
        const found = snapshots.get(`${f}/${id}`);
        if (!found) throw new Error('missing');
        return found;
      },
      historyWriteSnapshot: async (f: string, id: string, b: Uint8Array) => { snapshots.set(`${f}/${id}`, b); },
      historyDeleteSnapshot: async (f: string, id: string) => { snapshots.delete(`${f}/${id}`); },
      historySetAside: vi.fn(async (f: string) => { indexes.delete(f); }),
      projectHistoryReadIndex: async (d: string) => indexes.get(`project:${d}`) ?? null,
      projectHistoryWriteIndex: async (d: string, data: string) => { indexes.set(`project:${d}`, data); },
      projectHistoryReadCopy: async (d: string, id: string) => snapshots.get(`project:${d}/${id}`) ?? null,
      projectHistoryWriteCopy: async (d: string, id: string, b: Uint8Array) => { snapshots.set(`project:${d}/${id}`, b); },
      projectHistoryDeleteCopy: async (d: string, id: string) => { snapshots.delete(`project:${d}/${id}`); },
      projectHistorySetAside: vi.fn(async (d: string) => { indexes.delete(`project:${d}`); }),
    },
  };
}

// Both places follow the same rules, so they get the same tests.
const adapters: [string, () => VersionStore, HistoryRef][] = [
  ['IndexedDB', () => createIndexedDbStore(new IDBFactory()), { historyId: 'h1' }],
  ['the desktop folder', () => createDesktopStore(fakeSidecar().api), { historyId: 'h1', filePath: 'C:\\docs\\a.nwd' }],
];

describe.each(adapters)('versions in %s', (_name, make, ref) => {
  let store: VersionStore;
  beforeEach(() => { store = make(); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('start empty', async () => {
    expect(await store.list(ref)).toEqual([]);
  });

  it('hold an unfinished composition apart from the versions', async () => {
    expect(await store.readCompose(ref, 'work')).toBeNull();
    await store.writeCompose(ref, 'sources', bytes(1, 2));
    await store.writeCompose(ref, 'work', bytes(3));
    await store.writeCompose(ref, 'work', bytes(4));
    expect(Array.from((await store.readCompose(ref, 'sources'))!)).toEqual([1, 2]);
    expect(Array.from((await store.readCompose(ref, 'work'))!)).toEqual([4]);
    expect(await store.list(ref)).toEqual([]);
    await store.removeCompose(ref);
    expect(await store.readCompose(ref, 'sources')).toBeNull();
    expect(await store.readCompose(ref, 'work')).toBeNull();
  });

  it('keep an unfinished composition through thinning', async () => {
    await store.writeCompose(ref, 'work', bytes(3));
    await store.put(ref, meta('old', { kind: 'recovery', createdAt: 1 }), bytes(1));
    await thinRecoveryPoints(store, ref, TOMBSTONE_MS * 100);
    expect(await store.list(ref)).toEqual([]);
    expect(Array.from((await store.readCompose(ref, 'work'))!)).toEqual([3]);
  });

  it('are listed newest first, and their snapshots come back', async () => {
    await store.put(ref, meta('old', { createdAt: 1 }), bytes(1));
    await store.put(ref, meta('new', { createdAt: 2 }), bytes(2));
    expect((await store.list(ref)).map((v) => v.id)).toEqual(['new', 'old']);
    expect(Array.from(await store.getSnapshot(ref, 'old'))).toEqual([1]);
  });

  it('have their details changed without touching the snapshot', async () => {
    await store.put(ref, meta('a'), bytes(1, 2));
    await store.update(ref, meta('a', { name: 'Renamed', updatedAt: 2000 }));
    expect((await store.list(ref))[0]).toMatchObject({ name: 'Renamed', updatedAt: 2000 });
    expect(Array.from(await store.getSnapshot(ref, 'a'))).toEqual([1, 2]);
  });

  it('when deleted, disappear and lose their snapshot, but leave a tombstone in the dump', async () => {
    await store.put(ref, meta('a'), bytes(1));
    await store.put(ref, meta('b'), bytes(2));
    await store.remove(ref, 'a');
    expect((await store.list(ref)).map((v) => v.id)).toEqual(['b']);
    await expect(store.getSnapshot(ref, 'a')).rejects.toThrow();

    const other = make();
    await other.load(ref, await store.dump(ref));
    await other.put(ref, meta('c'), bytes(3));
    expect((await other.list(ref)).map((v) => v.id).sort()).toEqual(['b', 'c']);
    // The tombstone came along, so an older copy of "a" can't bring it back.
    const older = make();
    await older.put(ref, meta('a'), bytes(1));
    await older.load(ref, await store.dump(ref));
    expect((await older.list(ref)).map((v) => v.id)).toEqual(['b']);
  });

  it('survive a round trip through a dump, snapshots included', async () => {
    await store.put(ref, meta('a', { note: 'first' }), bytes(1, 2, 3));
    await store.put(ref, meta('b', { kind: 'recovery', createdAt: 2000 }), bytes(4));
    const copy = make();
    await copy.load(ref, await store.dump(ref));
    expect(await copy.list(ref)).toEqual(await store.list(ref));
    expect(Array.from(await copy.getSnapshot(ref, 'a'))).toEqual([1, 2, 3]);
    expect(Array.from(await copy.getSnapshot(ref, 'b'))).toEqual([4]);
  });

  it('when loaded from a dump, keep whichever copy changed last', async () => {
    await store.put(ref, meta('a', { name: 'older', updatedAt: 1 }), bytes(1));
    const dump = await store.dump(ref);
    const copy = make();
    await copy.put(ref, meta('a', { name: 'newer', updatedAt: 2 }), bytes(1));
    await copy.load(ref, dump);
    expect((await copy.list(ref))[0].name).toBe('newer');

    await store.update(ref, meta('a', { name: 'newest', updatedAt: 3 }));
    await copy.load(ref, await store.dump(ref));
    expect((await copy.list(ref))[0].name).toBe('newest');
  });

  it("refuse a dump from another document, or one that isn't a dump", async () => {
    const dump = await store.dump(ref);
    await expect(make().load({ ...ref, historyId: 'other' }, dump)).rejects.toThrow('different document');
    await expect(make().load(ref, bytes(1, 2, 3))).rejects.toThrow();
  });
});

describe('IndexedDB', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('keeps each history separate', async () => {
    const store = createIndexedDbStore(new IDBFactory());
    await store.put({ historyId: 'h1' }, meta('a'), bytes(1));
    await store.put({ historyId: 'h2' }, meta('b', { historyId: 'h2' }), bytes(2));
    expect((await store.list({ historyId: 'h1' })).map((v) => v.id)).toEqual(['a']);
  });

  it('removes a whole history when its document is deleted, leaving only tombstones', async () => {
    const store = createIndexedDbStore(new IDBFactory());
    const ref = { historyId: 'h1' };
    await store.put(ref, meta('a'), bytes(1));
    await store.removeHistory(ref);
    expect(await store.list(ref)).toEqual([]);
    await expect(store.getSnapshot(ref, 'a')).rejects.toThrow();
  });

  it('clears tombstones older than 30 days when next opened', async () => {
    const idb = new IDBFactory();
    const ref = { historyId: 'h1' };
    const first = createIndexedDbStore(idb);
    await first.put(ref, meta('a', { historyId: 'h1' }), bytes(1));
    await first.remove(ref, 'a');
    /** Every record kept, tombstones included, as a store opened now finds them. */
    const records = async () => {
      const zip = await JSZip.loadAsync(await createIndexedDbStore(idb).dump(ref));
      return JSON.parse(await zip.file('history.json')!.async('string')).versions as VersionMeta[];
    };
    expect((await records()).map((v) => v.id)).toEqual(['a']);

    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + TOMBSTONE_MS + 1000);
    expect(await records()).toEqual([]);
  });

  it('reports a failed write, such as running out of space, and keeps what it had', async () => {
    const store = createIndexedDbStore(new IDBFactory());
    const ref = { historyId: 'h1' };
    await store.put(ref, meta('a'), bytes(1));
    const unstorable = meta('b', { note: (() => {}) as unknown as string }); // can't be stored, so the write fails
    await expect(store.put(ref, unstorable, bytes(2))).rejects.toThrow();
    expect((await store.list(ref)).map((v) => v.id)).toEqual(['a']);
  });
});

const projectVersion = (id: string, over: Partial<ProjectVersion> = {}): ProjectVersion => ({
  schemaVersion: VERSION_SCHEMA, id, projectId: 'p1', name: id, note: '', skipped: [],
  entries: [{ historyId: 'h1', versionId: 'v1', title: 'T', wordCount: 3 }], createdAt: 1000, updatedAt: 1000, ...over,
});

// Both places follow the same rules here too.
const projectAdapters: [string, () => VersionStore, ProjectRef][] = [
  ['IndexedDB', () => createIndexedDbStore(new IDBFactory()), { projectId: 'p1' }],
  ['the project folder', () => createDesktopStore(fakeSidecar().api), { projectId: 'p1', dirPath: 'C:\\docs\\Novel' }],
];

describe.each(projectAdapters)('project versions in %s', (_name, make, ref) => {
  let store: VersionStore;
  beforeEach(() => { store = make(); });

  it('start empty', async () => {
    expect(await store.listProjectVersions(ref)).toEqual([]);
  });

  it('list newest first', async () => {
    await store.putProjectVersion(ref, projectVersion('old', { createdAt: 1 }));
    await store.putProjectVersion(ref, projectVersion('new', { createdAt: 2 }));
    expect((await store.listProjectVersions(ref)).map((v) => v.id)).toEqual(['new', 'old']);
  });

  it('change in place', async () => {
    await store.putProjectVersion(ref, projectVersion('a'));
    await store.putProjectVersion(ref, projectVersion('a', { name: 'Renamed' }));
    expect((await store.listProjectVersions(ref)).map((v) => v.name)).toEqual(['Renamed']);
  });

  it('leave the list when deleted', async () => {
    await store.putProjectVersion(ref, projectVersion('a'));
    await store.removeProjectVersion(ref, 'a');
    expect(await store.listProjectVersions(ref)).toEqual([]);
  });

  it('hold copies apart from anything else', async () => {
    expect(await store.readKeptCopy(ref, 'v1')).toBeNull();
    await store.writeKeptCopy(ref, 'v1', bytes(1, 2));
    expect(Array.from((await store.readKeptCopy(ref, 'v1'))!)).toEqual([1, 2]);
    await store.removeKeptCopy(ref, 'v1');
    expect(await store.readKeptCopy(ref, 'v1')).toBeNull();
  });
});

describe('project versions in IndexedDB', () => {
  const ref = { projectId: 'p1' };

  it("keep each project's apart", async () => {
    const store = createIndexedDbStore(new IDBFactory());
    await store.putProjectVersion(ref, projectVersion('a'));
    await store.putProjectVersion({ projectId: 'p2' }, projectVersion('b', { projectId: 'p2' }));
    expect((await store.listProjectVersions(ref)).map((v) => v.id)).toEqual(['a']);
  });

  it('go with the project, along with their copies', async () => {
    const store = createIndexedDbStore(new IDBFactory());
    await store.putProjectVersion(ref, projectVersion('a'));
    await store.writeKeptCopy(ref, 'v1', bytes(1));
    await store.removeProjectHistory(ref);
    expect(await store.listProjectVersions(ref)).toEqual([]);
    expect(await store.readKeptCopy(ref, 'v1')).toBeNull();
  });

  it('are added without disturbing the versions of someone already using the app', async () => {
    const idb = new IDBFactory();
    await new Promise<void>((resolve, reject) => {
      const request = idb.open('authorsnote-versions', 1);
      request.onupgradeneeded = () => {
        const records = request.result.createObjectStore('versionMeta', { keyPath: 'id' });
        records.createIndex('byHistory', 'historyId');
        request.result.createObjectStore('versionBlobs');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction(['versionMeta', 'versionBlobs'], 'readwrite');
        tx.objectStore('versionMeta').put(meta('from-before'));
        tx.objectStore('versionBlobs').put(bytes(9), 'from-before');
        tx.oncomplete = () => { request.result.close(); resolve(); };
      };
    });
    const store = createIndexedDbStore(idb);
    expect((await store.list({ historyId: 'h1' })).map((v) => v.id)).toEqual(['from-before']);
    expect(Array.from(await store.getSnapshot({ historyId: 'h1' }, 'from-before'))).toEqual([9]);
    await store.putProjectVersion(ref, projectVersion('a'));
    expect(await store.listProjectVersions(ref)).toHaveLength(1);
  });
});

describe('project versions in the project folder', () => {
  const ref = { projectId: 'p1', dirPath: 'C:\\docs\\Novel' };
  const key = `project:${ref.dirPath}`;

  it("sets damaged records aside rather than overwriting them", async () => {
    const { api, indexes } = fakeSidecar();
    indexes.set(key, '{ not json');
    const store = createDesktopStore(api);
    expect(await store.listProjectVersions(ref)).toEqual([]);
    expect(api.projectHistorySetAside).not.toHaveBeenCalled();
    await store.putProjectVersion(ref, projectVersion('a'));
    expect(api.projectHistorySetAside).toHaveBeenCalledWith(ref.dirPath);
    expect(await store.listProjectVersions(ref)).toHaveLength(1);
  });

  it('clears tombstones older than 30 days as it writes', async () => {
    const { api, indexes } = fakeSidecar();
    const store = createDesktopStore(api);
    await store.putProjectVersion(ref, projectVersion('a'));
    await store.removeProjectVersion(ref, 'a');
    expect(indexes.get(key)).toContain('deletedAt');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + TOMBSTONE_MS + 1000);
    await store.putProjectVersion(ref, projectVersion('b'));
    expect(indexes.get(key)).not.toContain('deletedAt');
    vi.restoreAllMocks();
  });
});

describe('the desktop folder', () => {
  const ref = { historyId: 'h1', filePath: 'C:\\docs\\a.nwd' };

  it("ignores a folder that belongs to another document, and doesn't overwrite it", async () => {
    const { api, indexes } = fakeSidecar();
    indexes.set(ref.filePath, JSON.stringify({ format: 'authorsnote-history', historyId: 'someone-else', versions: [meta('x')] }));
    const store = createDesktopStore(api);
    expect(await store.list(ref)).toEqual([]);
    expect(api.historySetAside).not.toHaveBeenCalled();

    await store.put(ref, meta('a'), bytes(1));
    expect(api.historySetAside).toHaveBeenCalledWith(ref.filePath);
    expect((await store.list(ref)).map((v) => v.id)).toEqual(['a']);
  });

  it('treats a damaged index the same way', async () => {
    const { api, indexes } = fakeSidecar();
    indexes.set(ref.filePath, '{ not json');
    const store = createDesktopStore(api);
    expect(await store.list(ref)).toEqual([]);
    await store.put(ref, meta('a'), bytes(1));
    expect(api.historySetAside).toHaveBeenCalled();
  });

  it('writes the snapshot before the record, so a failure leaves no record pointing at nothing', async () => {
    const { api } = fakeSidecar();
    api.historyWriteSnapshot = async () => { throw new Error('disk full'); };
    const store = createDesktopStore(api);
    await expect(store.put(ref, meta('a'), bytes(1))).rejects.toThrow('disk full');
    expect(await store.list(ref)).toEqual([]);
  });

  it('clears tombstones older than 30 days as it writes', async () => {
    const { api, indexes } = fakeSidecar();
    const store = createDesktopStore(api);
    await store.put(ref, meta('a'), bytes(1));
    await store.remove(ref, 'a');
    expect(indexes.get(ref.filePath)).toContain('deletedAt');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + TOMBSTONE_MS + 1000);
    await store.put(ref, meta('b'), bytes(2));
    expect(indexes.get(ref.filePath)).not.toContain('deletedAt');
    vi.restoreAllMocks();
  });
});

describe('running out of space', () => {
  const ref = { historyId: 'h1' };
  const full = () => new DOMException('Full', 'QuotaExceededError');

  it('is told apart from other failures', () => {
    expect(isOutOfSpace(full())).toBe(true);
    expect(isOutOfSpace(new Error("Error invoking remote method: ENOSPC: no space left on device"))).toBe(true);
    expect(isOutOfSpace(new Error('Something else'))).toBe(false);
    expect(isOutOfSpace(null)).toBe(false);
  });

  /** A store that refuses new versions until enough have been removed. */
  const storeWithRoomAfter = async (removals: number, existing: VersionMeta[]) => {
    const store = createIndexedDbStore(new IDBFactory());
    for (const v of existing) await store.put(ref, v, bytes(1));
    const remove = vi.spyOn(store, 'remove');
    const put = store.put.bind(store);
    vi.spyOn(store, 'put').mockImplementation(async (...args) => {
      if (remove.mock.calls.length < removals) throw full();
      return put(...args);
    });
    return { store, remove };
  };

  it('removes the oldest recovery points, only as many as it takes', async () => {
    const { store } = await storeWithRoomAfter(2, [
      meta('saved-old', { createdAt: 1 }),
      meta('r-oldest', { kind: 'recovery', createdAt: 2 }),
      meta('r-middle', { kind: 'recovery', createdAt: 3 }),
      meta('r-newest', { kind: 'recovery', createdAt: 4 }),
    ]);
    await putMakingRoom(store, ref, meta('new', { createdAt: 5 }), bytes(9));
    expect((await store.list(ref)).map((v) => v.id)).toEqual(['new', 'r-newest', 'saved-old']);
  });

  it('never removes a saved version, and reports the failure when only those are left', async () => {
    const { store } = await storeWithRoomAfter(99, [meta('saved'), meta('r', { kind: 'recovery' })]);
    await expect(putMakingRoom(store, ref, meta('new'), bytes(9))).rejects.toThrow('Full');
    expect((await store.list(ref)).map((v) => v.id)).toEqual(['saved']);
  });

  it('removes nothing for any other failure', async () => {
    const store = createIndexedDbStore(new IDBFactory());
    await store.put(ref, meta('r', { kind: 'recovery' }), bytes(1));
    vi.spyOn(store, 'put').mockRejectedValue(new Error('Something else'));
    await expect(putMakingRoom(store, ref, meta('new'), bytes(9))).rejects.toThrow('Something else');
    expect(await store.list(ref)).toHaveLength(1);
  });
});

describe('thinning a store', () => {
  it('removes the expired recovery points, leaving tombstones and saved versions', async () => {
    const ref = { historyId: 'h1' };
    const store = createIndexedDbStore(new IDBFactory());
    const now = Date.now();
    const old = now - 100 * 24 * 60 * 60 * 1000;
    await store.put(ref, meta('old-saved', { createdAt: old }), bytes(1));
    await store.put(ref, meta('old-point', { kind: 'recovery', createdAt: old }), bytes(2));
    await store.put(ref, meta('new-point', { kind: 'recovery', createdAt: now }), bytes(3));
    await thinRecoveryPoints(store, ref, now);
    expect((await store.list(ref)).map((v) => v.id)).toEqual(['new-point', 'old-saved']);
    await expect(store.getSnapshot(ref, 'old-point')).rejects.toThrow();
  });
});
