import { useEffect, useRef, useState, type FormEvent } from 'react';
import { nameInUse, type VersionMeta } from '../lib/versions';

/**
 * Names a new version, or renames one. A version needs no name, since the list
 * shows its date and an excerpt, and names may repeat, since those also tell
 * entries apart. Reusing a name gets a mention, in case it wasn't meant.
 */
export function SaveVersionDialog({ heading, saveLabel, initial, existing, onSave, onClose }: {
  heading: string;
  saveLabel: string;
  initial?: { name: string; note: string };
  /** The versions to check a name against. */
  existing: Pick<VersionMeta, 'kind' | 'name'>[];
  onSave: (details: { name: string; note: string }) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameInput.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({ name: name.trim(), note: note.trim() });
  };

  const repeated = name.trim() !== initial?.name.trim() && nameInUse(existing, name);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="modal card version-dialog" role="dialog" aria-modal="true" aria-labelledby="version-dialog-title" onSubmit={submit}>
        <h2 id="version-dialog-title" className="section-title">{heading}</h2>
        <label className="field">
          <span>Name</span>
          <input ref={nameInput} value={name} maxLength={120} aria-describedby="version-name-hint" onChange={(e) => setName(e.target.value)} />
        </label>
        <small id="version-name-hint" className="version-name-hint" aria-live="polite">
          {repeated ? 'Another version has this name. You can still use it.' : 'Optional. Without one, the date is shown.'}
        </small>
        <label className="field">
          <span>Note (optional)</span>
          <textarea value={note} rows={3} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{saveLabel}</button>
        </div>
      </form>
    </div>
  );
}
