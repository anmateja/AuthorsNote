import type { Editor } from '@tiptap/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { CustomFormatDialog } from './CustomFormatDialog';
import {
  applyDocFormat, describeFormat, DOC_FORMATS, FORMAT_IDS, newCustomFormat,
  type BuiltInFormat, type CustomFormat, type FormatSpec,
} from '../lib/docFormats';
import { firstFont } from '../lib/fonts';
import { actions, newId, useAppStore } from '../lib/store';

/**
 * The toolbar's Format button: the built-in formats, the writer's saved custom
 * formats, and a way to make a new one. Choosing a format, even the current
 * one, tidies the document again, and brings a custom one up to date.
 */
export function FormatMenu({ editor, current, onNotice }: {
  editor: Editor;
  current: FormatSpec | null;
  onNotice: (message: string) => void;
}) {
  const customFormats = useAppStore((s) => s.settings.customFormats);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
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

  const choose = (format: BuiltInFormat | CustomFormat) => {
    setOpen(false);
    onNotice(describeFormat(applyDocFormat(editor, format)));
    editor.commands.focus();
  };

  const closeDialog = useCallback(() => setCreating(false), []);

  const isCurrent = (id: string) => (current?.format === 'custom' ? current.customId === id : current?.format === id);

  return (
    <div className="menu" ref={ref}>
      <button
        type="button"
        className="tb-btn"
        onMouseDown={(e) => e.preventDefault()} // keep the editor selection
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Document format: font, indents, spacing and blank lines"
        aria-label={`Document format: ${current?.name ?? 'none chosen'}`}
      >
        <Icon name="fanfic" /> <span className="tb-label">{current?.name ?? 'Format'}</span>
      </button>
      {open && (
        <div className="menu-list left format-menu" role="menu" aria-label="Document format">
          {FORMAT_IDS.map((id) => (
            <button key={id} type="button" role="menuitemradio" aria-checked={isCurrent(id)}
              onMouseDown={(e) => e.preventDefault()} onClick={() => choose(id)}>
              {DOC_FORMATS[id].label}
              <small>{DOC_FORMATS[id].summary}</small>
            </button>
          ))}
          {customFormats.length > 0 && <div className="menu-sep" role="separator" />}
          {customFormats.map((f) => (
            <button key={f.id} type="button" role="menuitemradio" aria-checked={isCurrent(f.id)}
              onMouseDown={(e) => e.preventDefault()} onClick={() => choose(f)}>
              {f.name}
              <small>{summarize(f)}</small>
            </button>
          ))}
          <div className="menu-sep" role="separator" />
          <button type="button" role="menuitem" onMouseDown={(e) => e.preventDefault()}
            onClick={() => { setOpen(false); setCreating(true); }}>
            Create custom format…
          </button>
        </div>
      )}
      {creating && createPortal(
        <CustomFormatDialog
          initial={newCustomFormat(newId())}
          heading="New custom format"
          saveLabel="Save and use"
          onClose={closeDialog}
          onSave={(f) => {
            setCreating(false);
            choose(actions.saveCustomFormat(f));
          }}
        />,
        document.body,
      )}
    </div>
  );
}

/** A custom format in a few words, for menus and lists. */
export function summarize(f: CustomFormat): string {
  const font = firstFont(f.font) ?? 'Default font';
  const size = f.fontSizePt ? ` ${f.fontSizePt} pt` : '';
  const spacing = f.lineSpacing === 1 ? 'single-spaced' : f.lineSpacing === 2 ? 'double-spaced' : `${f.lineSpacing} spacing`;
  const indent = f.indentIn ? `${f.indentIn}" indents` : 'no indents';
  const gap = f.blankLine ? ', blank lines' : f.spaceBetweenPt ? `, ${f.spaceBetweenPt} pt between paragraphs` : '';
  return `${font}${size}, ${indent}, ${spacing}${gap}`;
}
