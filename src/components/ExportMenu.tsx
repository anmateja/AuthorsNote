import { useEffect, useRef, useState } from 'react';
import { EXPORT_FORMATS, type ExportFormat } from '../lib/exportFormats';
import { actions, getState, type WritingDoc } from '../lib/store';
import { dirName, isDesktop } from '../lib/desktop';
import { Icon } from './Icon';

interface Props {
  /** Called at click time so the editor can flush unsaved changes first. */
  getDoc: () => WritingDoc | undefined;
  label?: string;
  className?: string;
  align?: 'left' | 'right';
}

export function ExportMenu({ getDoc, label = 'Export', className = 'btn', align = 'right' }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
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

  const run = async (format: ExportFormat) => {
    setOpen(false);
    const doc = getDoc();
    if (!doc) return;
    setBusy(true);
    try {
      const { exportDoc } = await import('../lib/exporters');
      await exportDoc(doc, format);
    } catch (e) {
      alert(`Export failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(false);
    }
  };

  if (isDesktop) {
    return (
      <button className={className} onClick={() => exportToDisk(getDoc, setBusy)} disabled={busy} title="Export" aria-label={label ? undefined : "Export"}>
        <Icon name="download" /> {busy ? 'Exporting…' : label ? `${label}…` : ''}
      </button>
    );
  }

  return (
    <div className="menu" ref={ref}>
      <button className={className} onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} disabled={busy} title="Export" aria-label={label ? undefined : "Export"}>
        <Icon name="download" /> {busy ? 'Exporting…' : label}
      </button>
      {open && (
        <div className={`menu-list ${align}`} role="menu">
          {EXPORT_FORMATS.map((f) => (
            <button key={f.format} role="menuitem" onClick={() => run(f.format)}>{f.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Desktop export: Windows save dialog, then write. Shared with the File › Export menu item. */
export async function exportToDisk(getDoc: () => WritingDoc | undefined, setBusy: (busy: boolean) => void = () => {}) {
  const doc = getDoc();
  if (!doc) return;
  setBusy(true);
  try {
    const { exportDocToDisk } = await import('../lib/exporters');
    const start = getState().settings.lastDir ?? (doc.filePath ? dirName(doc.filePath) : null);
    const path = await exportDocToDisk(doc, start);
    if (path) actions.setLastDir(dirName(path));
  } catch (e) {
    alert(`Export failed: ${e instanceof Error ? e.message : e}`);
  } finally {
    setBusy(false);
  }
}
