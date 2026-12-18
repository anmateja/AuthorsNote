import { useState, type DragEvent, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DOC_DRAG_TYPE } from './DocList';
import { Icon } from './Icon';
import { actions, projectDaily, useAppStore, type Project } from '../lib/store';
import { isDesktop } from '../lib/desktop';
import { fmtNum, todayKey } from '../lib/dates';

const report = (what: string) => (e: unknown) => alert(`${what}: ${e instanceof Error ? e.message : e}`);

/** Home's Projects section: a card per project (each a drop target), and creating or opening one. */
export function ProjectCards() {
  const projects = useAppStore((s) => s.projects);
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const list = Object.values(projects).sort((a, b) => a.name.localeCompare(b.name));

  const open = () =>
    actions.openProjectFolder().then((id) => id && navigate(`/projects/${id}`), report("Couldn't open the project"));

  return (
    <section className="card">
      <div className="section-head">
        <h2 className="section-title">Projects</h2>
        <span className="section-actions">
          {isDesktop && <button className="btn small ghost" onClick={open}><Icon name="open" /> Open project…</button>}
          <button className="btn small" onClick={() => setCreating(true)}><Icon name="plus" /> New project</button>
        </span>
      </div>
      {creating && <NewProjectForm onDone={() => setCreating(false)} />}
      {list.length === 0 && !creating ? (
        <p className="muted">Group documents by project to see their word counts and goals, and export them together.</p>
      ) : (
        <div className="project-grid">
          {list.map((p) => <ProjectCard key={p.id} project={p} />)}
        </div>
      )}
    </section>
  );
}

function ProjectCard({ project }: { project: Project }) {
  const docs = useAppStore((s) => s.docs);
  const docLog = useAppStore((s) => s.docLog);
  const [over, setOver] = useState(false);
  const inProject = Object.values(docs).filter((d) => d.projectId === project.id);
  const words = inProject.reduce((sum, d) => sum + d.wordCount, 0);
  const today = projectDaily(docLog, project.id)[todayKey()] ?? 0;

  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(DOC_DRAG_TYPE) && project.status !== 'missing';

  return (
    <Link
      to={`/projects/${project.id}`}
      className={`project-card${over ? ' drop-target' : ''}`}
      onDragOver={(e) => {
        if (!accepts(e)) return;
        e.preventDefault(); // allows the drop
        e.dataTransfer.dropEffect = 'move';
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const id = e.dataTransfer.getData(DOC_DRAG_TYPE);
        if (id) actions.moveDocToProject(id, project.id).catch(report("Couldn't move the document"));
      }}
    >
      <strong className="project-name"><Icon name="folder" /> <span>{project.name}</span></strong>
      {project.description && <span className="project-description">{project.description}</span>}
      {project.status === 'missing' ? (
        <span className="badge warning">Folder not found</span>
      ) : (
        <small>
          {inProject.length} document{inProject.length === 1 ? '' : 's'} · {fmtNum(words)} words · {fmtNum(today)} today
        </small>
      )}
    </Link>
  );
}

function NewProjectForm({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      navigate(`/projects/${await actions.createProject(name.trim(), description.trim())}`);
    } catch (err) {
      report("Couldn't create the project")(err);
      setBusy(false);
    }
  };

  return (
    <form className="project-form" onSubmit={submit}>
      <label>
        <span className="setting-label">Name</span>
        <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="My novel" />
      </label>
      <label>
        <span className="setting-label">Description</span>
        <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What's it about?" />
      </label>
      <div className="setting-actions">
        <button className="btn primary" type="submit" disabled={busy || !name.trim()}>Create project</button>
        <button className="btn ghost" type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}
