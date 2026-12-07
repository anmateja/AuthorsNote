import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

// How long waitFor and findBy keep trying. Only an upper limit: they finish as soon as
// they succeed. The default of 1 s can run out on a busy CI machine while code loads.
configure({ asyncUtilTimeout: 10_000 });

// Electron-side tests run under Node, with no DOM to tidy up.
if (typeof document !== 'undefined') {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });
  afterEach(cleanup);
}

// Browser features jsdom doesn't have, needed by Settings and the charts.
if (typeof window !== 'undefined') {
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia;
  // The editor measures text to keep the cursor in view; there's no layout here.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
