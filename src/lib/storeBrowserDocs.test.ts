import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paragraph } from '../../test/helpers';
import { freshStore } from '../../test/freshStore';
import { writeFromOtherTab } from '../../test/faults';
import { createDocContentStore } from './docStore';

/** The browser app with IndexedDB, where each document's text is kept apart from its list entry. */
let store: typeof import('./store');
let idb: IDBFactory;

const entryOf = (id: string) => JSON.parse(localStorage.getItem(`authorsnote:doc:${id}`) ?? 'null');
const textOf = (id: string) => createDocContentStore(idb).get(id);
const ready = (id: string) => vi.waitFor(() => expect(store.getState().docs[id].status).toBe('ready'));
const restart = async (id: string) => {
  store = await freshStore();
  await ready(id);
};

beforeEach(async () => {
  idb = new IDBFactory();
  vi.stubGlobal('indexedDB', idb);
  store = await freshStore();
});

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a new document', () => {
  it('has its text in IndexedDB and only its list entry in localStorage', async () => {
    const id = await store.actions.createDoc('Chapter', paragraph('one two three'), 3);
    await store.saveEverything();
    expect(entryOf(id)).toMatchObject({ id, title: 'Chapter', wordCount: 3, contentStore: 'idb' });
    expect(entryOf(id).content).toBeUndefined();
    expect(await textOf(id)).toEqual(paragraph('one two three'));
  });

  it('is opened again with its text, once that has been read', async () => {
    const id = await store.actions.createDoc('Chapter', paragraph('one two three'), 3);
    await store.saveEverything();
    store = await freshStore();
    expect(store.getState().docs[id]).toMatchObject({ title: 'Chapter', status: 'loading' });
    await ready(id);
    expect(store.getState().docs[id].content).toEqual(paragraph('one two three'));
  });

  it('can be a hundred thousand words long', async () => {
    const text = 'word '.repeat(100_000);
    const id = await store.actions.createDoc('Novel', paragraph(text), 100_000);
    await store.saveEverything();
    await restart(id);
    expect(store.getState().docs[id].content).toEqual(paragraph(text));
  });
});

describe('saving', () => {
  it('shows saving until the text is in IndexedDB, then saved', async () => {
    const id = await store.actions.createDoc('Chapter');
    await store.saveEverything();
    store.actions.saveContent(id, paragraph('typed'), 1, 1);
    expect(store.getSaveState(id)).toBe('saving');
    await vi.waitFor(() => expect(store.getSaveState(id)).toBe('saved'));
    expect(await textOf(id)).toEqual(paragraph('typed'));
    expect(entryOf(id).wordCount).toBe(1);
  });

  it('credits the words once the text is saved, and not before', async () => {
    const id = await store.actions.createDoc('Chapter');
    await store.saveEverything();
    store.actions.saveContent(id, paragraph('one two three'), 3, 3);
    expect(JSON.parse(localStorage.getItem('authorsnote:daily') ?? '{}')).toEqual({});
    await vi.waitFor(() => expect(Object.values(JSON.parse(localStorage.getItem('authorsnote:daily') ?? '{}'))).toEqual([3]));
  });

  it('fails, and says so, when the text cannot be stored, and is saved by the next try', async () => {
    const id = await store.actions.createDoc('Chapter');
    await store.saveEverything();
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    store.actions.saveContent(id, paragraph('typed'), 1, 1);
    await vi.waitFor(() => expect(store.getSaveState(id)).toBe('failed'));
    expect(store.getState().problems.map((p) => p.source)).toContain('save');
    expect(JSON.parse(localStorage.getItem('authorsnote:daily') ?? '{}')).toEqual({});

    put.mockRestore();
    expect(await store.saveEverything()).toEqual([]);
    expect(store.getSaveState(id)).toBe('saved');
    expect(await textOf(id)).toEqual(paragraph('typed'));
    expect(store.getState().problems).toEqual([]);
  });

  it('leaves a document whose text was not stored out of the list of what is saved', async () => {
    const id = await store.actions.createDoc('Chapter', paragraph('first'));
    await store.saveEverything();
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    store.actions.saveContent(id, paragraph('second'), 1, 0);
    await vi.waitFor(() => expect(store.getSaveState(id)).toBe('failed'));
    // The entry still points at the last text that was stored.
    expect(await textOf(id)).toEqual(paragraph('first'));
    expect(entryOf(id).contentStore).toBe('idb');
  });
});

describe('deleting', () => {
  it('takes the text out of IndexedDB too', async () => {
    const id = await store.actions.createDoc('Chapter', paragraph('gone soon'));
    await store.saveEverything();
    await store.actions.deleteDoc(id);
    await store.saveEverything();
    await vi.waitFor(async () => expect(await textOf(id)).toBeNull());
    expect(entryOf(id)).toBeNull();
  });
});

describe('a document stored the old way, with its text in localStorage', () => {
  const legacy = (id: string, text: string) => {
    localStorage.setItem(`authorsnote:doc:${id}`, JSON.stringify({
      id, title: 'Old', content: paragraph(text), wordCount: 2, createdAt: 1, updatedAt: 2,
    }));
  };

  it('is moved to IndexedDB, and leaves localStorage only after it has been read back', async () => {
    legacy('old1', 'two words');
    store = await freshStore();
    expect(store.getState().docs.old1.status).toBe('ready');
    await vi.waitFor(() => expect(entryOf('old1').contentStore).toBe('idb'));
    expect(entryOf('old1').content).toBeUndefined();
    expect(await textOf('old1')).toEqual(paragraph('two words'));
    expect(store.getState().docs.old1.content).toEqual(paragraph('two words'));
    await restart('old1');
    expect(store.getState().docs.old1.content).toEqual(paragraph('two words'));
  });

  it('stays where it is if it cannot be stored in IndexedDB', async () => {
    legacy('old1', 'two words');
    // Anything but the app's own test of the store.
    const real = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (key === '\u0000probe') return real.call(this, value, key);
      throw new DOMException('full', 'QuotaExceededError');
    });
    store = await freshStore();
    await new Promise((done) => setTimeout(done, 100));
    expect(entryOf('old1').content).toEqual(paragraph('two words'));
    expect(entryOf('old1').contentStore).toBeUndefined();
    expect(store.getState().docs.old1.status).toBe('ready');
  });

  it('stays where it is if what was stored does not read back the same', async () => {
    legacy('old1', 'two words');
    const real = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      return real.call(this, key === '\u0000probe' ? value : paragraph('something else'), key);
    });
    store = await freshStore();
    await new Promise((done) => setTimeout(done, 100));
    expect(entryOf('old1').content).toEqual(paragraph('two words'));
  });

  it('is only counted once, and not lost, when the writer types while it is being moved', async () => {
    legacy('old1', 'two words');
    store = await freshStore();
    store.actions.saveContent('old1', paragraph('two words more'), 3, 1);
    await store.saveEverything();
    await vi.waitFor(() => expect(entryOf('old1').contentStore).toBe('idb'));
    await vi.waitFor(async () => expect(await textOf('old1')).toEqual(paragraph('two words more')));
  });
});

describe('text that cannot be read', () => {
  it('marks the document unreadable, changes nothing, and opens it when it can be read', async () => {
    const id = await store.actions.createDoc('Chapter', paragraph('safe'));
    await store.saveEverything();
    const get = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(() => { throw new DOMException('broken', 'UnknownError'); });
    store = await freshStore();
    await vi.waitFor(() => expect(store.getState().docs[id].status).toBe('missing'));
    expect(store.getState().docs[id].unreadable).toBeTruthy();
    expect(entryOf(id).contentStore).toBe('idb');

    get.mockRestore();
    await store.actions.refreshDoc(id);
    expect(store.getState().docs[id]).toMatchObject({ status: 'ready', content: paragraph('safe') });
    expect(store.getState().docs[id].unreadable).toBeUndefined();
  });

  it('is unreadable, not empty, when the list has a document that IndexedDB has none for', async () => {
    const id = await store.actions.createDoc('Chapter', paragraph('safe'));
    await store.saveEverything();
    await createDocContentStore(idb).remove(id);
    store = await freshStore();
    await vi.waitFor(() => expect(store.getState().docs[id].status).toBe('missing'));
  });
});

describe('a browser that cannot use IndexedDB', () => {
  it('keeps the text in localStorage, as before', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('not allowed'); } });
    store = await freshStore();
    const id = await store.actions.createDoc('Chapter', paragraph('plain'));
    expect(store.getState().docs[id].contentStore).toBeUndefined();
    expect(entryOf(id).content).toEqual(paragraph('plain'));
    expect(store.getSaveState(id)).toBe('saved');
  });

  it('marks a document unreadable, and does not blank it, when its text is in IndexedDB but that cannot be used now', async () => {
    const id = await store.actions.createDoc('Chapter', paragraph('safe'));
    await store.saveEverything();
    vi.stubGlobal('indexedDB', undefined);
    store = await freshStore();
    await vi.waitFor(() => expect(store.getState().docs[id].status).toBe('missing'));
    expect(store.getState().docs[id].unreadable).toMatch(/private window/);
    expect(entryOf(id).contentStore).toBe('idb');
    // Nothing the writer does can overwrite what is stored.
    expect(entryOf(id).title).toBe('Chapter');
  });
});

describe('another tab', () => {
  it('changing a document leaves this tab with its text until it has read the new text', async () => {
    const id = await store.actions.createDoc('Chapter', paragraph('before'));
    await store.saveEverything();
    await createDocContentStore(idb).put(id, paragraph('after, from the other tab'));
    writeFromOtherTab(`authorsnote:doc:${id}`, JSON.stringify({ ...entryOf(id), title: 'Renamed', updatedAt: Date.now() + 5 }));
    expect(store.getState().docs[id]).toMatchObject({ title: 'Renamed', status: 'ready' });
    await vi.waitFor(() => expect(store.getState().docs[id].content).toEqual(paragraph('after, from the other tab')));
  });

  it('picks up the latest text when this tab gets the document, before the editor opens', async () => {
    const id = await store.actions.createDoc('Chapter', paragraph('before'));
    await store.saveEverything();
    await createDocContentStore(idb).put(id, paragraph('latest'));
    await store.actions.refreshDoc(id);
    expect(store.getState().docs[id].content).toEqual(paragraph('latest'));
  });
});
