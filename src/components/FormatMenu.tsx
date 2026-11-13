import type { Editor } from '@tiptap/react';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { applyDocFormat, describeFormat, DOC_FORMATS, FORMAT_IDS, type DocFormat } from '../lib/docFormats';

/** The toolbar's Format button. Choosing a format, even the current one, tidies the document again. */
export function FormatMenu({ editor, current, onNotice }: {
  editor: Editor;
  current: DocFormat | null;
  onNotice: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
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

  const choose = (format: DocFormat) => {
    setOpen(false);
    onNotice(describeFormat(applyDocFormat(editor, format)));
    editor.commands.focus();
  };

  return (
    <div className="menu" ref={ref}>
      <button
        type="button"
        className="tb-btn"
        onMouseDown={(e) => e.preventDefault()} // keep the editor selection
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Document format: indents, spacing and blank lines"
        aria-label={`Document format: ${current ? DOC_FORMATS[current].label : 'none chosen'}`}
      >
        <Icon name="fanfic" /> <span className="tb-label">{current ? DOC_FORMATS[current].label : 'Format'}</span>
      </button>
      {open && (
        <div className="menu-list left format-menu" role="menu" aria-label="Document format">
          {FORMAT_IDS.map((id) => (
            <button
              key={id}
              type="button"
              role="menuitemradio"
              aria-checked={id === current}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(id)}
            >
              {DOC_FORMATS[id].label}
              <small>{DOC_FORMATS[id].summary}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
