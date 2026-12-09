import { vi } from 'vitest';

/** Makes writes to localStorage fail, as a full disk or quota does. Only keys that `match` fail, if it's given. */
export function failStorageWrites(match: (key: string) => boolean = () => true) {
  const real = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (match(key)) throw new DOMException('full', 'QuotaExceededError');
    real.call(this, key, value);
  });
}

/** What another tab of the app does: changes the shared storage, then this tab hears about it. */
export function writeFromOtherTab(key: string, value: string | null) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: value, storageArea: localStorage }));
}

/** Takes away what fakeLocks added, for the next test. */
export function removeFakeLocks() {
  delete (navigator as { locks?: unknown }).locks;
}

/** A stand-in for the browser's Web Locks, with `heldElsewhere` names held by another tab until they're released. */
export function fakeLocks(heldElsewhere: string[] = []) {
  const held = new Set(heldElsewhere);
  const waiting = new Map<string, () => void>();
  const locks = {
    request(name: string, ...args: unknown[]): Promise<unknown> {
      const callback = args.at(-1) as (lock: { name: string } | null) => unknown;
      const options = (args.length > 1 ? args[0] : {}) as LockOptions;
      if (!held.has(name)) {
        held.add(name);
        return Promise.resolve(callback({ name })).finally(() => {
          held.delete(name);
          waiting.get(name)?.();
        });
      }
      if (options.ifAvailable) return Promise.resolve(callback(null));
      return new Promise((resolve, reject) => {
        options.signal?.addEventListener('abort', () => {
          waiting.delete(name);
          reject(new DOMException('aborted', 'AbortError'));
        });
        waiting.set(name, () => {
          waiting.delete(name);
          resolve(locks.request(name, callback));
        });
      });
    },
  };
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
  return {
    /** The other tab closes. */
    release(name: string) {
      held.delete(name);
      waiting.get(name)?.();
    },
    isHeld: (name: string) => held.has(name),
  };
}
