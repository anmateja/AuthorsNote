import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import { isDesktop } from './lib/desktop';
import { initStore } from './lib/store';
import App from './App';
import './styles.css';

initStore();

// The desktop app loads index.html from disk, where only hash URLs (#/write/…) work.
// The copy on GitHub Pages is served from a sub-folder, and Pages has no fallback to index.html
// for a path it doesn't know, so reloading /write/… would be a 404; hash URLs avoid that too.
const hosted = import.meta.env.BASE_URL !== '/';
const Router = isDesktop || hosted ? HashRouter : BrowserRouter;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Router>
      <App />
    </Router>
  </StrictMode>,
);
