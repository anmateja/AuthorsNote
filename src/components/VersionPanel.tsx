import { useEffect, useState } from 'react';
import { actions } from '../lib/store';
import { fmtNum } from '../lib/dates';
import { searchVersions, versionDate, versionLabel, wordDeltaLabel, type VersionMeta } from '../lib/versions';
import { Icon } from './Icon';
import { SaveVersionDialog } from './SaveVersionDialog';

function Entry({ version, previewing, onPreview, onRestore, onEdit, onDelete }: {
  version: VersionMeta;
  previewing: boolean;
  onPreview: () => void;
  onRestore: () => void;
  /** Saved versions can be renamed and deleted. Recovery points can't. */
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const label = versionLabel(version);
  const delta = wordDeltaLabel(version.wordDelta);
  const named = !!version.name.trim();
  return (
    <li className={`version-entry${previewing ? ' previewing' : ''}`}>
      <div className="version-name">{label}</div>
      <div className="version-facts">
        {named && <>{versionDate(version.createdAt)} · </>}
        {fmtNum(version.wordCount)} {version.wordCount === 1 ? 'word' : 'words'}
        {delta && <> · {delta}</>}
      </div>
      {(version.location || version.excerpt) && (
        <div className="version-change">
          {version.location && <>{version.location}{version.excerpt && ': '}</>}
          {version.excerpt && <>{version.excerptRemoved && 'Removed '}“{version.excerpt}”</>}
        </div>
      )}
      {version.note && <div className="version-note">{version.note}</div>}
      <div className="version-actions">
        <button className="link-btn" aria-label={`Preview ${label}`} onClick={onPreview}>Preview</button>
        <button className="link-btn" aria-label={`Restore ${label}`} onClick={onRestore}>Restore</button>
        {onEdit && <button className="link-btn" aria-label={`Rename ${label}`} onClick={onEdit}>Rename</button>}
        {onDelete && <button className="link-btn" aria-label={`Delete ${label}`} onClick={onDelete}>Delete</button>}
      </div>
    </li>
  );
}

/**
 * The list of a document's versions: the ones the writer saved, with the ones
 * the app saved folded away below. `refresh` goes up when a version has been added.
 */
export function VersionPanel({ docId, refresh, previewingId, onSaveNew, onPreview, onRestore, onClose, onError }: {
  docId: string;
  refresh: number;
  previewingId: string | null;
  onSaveNew: () => void;
  onPreview: (version: VersionMeta) => void;
  onRestore: (version: VersionMeta) => void;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const [versions, setVersions] = useState<VersionMeta[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<VersionMeta | null>(null);
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    let stale = false;
    actions.listVersions(docId).then(
      (list) => { if (!stale) { setVersions(list); setFailed(null); } },
      (e) => { if (!stale) setFailed(e instanceof Error ? e.message : String(e)); },
    );
    return () => { stale = true; };
  }, [docId, refresh, changes]);

  const reload = () => setChanges((n) => n + 1);
  const report = (what: string) => (e: unknown) => onError(`${what}: ${e instanceof Error ? e.message : e}`);

  const remove = (version: VersionMeta) => {
    if (!confirm(`Delete the version "${versionLabel(version)}"? This can't be undone, but your document won't change.`)) return;
    actions.deleteVersion(docId, version.id).then(reload, report("Couldn't delete the version"));
  };

  const saved = searchVersions((versions ?? []).filter((v) => v.kind === 'saved'), query);
  const recovery = searchVersions((versions ?? []).filter((v) => v.kind === 'recovery'), query);

  return (
    <aside className="version-panel" aria-label="Versions">
      <div className="version-panel-head">
        <h2>Versions</h2>
        <button className="btn ghost" title="Close versions" aria-label="Close versions" onClick={onClose}><Icon name="close" /></button>
      </div>
      <button className="btn primary" onClick={onSaveNew}>Save version…</button>
      {failed ? (
        <p className="muted" role="alert">Version history isn't available: {failed}</p>
      ) : !versions ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          {versions.length > 0 && (
            <input
              className="version-search"
              type="search"
              placeholder="Search names and notes"
              aria-label="Search names and notes"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          {saved.length > 0 ? (
            <ul className="version-list" aria-label="Saved versions">
              {saved.map((v) => (
                <Entry
                  key={v.id}
                  version={v}
                  previewing={v.id === previewingId}
                  onPreview={() => onPreview(v)}
                  onRestore={() => onRestore(v)}
                  onEdit={() => setEditing(v)}
                  onDelete={() => remove(v)}
                />
              ))}
            </ul>
          ) : (
            <p className="muted">
              {query ? 'No saved versions match.' : 'Save a version to mark a point you may want to come back to, such as a finished draft or the moment before a big rewrite.'}
            </p>
          )}
          {recovery.length > 0 && (
            <details className="version-recovery">
              <summary>Recovery points ({recovery.length})</summary>
              <ul className="version-list" aria-label="Recovery points">
                {recovery.map((v) => (
                  <Entry
                    key={v.id}
                    version={v}
                    previewing={v.id === previewingId}
                    onPreview={() => onPreview(v)}
                    onRestore={() => onRestore(v)}
                  />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      {editing && (
        <SaveVersionDialog
          heading="Rename version"
          saveLabel="Save"
          initial={{ name: editing.name, note: editing.note }}
          existing={versions ?? []}
          onClose={() => setEditing(null)}
          onSave={(details) => {
            const version = editing;
            setEditing(null);
            actions.updateVersion(docId, version, details).then(reload, report("Couldn't rename the version"));
          }}
        />
      )}
    </aside>
  );
}
