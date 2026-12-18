import { beforeEach, describe, expect, it } from 'vitest';
import { todayKey } from './dates';
import { failStorageWrites, writeFromOtherTab } from '../../test/faults';
import { freshStore } from '../../test/freshStore';

let store: typeof import('./store');
const paragraph = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

async function startApp() {
  store = await freshStore();
}

const setAside = () => Object.keys(localStorage).filter((key) => key.startsWith('authorsnote:corrupt:'));
const today = () => store.getState().daily[todayKey()] ?? 0;

beforeEach(startApp);

describe('stored data that cannot be read', () => {
  it.each([
    ['broken JSON', '{"2026-11-01": 500'],
    ['the wrong shape', '[1, 2, 3]'],
    ['a count that is not a number', '{"2026-11-01": "lots"}'],
  ])('keeps a copy of daily counts that are %s, instead of overwriting them', async (_name, raw) => {
    localStorage.setItem('authorsnote:daily', raw);
    await startApp();
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 3, 3);
    expect(setAside()).toHaveLength(1);
    expect(localStorage.getItem(setAside()[0])).toBe(raw);
    expect(today()).toBe(3);
    expect(store.getState().recoveredData).toEqual(['your daily word counts']);
  });

  it('keeps a copy of a damaged document, and says so', async () => {
    const good = await store.actions.createDoc('Good');
    localStorage.setItem('authorsnote:doc:bad', '{"id":"bad","title":"Bad","content":{"ty');
    await startApp();
    expect(Object.keys(store.getState().docs)).toEqual([good]);
    expect(localStorage.getItem(setAside()[0])).toContain('"title":"Bad"');
    expect(localStorage.getItem('authorsnote:doc:bad')).toBeNull();
    expect(store.getState().recoveredData).toEqual(['a document']);
  });

  it('treats a browser document with no content as damaged', async () => {
    localStorage.setItem('authorsnote:doc:bad', JSON.stringify({ id: 'bad', title: 'Bad' }));
    await startApp();
    expect(store.getState().docs.bad).toBeUndefined();
    expect(setAside()).toHaveLength(1);
  });

  it('leaves it in place, and never overwrites it, if there is no room for a copy', async () => {
    const raw = '{"2026-11-01": 500';
    localStorage.setItem('authorsnote:daily', raw);
    const writes = failStorageWrites((key) => key.startsWith('authorsnote:corrupt:'));
    await startApp();
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 3, 3);
    writes.mockRestore();
    expect(localStorage.getItem('authorsnote:daily')).toBe(raw);
    expect(store.getState().recoveredData).toEqual(['your daily word counts']);
  });

  it('says nothing when everything reads normally, and the notice can be closed', async () => {
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 3, 3);
    await startApp();
    expect(store.getState().recoveredData).toEqual([]);
    localStorage.setItem('authorsnote:settings', 'nope');
    await startApp();
    expect(store.getState().recoveredData).toEqual(['your settings']);
    store.actions.dismissRecoveredData();
    expect(store.getState().recoveredData).toEqual([]);
  });
});

describe('whether a save reached storage (browser)', () => {
  it('reports a save that worked', async () => {
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 1, 1);
    expect(store.getSaveState(id)).toBe('saved');
  });

  it('reports a save that failed, until one works again', async () => {
    const id = await store.actions.createDoc();
    const writes = failStorageWrites();
    store.actions.saveContent(id, paragraph('x'), 1, 1);
    expect(store.getSaveState(id)).toBe('failed');
    writes.mockRestore();
    store.actions.saveContent(id, paragraph('xy'), 1, 0);
    expect(store.getSaveState(id)).toBe('saved');
  });
});

describe('words credited for text that failed to save', () => {
  const stored = () => (JSON.parse(localStorage.getItem('authorsnote:daily') ?? '{}') as Record<string, number>)[todayKey()] ?? 0;

  it('are not stored until a save works, then stored once', async () => {
    const id = await store.actions.createDoc();
    const writes = failStorageWrites((key) => key.startsWith('authorsnote:doc:'));
    store.actions.saveContent(id, paragraph('one two three'), 3, 3);
    expect(store.getSaveState(id)).toBe('failed');
    expect(stored()).toBe(0);
    expect(today()).toBe(3);
    writes.mockRestore();
    store.actions.saveContent(id, paragraph('one two three four'), 4, 1);
    expect(store.getSaveState(id)).toBe('saved');
    expect(today()).toBe(4);
    expect(stored()).toBe(4);
    expect(store.getState().docLog[id].days[todayKey()]).toBe(4);
  });

  it('are counted at once when the save works', async () => {
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('one two'), 2, 2);
    expect(today()).toBe(2);
  });
});

describe('another tab of the app', () => {
  it('sees daily counts another tab has saved', async () => {
    writeFromOtherTab('authorsnote:daily', JSON.stringify({ [todayKey()]: 100 }));
    expect(today()).toBe(100);
  });

  it("adds to the other tab's count, even if it hasn't heard about it yet", async () => {
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 3, 3);
    localStorage.setItem('authorsnote:daily', JSON.stringify({ [todayKey()]: 100 }));
    store.actions.saveContent(id, paragraph('x y'), 5, 2);
    expect(today()).toBe(102);
    expect(JSON.parse(localStorage.getItem('authorsnote:daily')!)[todayKey()]).toBe(102);
  });

  it("adds to the other tab's document log in the same way", async () => {
    const id = await store.actions.createDoc();
    localStorage.setItem('authorsnote:doclog', JSON.stringify({ other: { projectId: null, days: { [todayKey()]: 40 } } }));
    store.actions.saveContent(id, paragraph('x'), 2, 2);
    expect(store.getState().docLog.other.days[todayKey()]).toBe(40);
    expect(store.getState().docLog[id].days[todayKey()]).toBe(2);
  });

  it('sees a document another tab created, changed or deleted', async () => {
    const doc = { id: 'other', title: 'From the other tab', content: paragraph('hello'), wordCount: 1, createdAt: 1, updatedAt: 1 };
    writeFromOtherTab('authorsnote:doc:other', JSON.stringify(doc));
    expect(store.getState().docs.other).toMatchObject({ title: 'From the other tab', status: 'ready' });
    writeFromOtherTab('authorsnote:doc:other', JSON.stringify({ ...doc, title: 'Renamed' }));
    expect(store.getState().docs.other.title).toBe('Renamed');
    writeFromOtherTab('authorsnote:doc:other', null);
    expect(store.getState().docs.other).toBeUndefined();
  });

  it('sees projects and settings another tab changed', async () => {
    writeFromOtherTab('authorsnote:project:p', JSON.stringify({ id: 'p', name: 'Novel', description: '', goals: {}, createdAt: 1 }));
    expect(store.getState().projects.p.name).toBe('Novel');
    writeFromOtherTab('authorsnote:settings', JSON.stringify({ theme: 'dark' }));
    expect(store.getState().settings.theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('starts afresh if another tab clears the storage', async () => {
    await store.actions.createDoc();
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }));
    expect(store.getState().docs).toEqual({});
  });

  it('reads the latest copy of a document', async () => {
    const id = await store.actions.createDoc('Chapter', paragraph('old'));
    const stored = JSON.parse(localStorage.getItem(`authorsnote:doc:${id}`)!);
    localStorage.setItem(`authorsnote:doc:${id}`, JSON.stringify({ ...stored, content: paragraph('new') }));
    store.actions.refreshDoc(id);
    expect(JSON.stringify(store.getState().docs[id].content)).toContain('new');
  });
});

describe('data stored before the app was renamed', () => {
  const doc = (title: string) => JSON.stringify({ id: 'old1', title, content: paragraph('hello'), wordCount: 1, createdAt: 1, updatedAt: 2 });

  it('is moved to the new names, and the old keys are removed', async () => {
    localStorage.setItem('nanowriter:doc:old1', doc('Old one'));
    localStorage.setItem('nanowriter:daily', '{"2026-11-01": 40}');
    localStorage.setItem('nanowriter:settings', '{"weekStartsOn":1}');
    await startApp();
    expect(store.getState().docs.old1.title).toBe('Old one');
    expect(store.getState().daily['2026-11-01']).toBe(40);
    expect(store.getState().settings.weekStartsOn).toBe(1);
    expect(Object.keys(localStorage).filter((key) => key.startsWith('nanowriter:'))).toEqual([]);
    expect(localStorage.getItem('authorsnote:daily')).toBe('{"2026-11-01": 40}');
    expect(store.getState().recoveredData).toEqual([]);
  });

  it('is left where it is, and the writer told, if the new name is already taken by something different', async () => {
    localStorage.setItem('authorsnote:daily', '{"2026-11-01": 5}');
    localStorage.setItem('nanowriter:daily', '{"2026-11-01": 40}');
    await startApp();
    expect(localStorage.getItem('nanowriter:daily')).toBe('{"2026-11-01": 40}');
    expect(localStorage.getItem('authorsnote:daily')).toBe('{"2026-11-01": 5}');
    expect(store.getState().recoveredData).toHaveLength(1);
  });
});
