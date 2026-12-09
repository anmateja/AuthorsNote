import { useSyncExternalStore } from 'react';

/** A small piece of state that lives outside React, which components read through useStore. */
export interface Store<T> {
  get(): T;
  set(patch: Partial<T>): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...patch };
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Reads part of a store, and redraws the component only when that part changes.
 * `select` must give back the same value for the same state, so it can pick out a value
 * that's stored, or work out a string, number or boolean, but not build a new object or list.
 */
export function useStore<T, S>(store: Pick<Store<T>, 'get' | 'subscribe'>, select: (state: T) => S): S {
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}
