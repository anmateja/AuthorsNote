/**
 * The browser app's document text, which is in IndexedDB (see docStore.ts) where the browser
 * has it. A browser that can't use it keeps the text in localStorage as the app always did.
 * The desktop app has neither: its text is in files.
 */
import { EMPTY_DOC } from '../emptyDoc';
import { desktop } from '../desktop';
import { createDocContentStore, type DocContentStore } from '../docStore';

let store: DocContentStore | null = null;
/** Resolves, once the store has been tried, with whether it works. */
let tried: Promise<boolean> = Promise.resolve(false);

/** The IndexedDB document store, or null if there isn't one that works (the desktop app, or a browser that won't allow it). */
export const contentStore = () => store;

/** Resolves once it's known whether documents can be kept in IndexedDB, which is only a moment after the app starts. */
export const contentStoreTried = () => tried;

/**
 * Tries the store with something small, since a browser that can't use IndexedDB (some private
 * windows) often only says so when it's asked. Called once, as the app starts.
 */
export function startContentStore(): Promise<boolean> {
  if (desktop || typeof indexedDB === 'undefined') return tried;
  const candidate = createDocContentStore(indexedDB);
  const probe = '\u0000probe';
  tried = (async () => {
    try {
      await candidate.put(probe, EMPTY_DOC);
      const back = await candidate.get(probe);
      await candidate.remove(probe);
      if (!back) return false;
      store = candidate;
      return true;
    } catch {
      return false;
    }
  })();
  return tried;
}
