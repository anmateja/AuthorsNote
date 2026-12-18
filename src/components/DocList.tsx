import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExportMenu } from './ExportMenu';
import { Icon } from './Icon';
import { actions, getState, useAppStore, type WritingDoc } from '../lib/store';
import { desktop, dirName } from '../lib/desktop';
import { fmtNum } from '../lib/dates';

/** Marks a drag as carrying a document. Project cards accept only this. */
export const DOC_DRAG_TYPE = 'application/x-authorsnote-doc';

export const timeAgo = (t: number) => {
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const report = (what: string) => (e: unknown) => alert(`${what}: ${e instanceof Error ? e.message : e}`);

/** The documents list used on Home and project pages. Rows can be dragged onto a project. */
export function DocList({ docs }: { docs: WritingDoc[] }) {
  return (
    <ul className="doc-list">
      {docs.map((d) => (
        <li
          key={d.id}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(DOC_DRAG_TYPE, d.id);
            e.dataTransfer.effectAllowed = 'move';
          }}
        >
          <Link to={`/write/${d.id}`} className="doc-link">
            <Icon name="file" />
            <span className="doc-name">
              <span className="doc-title">{d.title || 'Untitled document'}</span>
              {d.filePath && <span className="doc-path" title={d.filePath}>{dirName(d.filePath)}</span>}
            </span>
          </Link>
          {d.status === 'missing' ? (
            <span className="badge warning">{d.unreadable ? "Can't be opened" : 'File not found'}</span>
          ) : (
            <span className="doc-meta">{fmtNum(d.wordCount)} words · {timeAgo(d.updatedAt)}</span>
          )}
          <span className="doc-actions">
            {d.filePath && d.status !== 'missing' && (
              <button className="icon-btn" title="Show in folder" aria-label={`Show ${d.title} in folder`} onClick={() => desktop!.showInFolder(d.filePath!)}>
                <Icon name="folder" />
              </button>
            )}
            <MoveMenu doc={d} />
            {d.status === 'ready' && <ExportMenu getDoc={() => getState().docs[d.id]} label="" className="icon-btn" />}
            {d.filePath && (
              <button
                className="icon-btn"
                title="Remove from list (keep the file)"
                aria-label={`Remove ${d.title} from list`}
                onClick={() => confirmRemove(d)}
              >
                <Icon name="listRemove" />
              </button>
            )}
            {d.status !== 'missing' && (
              <button
                className="icon-btn"
                title={d.filePath ? 'Delete (move the file to the Recycle Bin)' : 'Delete document'}
                aria-label={`Delete ${d.title}`}
                onClick={() => confirmDelete(d)}
              >
                <Icon name="trash" />
              </button>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Picks a project from a menu: the keyboard-friendly way to do what dragging does. */
function MoveMenu({ doc }: { doc: WritingDoc }) {
  const projects = useAppStore((s) => s.projects);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const list = Object.values(projects).filter((p) => p.id !== doc.projectId && p.status !== 'missing');
  if (!list.length && !doc.projectId) return null;

  const move = (projectId: string | null) => {
    setOpen(false);
    actions.moveDocToProject(doc.id, projectId).catch(report("Couldn't move the document"));
  };

  return (
    <div className="menu" ref={ref}>
      <button
        className="icon-btn"
        title="Move to project"
        aria-label={`Move ${doc.title} to a project`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="move" />
      </button>
      {open && (
        <div className="menu-list right" role="menu">
          {list.map((p) => (
            <button key={p.id} role="menuitem" onClick={() => move(p.id)}>{p.name}</button>
          ))}
          {doc.projectId && (
            <button role="menuitem" onClick={() => move(null)}>Out of this project</button>
          )}
        </div>
      )}
    </div>
  );
}

function confirmDelete(d: WritingDoc) {
  const message = d.filePath
    ? `Delete "${d.title}"? Its file will be moved to the Recycle Bin. Your daily word counts are kept.\n\n` +
      'To keep the file and only take it off this list, use Remove from list instead.'
    : `Delete "${d.title}"? This can't be undone. Your daily word counts are kept.`;
  if (confirm(message)) actions.deleteDoc(d.id).catch(report("Couldn't delete"));
}

/** Desktop: takes a document off the list, leaving its file alone. */
function confirmRemove(d: WritingDoc) {
  const message = d.status === 'missing' && !d.unreadable
    ? `Remove "${d.title}" from your document list? Its file can't be found.`
    : `Remove "${d.title}" from your document list?\n\nThe file stays at:\n${d.filePath}\n\n` +
      'You can open it again any time with Open document.';
  if (confirm(message)) actions.removeFromList(d.id).catch(report("Couldn't remove it"));
}
