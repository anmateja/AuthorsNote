import { lazy, Suspense, useEffect } from 'react';
import { NavLink, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import { Home } from './pages/Home';
import { Icon } from './components/Icon';
import { PageBoundary } from './components/PageBoundary';
import { actions, canDismissProblem as canDismiss, saveEverything, useAppStore } from './lib/store';
import { StorageWarning } from './components/StorageWarning';
import { UpdateBanner } from './components/UpdateBanner';
import { desktop } from './lib/desktop';
import { useDocCommands } from './lib/useDocCommands';

/** More than this many at once would fill the screen. */
const MAX_PROBLEMS_SHOWN = 3;

// Home is what most visits start on, and the rest load when they're asked for.
const loadWrite = () => import('./pages/Write');
const Write = lazy(() => loadWrite().then((page) => ({ default: page.Write })));
const Metrics = lazy(() => import('./pages/Metrics').then((page) => ({ default: page.Metrics })));
const Project = lazy(() => import('./pages/Project').then((page) => ({ default: page.Project })));
const Settings = lazy(() => import('./pages/Settings').then((page) => ({ default: page.Settings })));
const Compose = lazy(() => import('./pages/Compose').then((page) => ({ default: page.Compose })));

/** Fetches the editor once things are quiet, so opening a document doesn't have to wait for it. */
function useLoadEditorSoon() {
  useEffect(() => {
    const load = () => { loadWrite().catch(() => { /* It's asked for again when it's needed. */ }); };
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(load);
      return () => cancelIdleCallback(id);
    }
    const id = window.setTimeout(load, 1000);
    return () => window.clearTimeout(id);
  }, []);
}

/** Desktop: File/View menu commands that aren't about the open document, plus "Open with". */
function useDesktopIntegration() {
  const navigate = useNavigate();
  const commands = useDocCommands();

  useEffect(() => {
    if (!desktop) return;
    const report = (e: unknown) => alert(e instanceof Error ? e.message : String(e));
    const offMenu = desktop.onMenu((command) => {
      if (command === 'new') commands.newDoc();
      else if (command === 'open') commands.openDocs();
      else if (command === 'import') commands.importViaDialog().catch(report);
      else if (command === 'settings') navigate('/settings');
      else if (command === 'home') navigate('/');
      else if (command === 'metrics') navigate('/metrics');
      // save / saveAs / export are handled by the editor page.
    });
    const offOpen = desktop.onOpenPath((path) => commands.openPaths([path]).catch(report));
    // The window is closing: finish saving first, then let it close.
    const offClose = desktop.onPrepareClose(() => {
      saveEverything().then((unsaved) => desktop!.readyToClose(unsaved));
    });
    // Files double-clicked in Explorer before the window was ready.
    desktop.takePendingOpens().then((paths) => commands.openPaths(paths)).catch(report);
    return () => {
      offMenu();
      offOpen();
      offClose();
    };
    // Set up once for the whole app: commands is new on each render, and only navigates to full paths.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

function Layout() {
  const problems = useAppStore((s) => s.problems);
  const storageAtRisk = useAppStore((s) => s.storageAtRisk);
  const recoveredData = useAppStore((s) => s.recoveredData);
  const fileNotices = useAppStore((s) => s.fileNotices);
  const storageWarningHidden = useAppStore((s) => s.settings.storageWarningHidden);
  const lastId = useAppStore((s) => {
    const id = s.settings.lastEditedId;
    return id && s.docs[id] ? id : null;
  });
  const { newDoc } = useDocCommands();
  useDesktopIntegration();
  useLoadEditorSoon();

  return (
    <div className="app">
      <header className="topbar">
        <NavLink to="/" className="brand">Authors<span>Note</span></NavLink>
        <nav>
          <NavLink to="/" end><Icon name="home" /> <span>Home</span></NavLink>
          <NavLink to="/metrics"><Icon name="chart" /> <span>Metrics</span></NavLink>
          {lastId && <NavLink to={`/write/${lastId}`}><Icon name="pen" /> <span>Write</span></NavLink>}
          <NavLink to="/settings"><Icon name="settings" /> <span>Settings</span></NavLink>
          <button className="btn primary small" onClick={newDoc}>
            <Icon name="plus" /> <span>New</span>
          </button>
        </nav>
      </header>
      {problems.slice(0, MAX_PROBLEMS_SHOWN).map((problem) => (
        <div key={problem.id} className="banner error split-banner" role="alert">
          <span>{problem.message}</span>
          {canDismiss(problem) && <button className="btn small" onClick={() => actions.dismissProblem(problem.id)}>Close</button>}
        </div>
      ))}
      {problems.length > MAX_PROBLEMS_SHOWN && (
        <div className="banner error" role="alert">…and {problems.length - MAX_PROBLEMS_SHOWN} more problems.</div>
      )}
      {recoveredData.length > 0 && (
        <div className="banner error split-banner" role="alert">
          <span>
            Some saved data couldn't be read: {recoveredData.join(', ')}. The app is carrying on without it. A copy
            has been kept in its storage, so it may still be possible to recover it.
          </span>
          <button className="btn small" onClick={actions.dismissRecoveredData}>Close</button>
        </div>
      )}
      {fileNotices.length > 0 && (
        <div className="banner error split-banner" role="alert">
          <span>{fileNotices.join('. ')}.</span>
          <button className="btn small" onClick={actions.dismissFileNotices}>Close</button>
        </div>
      )}
      {desktop && <UpdateBanner />}
      {storageAtRisk && !storageWarningHidden && <StorageWarning />}
      <main>
        <PageBoundary>
          <Suspense fallback={<div className="page"><p className="muted">Loading…</p></div>}>
            <Outlet />
          </Suspense>
        </PageBoundary>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="metrics" element={<Metrics />} />
        <Route path="projects/:id" element={<Project />} />
        <Route path="settings" element={<Settings />} />
        <Route path="write/:id" element={<Write />} />
        <Route path="compose/:id" element={<Compose />} />
        <Route path="*" element={<Home />} />
      </Route>
    </Routes>
  );
}
