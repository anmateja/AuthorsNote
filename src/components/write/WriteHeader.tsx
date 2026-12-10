import { Link, useNavigate } from 'react-router-dom';
import type { Editor } from '@tiptap/react';
import { ExportMenu } from '../ExportMenu';
import { ImportButton } from '../ImportButton';
import { SplitMenu } from '../SplitMenu';
import { Icon } from '../Icon';
import { actions, useAppStore, useSaveState, type WritingDoc } from '../../lib/store';
import { desktop, fileName, isDesktop } from '../../lib/desktop';
import { FOCUS_SHORTCUT } from '../../lib/focusMode';

/**
 * A document's title, whether it's saved, and its buttons. With one document it's at
 * the top of the page; side by side, each side has its own, with icons only.
 */
export function WriteHeader({ doc, editor, saved, partnerId, versionsOpen, onToggleVersions, onSaveAs, getDoc, onFocusMode }: {
  doc: WritingDoc;
  editor: Editor | null;
  /** The editor has nothing waiting to be handed to the store. */
  saved: boolean;
  /** The document on the other side, when two are showing. */
  partnerId: string | null;
  versionsOpen: boolean;
  onToggleVersions: () => void;
  onSaveAs: () => void;
  /** The document as it is now, for exporting: what the editor holds is saved first. */
  getDoc: () => WritingDoc;
  onFocusMode: (on: boolean) => void;
}) {
  const split = partnerId !== null;
  const navigate = useNavigate();
  const saveState = useSaveState(doc.id);
  const project = useAppStore((s) => (doc.projectId ? s.projects[doc.projectId] : undefined));

  return (
    <div className="write-header">
      {project && <Link className="crumb" to={`/projects/${project.id}`}>{project.name} ›</Link>}
      <input
        className="title-input"
        defaultValue={doc.title}
        aria-label="Document title"
        onBlur={(e) => actions.renameDoc(doc.id, e.target.value.trim() || 'Untitled document')}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); editor?.commands.focus(); } }}
      />
      <span className={`save-state ${saved ? '' : 'pending'}`}>
        {!saved || saveState === 'saving' ? 'Saving…' : saveState === 'failed' ? <span className="save-failed">Not saved</span> : doc.filePath ? (
          <button className="link-btn" title={`${doc.filePath}
Click to show in folder`} onClick={() => desktop!.showInFolder(doc.filePath!)}>
            Saved to {fileName(doc.filePath)}
          </button>
        ) : 'Saved to this browser'}
      </span>
      <div className="write-header-actions">
        {isDesktop && <button className="btn ghost" onClick={onSaveAs}>Save as…</button>}
        {!split && <ImportButton className="btn ghost"><Icon name="upload" /> Import</ImportButton>}
        <button
          className="btn ghost"
          title={`Versions: save and return to earlier versions of this document${isDesktop ? ' (F5 saves one)' : ''}`}
          aria-label={split ? 'Versions' : undefined}
          aria-pressed={versionsOpen}
          onClick={onToggleVersions}
        >
          <Icon name="history" />{!split && ' Versions'}
        </button>
        <ExportMenu getDoc={getDoc} label={split ? '' : undefined} className={split ? 'btn ghost' : undefined} />
        <button
          className="btn ghost"
          title={`Focus mode: hide everything but the page (${FOCUS_SHORTCUT})`}
          aria-label={split ? 'Focus mode' : undefined}
          onClick={() => onFocusMode(true)}
        >
          <Icon name="focus" />{!split && ' Focus'}
        </button>
        {split ? (
          <button
            className="btn ghost"
            title="Close this side"
            aria-label={`Close ${doc.title}`}
            onClick={() => navigate(`/write/${partnerId}`)}
          >
            <Icon name="close" />
          </button>
        ) : (
          <SplitMenu docId={doc.id} />
        )}
      </div>
    </div>
  );
}
