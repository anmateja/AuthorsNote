import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paragraph } from '../../test/helpers';

/** Each test gets a fresh store module and database, since the store keeps track of what it has asked for. */
let store: typeof import('./store');
const persist = vi.fn(async () => true);

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  Object.defineProperty(navigator, 'storage', { value: { persist }, configurable: true });
  persist.mockClear();
  vi.resetModules();
  store = await import('./store');
});

afterEach(() => { vi.unstubAllGlobals(); });

const doc = (title = 'Chapter', text = 'one two three') =>
  store.actions.createDoc(title, paragraph(text), text.split(' ').length);

describe('asking the browser to keep the data', () => {
  it('happens once, when the first version is saved', async () => {
    const id = await doc();
    expect(persist).not.toHaveBeenCalled();
    await store.actions.saveVersion(id, { name: 'One' });
    await store.actions.saveVersion(id, { name: 'Two' });
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("doesn't matter if the browser refuses or can't do it", async () => {
    const id = await doc();
    persist.mockRejectedValueOnce(new Error('No'));
    await expect(store.actions.saveVersion(id, { name: 'One' })).resolves.toBeTruthy();

    Object.defineProperty(navigator, 'storage', { value: undefined, configurable: true });
    vi.resetModules();
    store = await import('./store');
    const other = await doc('Other');
    await expect(store.actions.saveVersion(other, { name: 'One' })).resolves.toBeTruthy();
  });
});

describe('thinning', () => {
  it('happens as recovery points are added, and leaves saved versions alone', async () => {
    const id = await doc();
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now');
    const saved = await store.actions.saveVersion(id, { name: 'Keep me' });

    for (let i = 0; i < 25; i++) {
      clock.mockReturnValue(start + i * 60_000);
      store.actions.saveContent(id, paragraph(`text ${i}`), 2, 0);
      await store.actions.saveVersion(id, { name: `Point ${i}`, kind: 'recovery' });
    }
    const all = await store.actions.listVersions(id);
    expect(all.filter((v) => v.kind === 'recovery')).toHaveLength(20);
    expect(all.filter((v) => v.kind === 'recovery').at(0)!.name).toBe('Point 24');
    expect(all.some((v) => v.id === saved!.id)).toBe(true);
  });
});

describe('the usage shown in Settings', () => {
  it('adds up every document, and clearing takes only the recovery points', async () => {
    const a = await doc('A');
    const b = await doc('B', 'other words');
    await doc('No history');
    const version = await store.actions.saveVersion(a, { name: 'Saved' });
    const point = await store.actions.saveVersion(b, { name: 'Point', kind: 'recovery' });

    const usage = await store.actions.versionHistoryUsage();
    expect(usage).toEqual({ saved: 1, recovery: 1, bytes: version!.bytes! + point!.bytes! });
    expect(usage.bytes).toBeGreaterThan(0);

    await store.actions.clearRecoveryPoints();
    expect(await store.actions.versionHistoryUsage()).toEqual({ saved: 1, recovery: 0, bytes: version!.bytes });
    expect((await store.actions.listVersions(a)).map((v) => v.name)).toEqual(['Saved']);
    expect(await store.actions.listVersions(b)).toEqual([]);
  });

  it('is empty, without touching storage, when nothing has a history', async () => {
    await doc();
    vi.stubGlobal('indexedDB', undefined);
    expect(await store.actions.versionHistoryUsage()).toEqual({ saved: 0, recovery: 0, bytes: 0 });
  });
});

describe('a browser without IndexedDB', () => {
  it('skips recovery points quietly, and refuses saved versions with an explanation', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const id = await doc();
    expect(await store.actions.saveRecoveryPoint(id, 'Quiet')).toBeNull();
    expect(store.getState().storageError).toBeNull();
    expect(store.getState().docs[id].historyId).toBeUndefined();
    await expect(store.actions.saveVersion(id, { name: 'Asked for' })).rejects.toThrow("can't store version history");
  });
});
