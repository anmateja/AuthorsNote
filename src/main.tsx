import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import { isDesktop } from './lib/desktop';
import { initStore } from './lib/store';
import App from './App';
import './styles.css';

initStore();

// The desktop app loads index.html from disk, where only hash URLs (#/write/…) work.
const Router = isDesktop ? HashRouter : BrowserRouter;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Router>
      <App />
    </Router>
  </StrictMode>,
);
