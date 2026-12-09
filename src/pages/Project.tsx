import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DocList } from '../components/DocList';
import { Icon } from '../components/Icon';
import { ImportButton } from '../components/ImportButton';
import { ProjectVersions } from '../components/ProjectVersions';
import { actions, projectDaily, projectGoalFor, useAppStore, type Project as ProjectType } from '../lib/store';
import { desktop, isDesktop } from '../lib/desktop';
import { EXPORT_FORMATS, type ExportFormat } from '../lib/exportFormats';
import type { ExportContainer } from '../lib/projectExport';
import { sumRange } from '../lib/series';
import { fmtNum, startOfMonth, toDayKey, todayKey } from '../lib/dates';
import { useDocCommands } from '../lib/useDocCommands';

const report = (what: string) => (e: unknown) => alert(`${what}: ${e instanceof Error ? e.message : e}`);

export function Project() {
  const { id = '' } = useParams();
  const project = useAppStore((s) => s.projects[id]);

  if (!project) {
    return (
      <div className="page">
        <div className="card">
          <h1 className="page-title">Project not found</h1>
          <p className="muted">It may have been deleted, or it's in a different browser.</p>
          <Link className="btn" to="/">Back to home</Link>
        </div>
      </div>
    );
  }
  if (project.status === 'loading') return <div className="page"><p className="muted">Opening {project.name}…</p></div>;
  if (project.status === 'missing') return <MissingFolder project={project} />;
  return <ProjectView key={project.id} project={project} />;
}

/** Desktop: the project's folder was moved, renamed or deleted outside the app. */
function MissingFolder({ project }: { project: ProjectType }) {
  const navigate = useNavigate();
  return (
    <div className="page">
      <div className="card">
        <h1 className="page-title">Can't find "{project.name}"</h1>
        <p className="muted">The folder was moved, renamed or deleted outside AuthorsNote. It was last at:</p>
        <div className="path-box"><Icon name="folder" /> <span>{project.dirPath}</span></div>
        <div className="setting-actions">
          <button className="btn primary" onClick={() => actions.openProjectFolder().catch(report("Couldn't open the folder"))}>
            Find the folder…
          </button>
          <button
            className="btn"
            onClick={() => {
              if (confirm(`Remove "${project.name}" and its documents from your lists?`)) {
                actions.removeProjectFromList(project.id);
                navigate('/');
              }
            }}
          >
            Remove from list
          </button>
        </div>
      </div>
    </div>
  );
}

function ProjectView({ project }: { project: ProjectType }) {
  const docs = useAppStore((s) => s.docs);
  const docLog = useAppStore((s) => s.docLog);
  const { newDocIn } = useDocCommands();
  const navigate = useNavigate();

  const list = Object.values(docs).filter((d) => d.projectId === project.id).sort((a, b) => b.updatedAt - a.updatedAt);
  const words = list.reduce((sum, d) => sum + d.wordCount, 0);
  const daily = projectDaily(docLog, project.id);
  const today = todayKey();
  const goal = projectGoalFor(project);
  // oxlint-disable-next-line react/purity -- "today" has to be worked out afresh, or the page goes stale overnight.
  const monthTotal = sumRange(daily, toDayKey(startOfMonth(new Date())), today);
  const pct = goal > 0 ? Math.min(100, (monthTotal / goal) * 100) : 0;

  const remove = (keepDocs: boolean) => {
    const message = keepDocs
      ? `Delete the project "${project.name}" but keep its documents?` +
        (project.dirPath ? '\n\nThey\'ll move to your default folder.' : '') +
        '\n\nIts project versions go with it, but each document keeps its own versions.'
      : `Delete "${project.name}" and its ${list.length} document${list.length === 1 ? '' : 's'}?` +
        (project.dirPath ? '\n\nThe folder will be moved to the Recycle Bin.' : " This can't be undone.");
    if (!confirm(`${message}\n\nYour daily word counts are kept.`)) return;
    actions.deleteProject(project.id, { keepDocs }).then(() => navigate('/'), report("Couldn't delete the project"));
  };

  return (
    <div className="page">
      <div className="project-head card">
        <Link className="crumb" to="/">Home</Link>
        <input
          className="project-title"
          aria-label="Project name"
          defaultValue={project.name}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name) actions.updateProject(project.id, { name });
            else e.target.value = project.name;
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        />
        <textarea
          className="project-desc"
          aria-label="Project description"
          rows={2}
          placeholder="Add a description…"
          defaultValue={project.description}
          onBlur={(e) => actions.updateProject(project.id, { description: e.target.value.trim() })}
        />
        {project.dirPath && (
          <button className="link-btn doc-path" title="Show in folder" onClick={() => desktop!.showInFolder(project.dirPath!)}>
            {project.dirPath}
          </button>
        )}
      </div>

      <section className="stats">
        <div className="stat">
          <div className="stat-label">Today</div>
          <div className="stat-value">{fmtNum(daily[today] ?? 0)}</div>
          <div className="stat-sub">words written in this project</div>
        </div>
        <div className="stat">
          <div className="stat-label">This month</div>
          <div className="stat-value">{fmtNum(monthTotal)}</div>
          <div className="progress" aria-label={`${Math.round(pct)}% of goal`}><span style={{ width: `${pct}%` }} /></div>
          <div className="stat-sub">of {fmtNum(goal)} goal · <Link to={`/metrics?project=${project.id}`}>Metrics</Link></div>
        </div>
        <div className="stat">
          <div className="stat-label">In the documents now</div>
          <div className="stat-value">{fmtNum(words)}</div>
          <div className="stat-sub">{list.length} document{list.length === 1 ? '' : 's'}</div>
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <h2 className="section-title">Documents</h2>
          <span className="section-actions">
            <ImportButton className="btn small ghost" projectId={project.id}><Icon name="upload" /> Import</ImportButton>
            <button className="btn small primary" onClick={() => newDocIn(project.id)}><Icon name="plus" /> New document</button>
          </span>
        </div>
        {list.length === 0 ? (
          <p className="muted">No documents yet. Create one here, or drag one onto this project on the Home page.</p>
        ) : (
          <DocList docs={list} />
        )}
      </section>

      <ProjectVersions project={project} empty={list.length === 0} />

      <ProjectExport project={project} empty={list.length === 0} />

      <section className="card settings-section">
        <h2 className="section-title">Delete project</h2>
        <div className="setting-actions">
          <button className="btn" onClick={() => remove(true)}>Delete project, keep documents</button>
          <button className="btn danger" onClick={() => remove(false)}>Delete project and documents</button>
        </div>
      </section>
    </div>
  );
}

/** Exports every document in a chosen format, as a folder or a .zip. */
function ProjectExport({ project, empty }: { project: ProjectType; empty: boolean }) {
  // Browsers can only write to a folder if they support the File System Access API (Chrome, Edge).
  const folderAvailable = isDesktop || 'showDirectoryPicker' in window;
  const [format, setFormat] = useState<ExportFormat>('docx');
  const [container, setContainer] = useState<ExportContainer>(folderAvailable ? 'folder' : 'zip');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const { exportProject } = await import('../lib/projectExport');
      const done = await exportProject(project, format, container);
      if (done) setMessage(done);
    } catch (e) {
      report('Export failed')(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card settings-section">
      <h2 className="section-title">Export project</h2>
      <div className="export-row">
        <label>
          <span className="setting-label">Format</span>
          <select className="setting-select" value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
            {EXPORT_FORMATS.map((f) => <option key={f.format} value={f.format}>{f.label}</option>)}
          </select>
        </label>
        {folderAvailable && (
          <div>
            <span className="setting-label">Save as</span>
            <div className="segmented" role="radiogroup" aria-label="Save as">
              {(['folder', 'zip'] as const).map((c) => (
                <button key={c} role="radio" aria-checked={container === c} className={container === c ? 'active' : ''} onClick={() => setContainer(c)}>
                  {c === 'folder' ? 'Folder' : 'Zip file'}
                </button>
              ))}
            </div>
          </div>
        )}
        <button className="btn primary" disabled={busy || empty} onClick={run}>
          <Icon name="download" /> {busy ? 'Exporting…' : `Export ${container === 'zip' ? 'as .zip' : 'folder'}…`}
        </button>
      </div>
      {message && <p className="setting-result" role="status">{message}</p>}
    </section>
  );
}
