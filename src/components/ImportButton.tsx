import { useRef, useState, type ReactNode } from 'react';
import { IMPORT_ACCEPT } from '../lib/exportFormats';
import { isDesktop } from '../lib/desktop';
import { useDocCommands } from '../lib/useDocCommands';

/** Opens a file picker, imports the file as a new document, credits its words to today, then opens it. */
export function ImportButton({ className = 'btn', projectId = null, children }: {
  className?: string;
  /** Import into this project. */
  projectId?: string | null;
  children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { importFromFile, importViaDialog } = useDocCommands();
  const [busy, setBusy] = useState(false);

  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await task();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Could not import that file.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const onClick = () => (isDesktop ? run(() => importViaDialog(projectId)) : input.current?.click());

  return (
    <>
      <button className={className} onClick={onClick} disabled={busy}>
        {busy ? 'Importing…' : children}
      </button>
      {!isDesktop && (
        <input
          ref={input}
          type="file"
          accept={IMPORT_ACCEPT}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) run(() => importFromFile(file, projectId));
          }}
        />
      )}
    </>
  );
}
