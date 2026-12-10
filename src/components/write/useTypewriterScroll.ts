import { useEffect } from 'react';
import type { Editor } from '@tiptap/react';
import { typewriterDelta } from '../../lib/focusMode';

/**
 * Typewriter mode: the line being written stays at one height, and the page moves instead.
 * Typing and moving with the keys do this; clicking doesn't, so the page stays where it was put.
 * `on` is whether it applies now: in focus mode, on the active side, with typewriter mode chosen.
 */
export function useTypewriterScroll(editor: Editor | null, on: boolean) {
  useEffect(() => {
    if (!editor || editor.isDestroyed || !on) return;
    const scroller = editor.view.dom.closest<HTMLElement>('.paper-scroll');
    if (!scroller) return;
    let byKeyboard = false;
    const centre = () => {
      try {
        const { top, bottom } = editor.view.coordsAtPos(editor.state.selection.head);
        const box = scroller.getBoundingClientRect();
        const delta = typewriterDelta((top + bottom) / 2, box.top, box.height);
        if (delta) scroller.scrollTop += delta;
      } catch { /* the page isn't laid out yet */ }
    };
    const onKeyDown = () => { byKeyboard = true; };
    const onPointerDown = () => { byKeyboard = false; };
    const onSelection = () => { if (byKeyboard) centre(); };
    const dom = editor.view.dom;
    dom.addEventListener('keydown', onKeyDown);
    dom.addEventListener('pointerdown', onPointerDown);
    editor.on('selectionUpdate', onSelection);
    editor.on('update', centre);
    centre();
    return () => {
      dom.removeEventListener('keydown', onKeyDown);
      dom.removeEventListener('pointerdown', onPointerDown);
      editor.off('selectionUpdate', onSelection);
      editor.off('update', centre);
    };
  }, [editor, on]);
}
