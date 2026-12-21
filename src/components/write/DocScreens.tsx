/**
 * What the editor page shows instead of a document that can't be opened, or not safely.
 */
import { useNavigate } from 'react-router-dom';
import { Icon } from '../Icon';
import { MessageCard } from '../MessageCard';
import { actions, type WritingDoc } from '../../lib/store';

export function DocNotFound() {
  return (
    <MessageCard title="Document not found" backHome>
      <p className="muted">It may have been deleted, or it was saved in a different browser.</p>
    </MessageCard>
  );
}

/** Browser: another tab has the document open. See docLock.ts. */
export function OpenElsewhere({ doc }: { doc: WritingDoc }) {
  return (
    <MessageCard title={`"${doc.title}" is open in another tab`} backHome>
      <p className="muted">
        It will open here as soon as you close it there. Keeping it to one tab at a time stops the two
        overwriting each other's work.
      </p>
    </MessageCard>
  );
}

/** The document holds something the editor would drop. See contentCheck.ts. */
export function CantOpen({ doc }: { doc: WritingDoc }) {
  return (
    <MessageCard title={`Can't open "${doc.title}"`} backHome>
      <p className="muted">
        It holds something this copy of AuthorsNote doesn't understand, perhaps because it was saved by a newer
        copy. It hasn't been changed. If there's an update, try again after installing it.
      </p>
    </MessageCard>
  );
}

/** Desktop: the document's file was moved, renamed or deleted outside the app, or can't be read. */
export function MissingFile({ doc }: { doc: WritingDoc }) {
  const navigate = useNavigate();
  const report = (e: unknown) => alert(e instanceof Error ? e.message : String(e));
  if (!doc.filePath) {
    // The browser app, where the text is in the browser's storage.
    return (
      <MessageCard title={`Can't open "${doc.title}"`}>
        <p className="muted">Its text couldn't be read from this browser's storage. Nothing has been changed or deleted.</p>
        {doc.unreadable && <p className="muted">{doc.unreadable}</p>}
        <div className="setting-actions">
          <button className="btn primary" onClick={() => actions.refreshDoc(doc.id).catch(report)}>Try again</button>
        </div>
      </MessageCard>
    );
  }
  if (doc.unreadable) {
    return (
      <MessageCard title={`Can't open "${doc.title}"`}>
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
      </MessageCard>
    );
  }
  return (
    <MessageCard title={`Can't find "${doc.title}"`}>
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
    </MessageCard>
  );
}
