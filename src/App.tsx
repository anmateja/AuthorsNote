import { NavLink, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import { Home } from './pages/Home';
import { Metrics } from './pages/Metrics';
import { Write } from './pages/Write';
import { Icon } from './components/Icon';
import { actions, useAppState } from './lib/store';

function Layout() {
  const { settings, docs, storageError } = useAppState();
  const navigate = useNavigate();
  const lastId = settings.lastEditedId && docs[settings.lastEditedId] ? settings.lastEditedId : null;

  return (
    <div className="app">
      <header className="topbar">
        <NavLink to="/" className="brand">NaNo<span>Writer</span></NavLink>
        <nav>
          <NavLink to="/" end><Icon name="home" /> <span>Home</span></NavLink>
          <NavLink to="/metrics"><Icon name="chart" /> <span>Metrics</span></NavLink>
          {lastId && <NavLink to={`/write/${lastId}`}><Icon name="pen" /> <span>Write</span></NavLink>}
          <button className="btn primary small" onClick={() => navigate(`/write/${actions.createDoc()}`)}>
            <Icon name="plus" /> <span>New</span>
          </button>
        </nav>
      </header>
      {storageError && <div className="banner error" role="alert">{storageError}</div>}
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
        <Route path="write/:id" element={<Write />} />
        <Route path="*" element={<Home />} />
      </Route>
    </Routes>
  );
}
