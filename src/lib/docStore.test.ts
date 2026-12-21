import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { paragraph } from '../../test/helpers';
import { createDocContentStore } from './docStore';

describe('the IndexedDB document store', () => {
  it('gives back what was put, and null for what was not', async () => {
    const store = createDocContentStore(new IDBFactory());
    expect(await store.get('a')).toBeNull();
    await store.put('a', paragraph('one two three'));
    expect(await store.get('a')).toEqual(paragraph('one two three'));
    expect(await store.get('b')).toBeNull();
  });

  it('replaces the text of a document, and leaves the others', async () => {
    const store = createDocContentStore(new IDBFactory());
    await store.put('a', paragraph('old'));
    await store.put('b', paragraph('other'));
    await store.put('a', paragraph('new'));
    expect(await store.get('a')).toEqual(paragraph('new'));
    expect(await store.get('b')).toEqual(paragraph('other'));
  });

  it('deletes one document, and does nothing for one that is not there', async () => {
    const store = createDocContentStore(new IDBFactory());
    await store.put('a', paragraph('one'));
    await store.remove('a');
    await store.remove('never there');
    expect(await store.get('a')).toBeNull();
  });

  it('keeps it when the app is opened again', async () => {
    const idb = new IDBFactory();
    await createDocContentStore(idb).put('a', paragraph('kept'));
    expect(await createDocContentStore(idb).get('a')).toEqual(paragraph('kept'));
  });

  it('holds a document of a hundred thousand words, far beyond localStorage', async () => {
    const big = paragraph('word '.repeat(100_000));
    const store = createDocContentStore(new IDBFactory());
    await store.put('big', big);
    expect(await store.get('big')).toEqual(big);
  });
});
