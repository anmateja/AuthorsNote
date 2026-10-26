import { useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { IMPORT_ACCEPT, importFile } from '../lib/importers';
import { actions } from '../lib/store';
import { fmtNum } from '../lib/dates';

/** Opens a file picker, imports the file as a new document, credits its words to today, then opens it. */
export function ImportButton({ className = 'btn', children }: { className?: string; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const { title, content, wordCount } = await importFile(file);
      const id = actions.importDoc(title, content, wordCount);
      navigate(`/write/${id}`, { state: { notice: `Imported "${file.name}" — ${fmtNum(wordCount)} words added to today.` } });
    } catch (e) {
      alert(e instanceof Error ? e.message : `Could not import ${file.name}.`);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <>
      <button className={className} onClick={() => input.current?.click()} disabled={busy}>
        {busy ? 'Importing…' : children}
      </button>
      <input
        ref={input}
        type="file"
        accept={IMPORT_ACCEPT}
        hidden
        onChange={(e) => onFile(e.target.files?.[0])}
      />
    </>
  );
}
