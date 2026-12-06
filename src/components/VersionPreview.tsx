import { EditorContent, useEditor } from '@tiptap/react';
import { baseExtensions } from '../lib/extensions';
import { versionLabel, type Snapshot, type VersionMeta } from '../lib/versions';
import { Icon } from './Icon';

/**
 * Shows a saved version beside the document. It's a separate read-only editor,
 * not the writing one, so it has no saving or word credit and can't change
 * anything. Text can be selected and copied from it into the document.
 */
export function VersionPreview({ version, snapshot, onRestore, onClose }: {
  version: VersionMeta;
  snapshot: Snapshot;
  onRestore: () => void;
  onClose: () => void;
}) {
  const editor = useEditor({
    extensions: baseExtensions,
    content: snapshot.content,
    editable: false,
    editorProps: { attributes: { class: 'prose', spellcheck: 'false', 'aria-label': `Preview of ${versionLabel(version)}` } },
  });

  return (
    <section className="version-preview" aria-label="Version preview">
      <div className="version-preview-head">
        <span className="version-preview-title">Read-only: <strong>{versionLabel(version)}</strong></span>
        <div className="version-preview-actions">
          <button className="btn" onClick={onRestore}>Restore this version</button>
          <button className="btn ghost" title="Close preview" aria-label="Close preview" onClick={onClose}><Icon name="close" /></button>
        </div>
      </div>
      <div className="paper-scroll">
        <div className="paper">
          <EditorContent editor={editor} />
        </div>
      </div>
    </section>
  );
}
