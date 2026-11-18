import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Write } from './Write';
import { actions, getState } from '../lib/store';
import { focusHelpText } from '../lib/focusMode';
import { paragraph, renderAt, resetStore } from '../../test/helpers';

beforeEach(async () => {
  await resetStore();
  actions.setTypewriterMode(false);
});
afterEach(() => { document.querySelectorAll('[role="dialog"]').forEach((d) => d.remove()); });

const page = <Routes><Route path="/write/:id" element={<Write />} /></Routes>;
const editors = () => [...document.querySelectorAll('.ProseMirror')].map((el) => (el as unknown as { editor: Editor }).editor);
const writePage = () => document.querySelector('.write-page')!;
const act2 = (fn: () => void) => act(async () => { fn(); });

async function openDoc(text = 'Once upon a time') {
  const id = await actions.createDoc('Chapter', paragraph(text), 4);
  renderAt(page, `/write/${id}`);
  await waitFor(() => expect(editors()).toHaveLength(1));
  await waitFor(() => expect(editors()[0].isFocused).toBe(true)); // it takes the cursor a moment after opening
  return editors()[0];
}

const enter = () => act2(() => screen.getByRole('button', { name: /^Focus/ }).click());
const pressEsc = () => act2(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
const pressShortcut = () => act2(() => { fireEvent.keyDown(window, { key: 'F', ctrlKey: true, shiftKey: true }); });
const inFocus = () => writePage().classList.contains('focus');

describe('entering and leaving', () => {
  it('the Focus button hides everything but the page', async () => {
    await openDoc();
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
    expect(screen.getByLabelText('Document title')).toBeInTheDocument();
    expect(document.querySelector('.status-bar')).not.toBeNull();
    await enter();
    expect(inFocus()).toBe(true);
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Document title')).not.toBeInTheDocument();
    expect(document.querySelector('.status-bar')).toBeNull();
    expect(document.querySelector('.ProseMirror')).toHaveTextContent('Once upon a time');
  });

  it('puts the cursor in the page, ready to write', async () => {
    const editor = await openDoc();
    await act2(() => (document.activeElement as HTMLElement).blur());
    await enter();
    await waitFor(() => expect(editor.isFocused).toBe(true));
  });

  it('shows a banner that says how to leave, and an info icon that says the same', async () => {
    await openDoc();
    await enter();
    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent('Press Esc, or use the × in the corner, to leave focus mode.');
    expect(banner.querySelector('p')!.textContent).toBe(focusHelpText());
    expect(screen.getByRole('tooltip').textContent).toBe(focusHelpText());
    expect(screen.getByRole('button', { name: 'How to leave focus mode' })).toBeInTheDocument();
  });

  it('shows the banner afresh each time, and the info icon stays after it closes', async () => {
    await openDoc();
    await enter();
    await act2(() => screen.getByRole('button', { name: 'Close this message' }).click());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    await pressEsc();
    await enter();
    expect(screen.getByRole('status')).toHaveTextContent('Focus mode');
  });

  it('Esc leaves, bringing everything back and the cursor to the page', async () => {
    const editor = await openDoc();
    await enter();
    await pressEsc();
    expect(inFocus()).toBe(false);
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
    expect(screen.getByLabelText('Document title')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Leave focus mode' })).not.toBeInTheDocument();
    await waitFor(() => expect(editor.isFocused).toBe(true));
  });

  it('the × in the corner leaves too', async () => {
    await openDoc();
    await enter();
    await act2(() => screen.getByRole('button', { name: 'Leave focus mode' }).click());
    expect(inFocus()).toBe(false);
  });

  it('Esc does nothing outside focus mode', async () => {
    await openDoc();
    await pressEsc();
    expect(inFocus()).toBe(false);
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
  });

  it('Ctrl+Shift+F goes in and out', async () => {
    await openDoc();
    await pressShortcut();
    expect(inFocus()).toBe(true);
    await pressShortcut();
    expect(inFocus()).toBe(false);
  });

  it('keeps what was written, and the undo history, through focus mode', async () => {
    const editor = await openDoc();
    await act2(() => { editor.commands.insertContentAt(editor.state.doc.content.size - 1, ' and more'); });
    await enter();
    await pressEsc();
    expect(editors()[0]).toBe(editor); // the editor wasn't rebuilt
    expect(editor.getText()).toBe('Once upon a time and more');
    await act2(() => screen.getByRole('button', { name: /^Undo/ }).click());
    expect(editor.getText()).toBe('Once upon a time');
  });

  it('writing in focus mode still counts and saves', async () => {
    const id = await actions.createDoc('Chapter', paragraph('one two'), 2);
    renderAt(page, `/write/${id}`);
    await waitFor(() => expect(editors()).toHaveLength(1));
    await enter();
    await act2(() => { editors()[0].commands.insertContentAt(editors()[0].state.doc.content.size - 1, ' three four'); });
    await waitFor(() => expect(getState().docs[id].wordCount).toBe(4));
  });
});

describe('Esc when something else uses it', () => {
  it('closes the find bar first, and leaves on the next press', async () => {
    await openDoc();
    await enter();
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    expect(screen.getByRole('search')).toBeInTheDocument(); // find still works in focus mode
    await act2(() => { fireEvent.keyDown(screen.getByLabelText('Find'), { key: 'Escape' }); });
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
    expect(inFocus()).toBe(true);
    await pressEsc();
    expect(inFocus()).toBe(false);
  });

  it('leaves a dialog to close itself', async () => {
    await openDoc();
    await enter();
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    await pressEsc();
    expect(inFocus()).toBe(true);
    dialog.remove();
    await pressEsc();
    expect(inFocus()).toBe(false);
  });
});

describe('typewriter mode', () => {
  it('starts off, and the corner switch turns it on and remembers it', async () => {
    await openDoc();
    await enter();
    expect(writePage().classList.contains('typewriter')).toBe(false);
    await act2(() => screen.getByRole('button', { name: 'Typewriter: off' }).click());
    expect(writePage().classList.contains('typewriter')).toBe(true);
    expect(screen.getByRole('button', { name: 'Typewriter: on' })).toHaveAttribute('aria-pressed', 'true');
    expect(getState().settings.typewriterMode).toBe(true);
    await pressEsc();
    expect(writePage().classList.contains('typewriter')).toBe(false); // only inside focus mode
    await enter();
    expect(writePage().classList.contains('typewriter')).toBe(true);
    await act2(() => screen.getByRole('button', { name: 'Typewriter: on' }).click());
    expect(getState().settings.typewriterMode).toBe(false);
  });

  it("the switch doesn't take the cursor out of the page", async () => {
    const editor = await openDoc();
    await enter();
    await act2(() => { fireEvent.mouseDown(screen.getByRole('button', { name: 'Typewriter: off' })); });
    expect(editor.isFocused).toBe(true);
  });

  describe('scrolling', () => {
    /**
     * A page 600px tall starting 100px down. The cursor's line is `line`px from the top of the
     * window before any scrolling, and moves up the window as the page scrolls, as it would for real.
     */
    function setup(editor: Editor, line: () => number) {
      const scroller = editor.view.dom.closest('.paper-scroll') as HTMLElement;
      let top = 0;
      Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { top = v; } });
      scroller.getBoundingClientRect = () => ({ top: 100, height: 600, bottom: 700, left: 0, right: 800, width: 800, x: 0, y: 100, toJSON: () => ({}) });
      vi.spyOn(editor.view, 'coordsAtPos').mockImplementation(() => ({ top: line() - top - 10, bottom: line() - top + 10, left: 0, right: 0 }));
      return { scrollTop: () => top };
    }
    const type = (editor: Editor, text: string) => act2(() => {
      fireEvent.keyDown(editor.view.dom, { key: 'x' });
      editor.commands.insertContentAt(editor.state.doc.content.size - 1, text);
    });

    it('moves the page to put the line being typed at the typewriter height', async () => {
      const editor = await openDoc();
      await enter();
      await act2(() => screen.getByRole('button', { name: 'Typewriter: off' }).click());
      const view = setup(editor, () => 700);
      await type(editor, ' more');
      expect(view.scrollTop()).toBe(330); // the line was at 700, and belongs at 370
    });

    it('centres as soon as typewriter mode is switched on', async () => {
      const editor = await openDoc();
      await enter();
      const view = setup(editor, () => 500);
      expect(view.scrollTop()).toBe(0);
      await act2(() => screen.getByRole('button', { name: 'Typewriter: off' }).click());
      expect(view.scrollTop()).toBe(130);
    });

    it('does nothing with typewriter mode off', async () => {
      const editor = await openDoc();
      await enter();
      const view = setup(editor, () => 700);
      await type(editor, ' more');
      expect(view.scrollTop()).toBe(0);
    });

    it('does nothing outside focus mode, even with the setting on', async () => {
      actions.setTypewriterMode(true);
      const editor = await openDoc();
      const view = setup(editor, () => 700);
      await type(editor, ' more');
      expect(view.scrollTop()).toBe(0);
    });

    it('follows the arrow keys but not a click, so the page stays where it was put', async () => {
      actions.setTypewriterMode(true);
      const editor = await openDoc();
      await enter();
      let line = 370;
      const view = setup(editor, () => line);
      await act2(() => { fireEvent.pointerDown(editor.view.dom); });
      line = 600;
      await act2(() => editor.commands.setTextSelection(3));
      expect(view.scrollTop()).toBe(0); // clicked there, so the page stays put
      await act2(() => { fireEvent.keyDown(editor.view.dom, { key: 'ArrowDown' }); });
      line = 650;
      await act2(() => editor.commands.setTextSelection(5));
      expect(view.scrollTop()).toBe(280);
    });

    it('stops following once focus mode ends', async () => {
      actions.setTypewriterMode(true);
      const editor = await openDoc();
      await enter();
      const view = setup(editor, () => 700);
      await pressEsc();
      const before = view.scrollTop();
      await type(editor, ' more');
      expect(view.scrollTop()).toBe(before);
    });
  });
});

describe('with two documents side by side', () => {
  async function openSplit() {
    const left = await actions.createDoc('Outline', paragraph('plan the heist'), 3);
    const right = await actions.createDoc('Draft', paragraph('It was raining'), 3);
    renderAt(page, `/write/${left}?with=${right}`);
    await waitFor(() => expect(editors()).toHaveLength(2));
    await waitFor(() => expect(editors()[0].isFocused).toBe(true));
  }

  it('focus mode shows the side you were in, and keeps both editors', async () => {
    await openSplit();
    const before = editors();
    const right = screen.getByRole('region', { name: 'Right document' });
    await act2(() => { fireEvent.mouseDown(right); });
    await act2(() => within(right).getByRole('button', { name: 'Focus mode' }).click());
    expect(inFocus()).toBe(true);
    expect([...document.querySelectorAll('.pane')].map((p) => p.classList.contains('active'))).toEqual([false, true]);
    expect(editors()).toEqual(before); // the hidden side is still there, with its history
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument();
    expect(screen.queryAllByLabelText('Document title')).toHaveLength(0);
    await pressEsc();
    expect(inFocus()).toBe(false);
    expect(screen.getAllByLabelText('Document title')).toHaveLength(2);
    expect(editors()).toEqual(before);
  });

  it('the left side can go into focus mode too', async () => {
    await openSplit();
    const left = screen.getByRole('region', { name: 'Left document' });
    await act2(() => within(left).getByRole('button', { name: 'Focus mode' }).click());
    expect([...document.querySelectorAll('.pane')].map((p) => p.classList.contains('active'))).toEqual([true, false]);
    await waitFor(() => expect(editors()[0].isFocused).toBe(true));
  });
});
