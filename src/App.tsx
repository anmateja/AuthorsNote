import { lazy, Suspense, useEffect } from 'react';
import { NavLink, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import { Home } from './pages/Home';
import { Metrics } from './pages/Metrics';
import { Project } from './pages/Project';
import { Settings } from './pages/Settings';
import { Write } from './pages/Write';
import { Icon } from './components/Icon';
import { actions, saveEverything, useAppStore } from './lib/store';
import { StorageWarning } from './components/StorageWarning';
import { UpdateBanner } from './components/UpdateBanner';
import { desktop } from './lib/desktop';
import { useDocCommands } from './lib/useDocCommands';

// Only opened now and then, and it brings the matching code, so it isn't part of starting up.
const Compose = lazy(() => import('./pages/Compose').then((page) => ({ default: page.Compose })));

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
  const storageError = useAppStore((s) => s.storageError);
  const storageAtRisk = useAppStore((s) => s.storageAtRisk);
  const recoveredData = useAppStore((s) => s.recoveredData);
  const storageWarningHidden = useAppStore((s) => s.settings.storageWarningHidden);
  const lastId = useAppStore((s) => {
    const id = s.settings.lastEditedId;
    return id && s.docs[id] ? id : null;
  });
  const { newDoc } = useDocCommands();
  useDesktopIntegration();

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
      {storageError && <div className="banner error" role="alert">{storageError}</div>}
      {recoveredData.length > 0 && (
        <div className="banner error split-banner" role="alert">
          <span>
            Some saved data couldn't be read: {recoveredData.join(', ')}. The app is carrying on without it. A copy
            has been kept in its storage, so it may still be possible to recover it.
          </span>
          <button className="btn small" onClick={actions.dismissRecoveredData}>Close</button>
        </div>
      )}
      {desktop && <UpdateBanner />}
      {storageAtRisk && !storageWarningHidden && <StorageWarning />}
      <main>
        <Outlet />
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
        <Route path="compose/:id" element={<Suspense fallback={<div className="page"><p className="muted">Loading…</p></div>}><Compose /></Suspense>} />
        <Route path="*" element={<Home />} />
      </Route>
    </Routes>
  );
}
