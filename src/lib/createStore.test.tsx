import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createStore, useStore } from './createStore';

describe('createStore', () => {
  it('merges changes in, and tells whoever is listening', () => {
    const store = createStore({ a: 1, b: 2 });
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.set({ a: 5 });
    expect(store.get()).toEqual({ a: 5, b: 2 });
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    store.set({ a: 6 });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('useStore', () => {
  function setUp() {
    const store = createStore({ wanted: 'first', other: 0 });
    const draws = { count: 0 };
    function Reader() {
      draws.count++;
      return <p>{useStore(store, (s) => s.wanted)}</p>;
    }
    render(<Reader />);
    return { store, draws };
  }

  it('redraws when what it selected changes', () => {
    const { store } = setUp();
    act(() => store.set({ wanted: 'second' }));
    expect(screen.getByText('second')).toBeInTheDocument();
  });

  it("doesn't redraw for anything else", () => {
    const { store, draws } = setUp();
    const before = draws.count;
    act(() => store.set({ other: 1 }));
    expect(draws.count).toBe(before);
  });
});
