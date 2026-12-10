import { vi } from 'vitest';

/**
 * A fresh copy of the store, started as the app starts it: it reads what's in localStorage
 * and, if `window.desktop` is set, the document files. Use it to begin a test with nothing
 * left over from the last one, or to restart the app partway through a test.
 */
export async function freshStore() {
  vi.resetModules();
  const store = await import('../src/lib/store');
  store.initStore();
  return store;
}
