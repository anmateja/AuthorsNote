import { useEffect, useRef, useState } from 'react';
import { actions, type Project } from '../lib/store';
import { fmtNum } from '../lib/dates';
import {
  projectVersionLabel, projectVersionWords, type ProjectVersion, type RestoreItem,
} from '../lib/projectVersions';
import { versionDate } from '../lib/versions';
import { SaveVersionDialog } from './SaveVersionDialog';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const count = (n: number, one: string) => `${fmtNum(n)} ${one}${n === 1 ? '' : 's'}`;

/** Marks the whole project, and takes it back to how it was. Each document's own versions are in its Versions panel. */
export function ProjectVersions({ project, empty }: { project: Project; empty: boolean }) {
  const [versions, setVersions] = useState<ProjectVersion[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [changes, setChanges] = useState(0);
  const [dialog, setDialog] = useState<{ type: 'save' } | { type: 'rename' | 'restore'; version: ProjectVersion } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [undo, setUndo] = useState<ProjectVersion | null>(null);
  const noticeEl = useRef<HTMLParagraphElement>(null);

  // The dialog that led here can be some way up or down the page.
  useEffect(() => {
    if (notice) noticeEl.current?.scrollIntoView?.({ block: 'center' });
  }, [notice]);

  useEffect(() => {
    let stale = false;
    actions.listProjectVersions(project.id).then(
      (list) => { if (!stale) { setVersions(list); setFailed(null); } },
      (e) => { if (!stale) setFailed(message(e)); },
    );
    return () => { stale = true; };
  }, [project.id, changes]);

  const reload = () => setChanges((n) => n + 1);
  const closeDialog = () => setDialog(null);

  /** One thing at a time, with what became of it shown under the heading. */
  const run = async (what: () => Promise<string>, onFail: string) => {
    setBusy(true);
    setNotice(null);
    setUndo(null);
    try {
      setNotice(await what());
    } catch (e) {
      setNotice(`${onFail} ${message(e)}`);
    } finally {
      setBusy(false);
      reload();
    }
  };

  const save = (details: { name: string; note: string }) => {
    closeDialog();
    void run(async () => {
      const version = await actions.saveProjectVersion(project.id, details);
      const left = version.skipped.length ? ` Left out, because their files can't be found: ${version.skipped.join(', ')}.` : '';
      return `Saved ${count(version.entries.length, 'document')} as "${projectVersionLabel(version)}".${left}`;
    }, "Couldn't save the project version, so nothing was added to the list.");
  };

  const restore = (version: ProjectVersion, historyIds: string[]) => {
    closeDialog();
    void run(async () => {
      const done = await actions.restoreProjectVersion(project.id, version.id, historyIds);
      setUndo(done.before);
      const parts = [`Restored ${count(done.restored + done.broughtBack, 'document')} from "${projectVersionLabel(version)}". Today's word count hasn't changed.`];
      if (done.failed.length) parts.push(`Couldn't bring back: ${done.failed.join(', ')}.`);
      return parts.join(' ');
    }, "Couldn't restore that project version, so your documents haven't changed.");
  };

  /** Everything the restore changed goes back. A document it brought back stays, since nothing's lost by keeping it. */
  const undoRestore = (before: ProjectVersion) => {
    void run(async () => {
      const done = await actions.restoreProjectVersion(project.id, before.id, before.entries.map((e) => e.historyId));
      return `Put ${count(done.restored, 'document')} back as they were. Today's word count hasn't changed.`;
    }, "Couldn't undo the restore, so your documents haven't changed.");
  };

  const rename = (version: ProjectVersion, details: { name: string; note: string }) => {
    closeDialog();
    actions.updateProjectVersion(project.id, version, details).then(reload, (e) => setNotice(`Couldn't rename it. ${message(e)}`));
  };

  const remove = (version: ProjectVersion) => {
    const label = projectVersionLabel(version);
    if (!confirm(`Delete the project version "${label}"? Your documents and their own versions won't change, but a deleted document that only this version could bring back would be gone for good.`)) return;
    setNotice(null);
    setUndo(null);
    actions.deleteProjectVersion(project.id, version.id).then(reload, (e) => setNotice(`Couldn't delete it. ${message(e)}`));
  };

  const list = versions ?? [];
  const forDialog = list.map((v) => ({ kind: 'saved' as const, name: v.name }));

  return (
    <section className="card settings-section">
      <div className="section-head">
        <h2 className="section-title">Project versions</h2>
        <span className="section-actions">
          <button className="btn small primary" disabled={busy || empty} onClick={() => setDialog({ type: 'save' })}>
            Save project version…
          </button>
        </span>
      </div>
      <p className="muted project-versions-intro">
        Mark the whole project, such as when a draft is finished, and go back to it later. Each document also gets a saved version.
      </p>
      {busy && <p className="muted" role="status">Working…</p>}
      {notice && (
        <p ref={noticeEl} className="project-versions-notice" role="status">
          {notice}
          {undo && <> <button className="link-btn" onClick={() => undoRestore(undo)}>Undo this restore</button></>}
        </p>
      )}
      {failed ? (
        <p className="muted">Couldn't load this project's versions. {failed}</p>
      ) : versions === null ? (
        <p className="muted">Loading…</p>
      ) : list.length === 0 ? (
        <p className="muted">{empty ? 'Add a document first, then you can save a version of the project.' : 'No project versions yet.'}</p>
      ) : (
        <ul className="version-list" aria-label="Project versions">
          {list.map((version) => {
            const label = projectVersionLabel(version);
            return (
              <li className="version-entry" key={version.id}>
                <div className="version-name">{label}</div>
                <div className="version-facts">
                  {version.name.trim() && <>{versionDate(version.createdAt)} · </>}
                  {count(version.entries.length, 'document')} · {count(projectVersionWords(version), 'word')}
                </div>
                {version.note && <div className="version-note">{version.note}</div>}
                <div className="version-actions">
                  <button className="link-btn" disabled={busy} aria-label={`Restore ${label}`} onClick={() => setDialog({ type: 'restore', version })}>Restore…</button>
                  <button className="link-btn" disabled={busy} aria-label={`Rename ${label}`} onClick={() => setDialog({ type: 'rename', version })}>Rename</button>
                  <button className="link-btn" disabled={busy} aria-label={`Delete ${label}`} onClick={() => remove(version)}>Delete</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {dialog?.type === 'save' && (
        <SaveVersionDialog heading="Save project version" saveLabel="Save project version" existing={forDialog} onSave={save} onClose={closeDialog} />
      )}
      {dialog?.type === 'rename' && (
        <SaveVersionDialog
          heading="Rename project version"
          saveLabel="Save"
          initial={{ name: dialog.version.name, note: dialog.version.note }}
          existing={forDialog}
          onSave={(details) => rename(dialog.version, details)}
          onClose={closeDialog}
        />
      )}
      {dialog?.type === 'restore' && (
        <RestoreDialog project={project} version={dialog.version} onRestore={(ids) => restore(dialog.version, ids)} onClose={closeDialog} />
      )}
    </section>
  );
}

/** Says what restoring would change, document by document, and lets the writer leave some out. */
function RestoreDialog({ project, version, onRestore, onClose }: {
  project: Project;
  version: ProjectVersion;
  onRestore: (historyIds: string[]) => void;
  onClose: () => void;
}) {
  const [items, setItems] = useState<RestoreItem[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [left, setLeft] = useState<Set<string>>(new Set());
  const label = projectVersionLabel(version);

  useEffect(() => {
    let stale = false;
    actions.previewProjectRestore(project.id, version.id).then(
      (plan) => { if (!stale) setItems(plan); },
      (e) => { if (!stale) setFailed(message(e)); },
    );
    return () => { stale = true; };
  }, [project.id, version.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const plan = items ?? [];
  const choosable = plan.filter((i): i is Extract<RestoreItem, { kind: 'change' | 'bringBack' }> => i.kind === 'change' || i.kind === 'bringBack');
  const same = plan.filter((i) => i.kind === 'same');
  const notInVersion = plan.filter((i) => i.kind === 'notInVersion');
  const lost = plan.filter((i): i is Extract<RestoreItem, { kind: 'lost' }> => i.kind === 'lost');
  const chosen = choosable.filter((i) => !left.has(i.historyId));

  const toggle = (historyId: string) => setLeft((now) => {
    const next = new Set(now);
    if (next.has(historyId)) next.delete(historyId);
    else next.add(historyId);
    return next;
  });

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal card restore-dialog" role="dialog" aria-modal="true" aria-labelledby="restore-dialog-title">
        <h2 id="restore-dialog-title" className="section-title">Restore "{label}"</h2>
        <p className="muted">{versionDate(version.createdAt)} · {count(version.entries.length, 'document')}</p>
        {failed && <p>Couldn't work out what would change. {failed}</p>}
        {!items && !failed && <p className="muted" role="status">Checking your documents…</p>}

        {choosable.length > 0 && (
          <fieldset className="restore-group">
            <legend>Will change</legend>
            {choosable.map((item) => (
              <label key={item.historyId} className="restore-choice">
                <input type="checkbox" checked={!left.has(item.historyId)} onChange={() => toggle(item.historyId)} />
                <span className="restore-title">{item.title}</span>
                <span className="muted">
                  {item.kind === 'bringBack'
                    ? `Deleted since. Comes back as a new document, ${count(item.to, 'word')}.`
                    : `${fmtNum(item.from)} → ${count(item.to, 'word')}${item.elsewhere ? '. Now outside this project, and stays there.' : ''}`}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {items && choosable.length === 0 && !lost.length && <p>Your documents already match this version.</p>}
        {lost.length > 0 && (
          <div className="restore-group">
            <h3>Can't be restored</h3>
            <ul>{lost.map((item, i) => <li key={i}><span className="restore-title">{item.title}</span> <span className="muted">{item.reason}</span></li>)}</ul>
          </div>
        )}
        {notInVersion.length > 0 && (
          <div className="restore-group">
            <h3>Not in this version, so left as they are</h3>
            <ul>{notInVersion.map((item) => <li key={item.docId}>{item.title}</li>)}</ul>
          </div>
        )}
        {same.length > 0 && (
          <div className="restore-group">
            <h3>Already the same</h3>
            <ul>{same.map((item) => <li key={item.docId}>{item.title}</li>)}</ul>
          </div>
        )}

        {choosable.length > 0 && (
          <p className="muted restore-safety">
            What you have now is saved first as a version, so you can undo this. Today's word count won't change.
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          {choosable.length > 0 && (
            <button type="button" className="btn primary" disabled={chosen.length === 0} onClick={() => onRestore(chosen.map((i) => i.historyId))}>
              Restore {count(chosen.length, 'document')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
