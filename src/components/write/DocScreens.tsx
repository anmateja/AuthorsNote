/**
 * What the editor page shows instead of a document that can't be opened, or not safely.
 */
import { Link, useNavigate } from 'react-router-dom';
import { Icon } from '../Icon';
import { actions, type WritingDoc } from '../../lib/store';

export function DocNotFound() {
  return (
    <div className="page">
      <div className="card">
        <h1 className="page-title">Document not found</h1>
        <p className="muted">It may have been deleted, or it was saved in a different browser.</p>
        <Link className="btn" to="/">Back to home</Link>
      </div>
    </div>
  );
}

/** Browser: another tab has the document open. See docLock.ts. */
export function OpenElsewhere({ doc }: { doc: WritingDoc }) {
  return (
    <div className="page">
      <div className="card">
        <h1 className="page-title">"{doc.title}" is open in another tab</h1>
        <p className="muted">
          It will open here as soon as you close it there. Keeping it to one tab at a time stops the two
          overwriting each other's work.
        </p>
        <Link className="btn" to="/">Back to home</Link>
      </div>
    </div>
  );
}

/** The document holds something the editor would drop. See contentCheck.ts. */
export function CantOpen({ doc }: { doc: WritingDoc }) {
  return (
    <div className="page">
      <div className="card">
        <h1 className="page-title">Can't open "{doc.title}"</h1>
        <p className="muted">
          It holds something this copy of AuthorsNote doesn't understand, perhaps because it was saved by a newer
          copy. It hasn't been changed. If there's an update, try again after installing it.
        </p>
        <Link className="btn" to="/">Back to home</Link>
      </div>
    </div>
  );
}

/** Desktop: the document's file was moved, renamed or deleted outside the app, or can't be read. */
export function MissingFile({ doc }: { doc: WritingDoc }) {
  const navigate = useNavigate();
  const report = (e: unknown) => alert(e instanceof Error ? e.message : String(e));
  if (doc.unreadable) {
    return (
      <div className="page">
        <div className="card">
          <h1 className="page-title">Can't open "{doc.title}"</h1>
          <p className="muted">The file is there, but it couldn't be read. It hasn't been changed.</p>
          <p className="muted">{doc.unreadable}</p>
          <div className="path-box"><Icon name="file" /> <span>{doc.filePath}</span></div>
          <div className="setting-actions">
            <button className="btn primary" onClick={() => actions.reopenDoc(doc.id).catch(report)}>Try again</button>
            <button
              className="btn"
              onClick={() => {
                if (confirm(`Remove "${doc.title}" from your document list? The file stays where it is.`)) actions.removeFromList(doc.id).then(() => navigate('/'), report);
              }}
            >
              Remove from list
            </button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="page">
      <div className="card">
        <h1 className="page-title">Can't find "{doc.title}"</h1>
        <p className="muted">
          The file was moved, renamed or deleted outside AuthorsNote. It was last saved at:
        </p>
        <div className="path-box"><Icon name="file" /> <span>{doc.filePath}</span></div>
        <div className="setting-actions">
          <button className="btn primary" onClick={() => actions.relocate(doc.id).catch(report)}>Find the file…</button>
          <button
            className="btn"
            onClick={() => {
              if (confirm(`Remove "${doc.title}" from your document list?`)) actions.removeFromList(doc.id).then(() => navigate('/'), report);
            }}
          >
            Remove from list
          </button>
        </div>
      </div>
    </div>
  );
}
