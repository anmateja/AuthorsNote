import { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { afterEach, describe, expect, it } from 'vitest';
import { CreditTracker, KeepCreditDelete } from './credit';
import { baseExtensions } from './extensions';

/** A real editor wired to a CreditTracker the way the Write page does it. */
function setup(startToday = 0, html = '<p></p>') {
  const editor = new Editor({ extensions: [...baseExtensions, KeepCreditDelete], content: html });
  const tracker = new CreditTracker(editor.state);
  const t = {
    editor,
    today: startToday,
    words: () => tracker.words,
    /** Starts a new undo step, as pausing while typing does. */
    pause: () => { editor.view.dispatch(closeHistory(editor.state.tr)); },
    type: (text: string) => { editor.commands.insertContentAt(editor.state.doc.content.size - 1, text); },
    select: (text: string) => {
      const at = editor.state.doc.textContent.indexOf(text) + 1;
      editor.commands.setTextSelection({ from: at, to: at + text.length });
    },
    backspace: () => { editor.commands.deleteSelection(); },
    keepCreditDelete: () => { editor.commands.deleteSelectionKeepCredit(); },
    undo: () => { editor.commands.undo(); },
    redo: () => { editor.commands.redo(); },
  };
  editor.on('transaction', ({ transaction }) => {
    if (transaction.docChanged) t.today += tracker.apply(transaction, editor.state, t.today);
  });
  editors.push(editor);
  return t;
}

const editors: Editor[] = [];
afterEach(() => { editors.splice(0).forEach((e) => e.destroy()); });

describe('ordinary writing', () => {
  it('typing adds words', () => {
    const t = setup();
    t.type('one two three');
    expect(t.today).toBe(3);
  });

  it('a normal delete subtracts them', () => {
    const t = setup();
    t.type('one two three');
    t.pause();
    t.select('two three');
    t.backspace();
    expect(t.words()).toBe(1);
    expect(t.today).toBe(1);
  });

  it('undo and redo of a normal delete add and subtract again', () => {
    const t = setup();
    t.type('one two three');
    t.pause();
    t.select('two three');
    t.backspace();
    t.undo();
    expect(t.today).toBe(3);
    t.redo();
    expect(t.today).toBe(1);
  });

  it('undoing typing takes its words back', () => {
    const t = setup();
    t.type('one two');
    t.pause();
    t.type(' three four');
    t.undo();
    expect(t.today).toBe(2);
    t.undo();
    expect(t.today).toBe(0);
    t.redo();
    expect(t.today).toBe(2);
  });
});

describe('Delete, keep word credit', () => {
  function afterKeepCreditDelete() {
    const t = setup();
    t.type('one two three four');
    t.pause();
    t.select('three four');
    t.keepCreditDelete();
    return t;
  }

  it('shrinks the document but not today', () => {
    const t = afterKeepCreditDelete();
    expect(t.words()).toBe(2);
    expect(t.today).toBe(4);
  });

  it('undo brings the words back without adding to today', () => {
    const t = afterKeepCreditDelete();
    t.undo();
    expect(t.words()).toBe(4);
    expect(t.today).toBe(4);
  });

  it('redo removes them again without subtracting', () => {
    const t = afterKeepCreditDelete();
    t.undo();
    t.redo();
    expect(t.words()).toBe(2);
    expect(t.today).toBe(4);
  });

  it('is its own undo step, separate from typing just before and after', () => {
    const t = setup();
    t.type('one two three');
    t.select('three');
    t.keepCreditDelete();
    t.type(' more');
    expect(t.today).toBe(4);
    t.undo(); // only the typing
    expect(t.editor.state.doc.textContent).not.toContain('more');
    expect(t.today).toBe(3);
    t.undo(); // only the special delete
    expect(t.editor.state.doc.textContent).toContain('three');
    expect(t.today).toBe(3);
  });

  it('works from the right-click menu, which runs it as a chain', () => {
    const t = setup();
    t.type('one two three');
    t.pause();
    t.select('three');
    t.editor.chain().focus().deleteSelectionKeepCredit().run();
    expect(t.words()).toBe(2);
    expect(t.today).toBe(3);
  });

  it('does nothing with no selection', () => {
    const t = setup(0, '<p>some text</p>');
    expect(t.editor.commands.deleteSelectionKeepCredit()).toBe(false);
  });
});

describe('the zero floor', () => {
  it("deleting can't take today below zero, though the document shrinks", () => {
    const t = setup(0, '<p>one two three</p>');
    t.select('two three');
    t.backspace();
    expect(t.words()).toBe(1);
    expect(t.today).toBe(0);
  });

  it('undoing a floored delete gives no free words', () => {
    const t = setup(0, '<p>one two three</p>');
    t.select('two three');
    t.backspace();
    t.undo();
    expect(t.words()).toBe(3);
    expect(t.today).toBe(0);
    t.redo();
    expect(t.today).toBe(0);
  });

  it('a partly floored delete is undone by exactly what it took', () => {
    const t = setup(1, '<p>one two three</p>');
    t.select('two three');
    t.backspace();
    expect(t.today).toBe(0);
    t.undo();
    expect(t.today).toBe(1);
  });

  it('new writing still counts after hitting the floor', () => {
    const t = setup(0, '<p>one two</p>');
    t.select('two');
    t.backspace();
    t.pause();
    t.type(' fresh words');
    expect(t.today).toBe(2);
  });
});
