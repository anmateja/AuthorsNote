import { beforeEach, describe, expect, it } from 'vitest';
import { todayKey } from './dates';
import { failStorageWrites, writeFromOtherTab } from '../../test/faults';
import { freshStore } from '../../test/freshStore';

let store: typeof import('./store');
const paragraph = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

async function startApp() {
  store = await freshStore();
}

const setAside = () => Object.keys(localStorage).filter((key) => key.startsWith('nanowriter:corrupt:'));
const today = () => store.getState().daily[todayKey()] ?? 0;

beforeEach(startApp);

describe('stored data that cannot be read', () => {
  it.each([
    ['broken JSON', '{"2026-11-01": 500'],
    ['the wrong shape', '[1, 2, 3]'],
    ['a count that is not a number', '{"2026-11-01": "lots"}'],
  ])('keeps a copy of daily counts that are %s, instead of overwriting them', async (_name, raw) => {
    localStorage.setItem('nanowriter:daily', raw);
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
    localStorage.setItem('nanowriter:doc:bad', '{"id":"bad","title":"Bad","content":{"ty');
    await startApp();
    expect(Object.keys(store.getState().docs)).toEqual([good]);
    expect(localStorage.getItem(setAside()[0])).toContain('"title":"Bad"');
    expect(localStorage.getItem('nanowriter:doc:bad')).toBeNull();
    expect(store.getState().recoveredData).toEqual(['a document']);
  });

  it('treats a browser document with no content as damaged', async () => {
    localStorage.setItem('nanowriter:doc:bad', JSON.stringify({ id: 'bad', title: 'Bad' }));
    await startApp();
    expect(store.getState().docs.bad).toBeUndefined();
    expect(setAside()).toHaveLength(1);
  });

  it('leaves it in place, and never overwrites it, if there is no room for a copy', async () => {
    const raw = '{"2026-11-01": 500';
    localStorage.setItem('nanowriter:daily', raw);
    const writes = failStorageWrites((key) => key.startsWith('nanowriter:corrupt:'));
    await startApp();
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 3, 3);
    writes.mockRestore();
    expect(localStorage.getItem('nanowriter:daily')).toBe(raw);
    expect(store.getState().recoveredData).toEqual(['your daily word counts']);
  });

  it('says nothing when everything reads normally, and the notice can be closed', async () => {
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 3, 3);
    await startApp();
    expect(store.getState().recoveredData).toEqual([]);
    localStorage.setItem('nanowriter:settings', 'nope');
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

describe('another tab of the app', () => {
  it('sees daily counts another tab has saved', async () => {
    writeFromOtherTab('nanowriter:daily', JSON.stringify({ [todayKey()]: 100 }));
    expect(today()).toBe(100);
  });

  it("adds to the other tab's count, even if it hasn't heard about it yet", async () => {
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 3, 3);
    localStorage.setItem('nanowriter:daily', JSON.stringify({ [todayKey()]: 100 }));
    store.actions.saveContent(id, paragraph('x y'), 5, 2);
    expect(today()).toBe(102);
    expect(JSON.parse(localStorage.getItem('nanowriter:daily')!)[todayKey()]).toBe(102);
  });

  it("adds to the other tab's document log in the same way", async () => {
    const id = await store.actions.createDoc();
    localStorage.setItem('nanowriter:doclog', JSON.stringify({ other: { projectId: null, days: { [todayKey()]: 40 } } }));
    store.actions.saveContent(id, paragraph('x'), 2, 2);
    expect(store.getState().docLog.other.days[todayKey()]).toBe(40);
    expect(store.getState().docLog[id].days[todayKey()]).toBe(2);
  });

  it('sees a document another tab created, changed or deleted', async () => {
    const doc = { id: 'other', title: 'From the other tab', content: paragraph('hello'), wordCount: 1, createdAt: 1, updatedAt: 1 };
    writeFromOtherTab('nanowriter:doc:other', JSON.stringify(doc));
    expect(store.getState().docs.other).toMatchObject({ title: 'From the other tab', status: 'ready' });
    writeFromOtherTab('nanowriter:doc:other', JSON.stringify({ ...doc, title: 'Renamed' }));
    expect(store.getState().docs.other.title).toBe('Renamed');
    writeFromOtherTab('nanowriter:doc:other', null);
    expect(store.getState().docs.other).toBeUndefined();
  });

  it('sees projects and settings another tab changed', async () => {
    writeFromOtherTab('nanowriter:project:p', JSON.stringify({ id: 'p', name: 'Novel', description: '', goals: {}, createdAt: 1 }));
    expect(store.getState().projects.p.name).toBe('Novel');
    writeFromOtherTab('nanowriter:settings', JSON.stringify({ theme: 'dark' }));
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
    const stored = JSON.parse(localStorage.getItem(`nanowriter:doc:${id}`)!);
    localStorage.setItem(`nanowriter:doc:${id}`, JSON.stringify({ ...stored, content: paragraph('new') }));
    store.actions.refreshDoc(id);
    expect(JSON.stringify(store.getState().docs[id].content)).toContain('new');
  });
});
