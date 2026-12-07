import { useEditorState, type Editor } from '@tiptap/react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from './Icon';
import { fmtNum } from '../lib/dates';
import { closeFind, describeReplaceAll, getFind, replaceAll, replaceCurrent, setFind, stepFind } from '../lib/findReplace';

/** `opened` goes up each time the writer asks for this bar, even if it's already showing. */
export function FindBar({ editor, opened, onClose, onNotice, onBeforeReplaceAll }: {
  editor: Editor;
  opened: number;
  onClose: () => void;
  onNotice: (message: string) => void;
  /** Runs before Replace all changes anything. */
  onBeforeReplaceAll: () => void;
}) {
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(true);
  const findInput = useRef<HTMLInputElement>(null);

  const { count, current } = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const find = getFind(e.state);
      return { count: find.matches.length, current: find.current };
    },
  });

  // Words copied in from the document are selected once they show in the box,
  // so typing replaces them. (This effect has to come before the one below.)
  // Both run before the browser can handle another key. Otherwise the box could take
  // the cursor, then have what was just typed overwritten when the words arrive.
  const prefilled = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (prefilled.current === query) findInput.current?.select();
    prefilled.current = null;
  }, [query]);

  // Start from the selected words, as most find boxes do.
  useLayoutEffect(() => {
    const { from, to } = editor.state.selection;
    const selected = editor.state.doc.textBetween(from, to, '\n');
    if (selected && !selected.includes('\n')) {
      setQuery(selected);
      prefilled.current = selected;
    }
    findInput.current?.focus();
    findInput.current?.select();
  }, [opened, editor]);

  useEffect(() => setFind(editor, { query, matchCase, wholeWord }), [editor, query, matchCase, wholeWord]);

  // Bring the current match into view, but leave the page alone while the writer is typing in it.
  useEffect(() => {
    if (editor.view.hasFocus()) return;
    editor.view.dom.querySelector('.find-current')?.scrollIntoView?.({ block: 'center' });
  }, [editor, count, current]);

  const close = () => {
    closeFind(editor);
    onClose();
  };

  const replaceEvery = () => {
    onBeforeReplaceAll();
    const replaced = replaceAll(editor, replacement);
    if (replaced) onNotice(describeReplaceAll(replaced));
    findInput.current?.focus(); // the button is about to be disabled, which would drop focus
  };

  const onEnter = (action: (e: KeyboardEvent) => void) => (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    action(e);
  };

  const none = count === 0;

  return (
    <div
      className="find-bar"
      role="search"
      aria-label="Find and replace"
      onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
    >
      <div className="find-row">
        <input
          ref={findInput}
          className="find-input"
          value={query}
          placeholder="Find"
          aria-label="Find"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onEnter((e) => stepFind(editor, e.shiftKey ? -1 : 1))}
        />
        <span className={`find-count${query && none ? ' none' : ''}`} aria-live="polite">
          {query && (none ? 'No matches' : `${fmtNum(current + 1)} of ${fmtNum(count)}`)}
        </span>
        <button type="button" className="btn ghost" disabled={none} onClick={() => stepFind(editor, -1)}>Previous</button>
        <button type="button" className="btn ghost" disabled={none} onClick={() => stepFind(editor, 1)}>Next</button>
      </div>
      <div className="find-row">
        <input
          className="find-input"
          value={replacement}
          placeholder="Replace with"
          aria-label="Replace with"
          onChange={(e) => setReplacement(e.target.value)}
          onKeyDown={onEnter(() => replaceCurrent(editor, replacement))}
        />
        <button type="button" className="btn ghost" disabled={none} onClick={() => replaceCurrent(editor, replacement)}>Replace</button>
        <button type="button" className="btn ghost" disabled={none} onClick={replaceEvery}>Replace all</button>
      </div>
      <div className="find-row">
        <label className="find-option">
          <input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /> Whole words
        </label>
        <label className="find-option">
          <input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Match case
        </label>
      </div>
      <button type="button" className="tb-btn find-close" title="Close find (Esc)" aria-label="Close find" onClick={close}>
        <Icon name="close" />
      </button>
    </div>
  );
}
