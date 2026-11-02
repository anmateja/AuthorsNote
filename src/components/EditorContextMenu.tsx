import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Editor } from '@tiptap/react';
import { countWords } from '../lib/wordcount';
import { fmtNum } from '../lib/dates';

interface MenuState { x: number; y: number; words: number }

/**
 * Wraps the editor and replaces the browser's right-click menu with ours when
 * the click lands on selected text. Elsewhere the native menu (spellcheck etc.) is kept.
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
    if (!editor || !editor.view.dom.contains(e.target as Node)) return;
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

  const run = (fn: () => void) => {
    fn();
    setMenu(null);
  };

  const wordLabel = (n: number) => `${fmtNum(n)} word${n === 1 ? '' : 's'}`;

  return (
    <div onContextMenu={onContextMenu}>
      {children}
      {menu && editor && (
        <div ref={ref} className="menu-list context-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          <button role="menuitem" onClick={() => run(() => { editor.commands.focus(); document.execCommand('copy'); })}>
            Copy
          </button>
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
