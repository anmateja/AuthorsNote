import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Editor } from '@tiptap/react';
import { countWords } from '../lib/wordcount';
import { fmtNum } from '../lib/dates';
import { isDesktop } from '../lib/desktop';

interface MenuState { x: number; y: number; words: number }

/**
 * Browser only: wraps the editor and replaces the browser's right-click menu
 * with ours when the click lands on selected text. Elsewhere the browser's menu
 * (spelling, paste, …) is kept. The desktop app builds one native menu with all
 * of this instead (electron/main.mjs), so there this component does nothing.
 */
export function EditorContextMenu({ editor, children }: { editor: Editor | null; children: ReactNode }) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e instanceof MouseEvent && ref.current?.contains(e.target as Node)) return;
      setMenu(null);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('blur', close);
    document.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
      window.removeEventListener('blur', close);
      document.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  const onContextMenu = (e: React.MouseEvent) => {
    if (isDesktop || !editor || !editor.view.dom.contains(e.target as Node)) return;
    const { from, to, empty } = editor.state.selection;
    if (empty) return;
    const pos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos;
    if (pos === undefined || pos < from || pos > to) return;
    e.preventDefault();
    const words = countWords(editor.state.doc.textBetween(from, to, '\n', '\n'));
    // Keep the menu inside the viewport.
    const x = Math.min(e.clientX, window.innerWidth - 300);
    const y = Math.min(e.clientY, window.innerHeight - 150);
    setMenu({ x, y, words });
  };

  const run = (fn: () => unknown) => {
    setMenu(null);
    void fn();
  };

  /** Cut goes through the editor's normal cut handling, so it counts like any deletion. */
  const cut = () => {
    editor!.commands.focus();
    document.execCommand('cut');
  };

  /** Replaces the selection with the clipboard. */
  const paste = async () => {
    // A web page may only read plain text from the clipboard, and the browser may ask permission.
    try {
      const lines = (await navigator.clipboard.readText()).split(/\r?\n/);
      // One line goes in as text; several become paragraphs, as with Ctrl+V.
      const content = lines.length === 1
        ? lines[0]
        : lines.map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] }));
      editor!.chain().focus().insertContent(content).run();
    } catch {
      alert('Your browser blocked pasting from this menu. Press Ctrl+V to paste instead.');
    }
  };

  const wordLabel = (n: number) => `${fmtNum(n)} word${n === 1 ? '' : 's'}`;

  return (
    <div onContextMenu={onContextMenu}>
      {children}
      {menu && editor && (
        <div ref={ref} className="menu-list context-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          <button role="menuitem" onClick={() => run(cut)}>
            Cut <kbd>Ctrl+X</kbd>
          </button>
          <button role="menuitem" onClick={() => run(() => { editor.commands.focus(); document.execCommand('copy'); })}>
            Copy <kbd>Ctrl+C</kbd>
          </button>
          <button role="menuitem" onClick={() => run(paste)}>
            Paste <kbd>Ctrl+V</kbd>
          </button>
          <div className="menu-sep" role="separator" />
          <button role="menuitem" onClick={() => run(() => editor.chain().focus().deleteSelection().run())}>
            Delete
            <small>{wordLabel(menu.words)}, subtracted from today's count</small>
          </button>
          <button role="menuitem" onClick={() => run(() => editor.chain().focus().deleteSelectionKeepCredit().run())}>
            Delete, keep word credit
            <small>Today's count stays the same · Ctrl+Shift+Backspace</small>
          </button>
        </div>
      )}
    </div>
  );
}
