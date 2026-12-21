import type { JSONContent } from '@tiptap/core';

/**
 * Where the browser app keeps each document's text: IndexedDB, which is asynchronous and holds
 * far more than localStorage's 5 MB or so. The list entry (title, word count and so on) stays in
 * localStorage, so the app still knows its documents at once and other tabs hear of changes.
 *
 * It's a database of its own, beside the version store's, so a problem with one can't touch the
 * other.
 */
export interface DocContentStore {
  /** A document's text, or null if there isn't any. */
  get(id: string): Promise<JSONContent | null>;
  /** Stores a document's text, replacing any before it. Resolves once it's safely stored. */
  put(id: string, content: JSONContent): Promise<void>;
  /** Deletes a document's text. Nothing happens if there's none. */
  remove(id: string): Promise<void>;
}

const DB_NAME = 'authorsnote-documents';
const STORE = 'content';

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** Resolves when the whole transaction is safely stored, and rejects if it failed (such as running out of space). */
const finished = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error ?? new Error('Document storage was interrupted.'));
});

export function createDocContentStore(idb: IDBFactory): DocContentStore {
  let opening: Promise<IDBDatabase> | null = null;

  const open = () => {
    opening ??= (async () => {
      const request = idb.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      const db = await done(request);
      // Another tab is upgrading the database, or the browser wants it closed. Open it again next time.
      db.onversionchange = () => { db.close(); opening = null; };
      return db;
    })();
    opening.catch(() => { opening = null; });
    return opening;
  };

  return {
    async get(id) {
      const db = await open();
      const found = await done(db.transaction(STORE, 'readonly').objectStore(STORE).get(id)) as JSONContent | undefined;
      return found ?? null;
    },

    async put(id, content) {
      const db = await open();
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(content, id);
      await finished(tx);
    },

    async remove(id) {
      const db = await open();
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      await finished(tx);
    },
  };
}
