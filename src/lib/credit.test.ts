import { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { afterEach, describe, expect, it } from 'vitest';
import { CreditTracker, isDeletionToKeep, KeepCreditDelete, restoreContent } from './credit';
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

describe('restoring a saved version', () => {
  const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

  it('credits nothing when the version is shorter', () => {
    const t = setup(0);
    t.type('one two three four five');
    expect(t.today).toBe(5);
    restoreContent(t.editor, doc('one'));
    expect(t.today).toBe(5);
    expect(t.words()).toBe(1);
  });

  it('credits nothing when the version is longer', () => {
    const t = setup(10, '<p>one</p>');
    restoreContent(t.editor, doc('one two three four five'));
    expect(t.today).toBe(10);
    expect(t.words()).toBe(5);
  });

  it('is one undo step, and undo and redo credit nothing either', () => {
    const t = setup(0);
    t.type('one two three');
    t.pause();
    restoreContent(t.editor, doc('completely different words here'));
    t.undo();
    expect(t.editor.getText()).toBe('one two three');
    expect(t.today).toBe(3);
    expect(t.words()).toBe(3);
    t.redo();
    expect(t.editor.getText()).toBe('completely different words here');
    expect(t.today).toBe(3);
    expect(t.words()).toBe(4);
  });

  it("doesn't merge with the writing just before or after it", () => {
    const t = setup(0);
    t.type('before');
    restoreContent(t.editor, doc('restored'));
    t.type(' after');
    expect(t.today).toBe(2);
    t.undo();
    expect(t.editor.getText()).toBe('restored');
    expect(t.today).toBe(1);
    t.undo();
    expect(t.editor.getText()).toBe('before');
    expect(t.today).toBe(1);
  });

  it('counts writing afterwards from the restored length', () => {
    const t = setup(0, '<p>one two three</p>');
    restoreContent(t.editor, doc('one'));
    t.type(' two');
    expect(t.today).toBe(1);
  });

  it("isn't stopped by the zero floor, and doesn't cross it", () => {
    const t = setup(0, '<p>a lot of existing words here</p>');
    restoreContent(t.editor, doc('few'));
    t.undo();
    expect(t.today).toBe(0);
    expect(t.words()).toBe(6);
  });

  it('brings back the format, and undo takes it away again', () => {
    const t = setup(0, '<p>text</p>');
    t.editor.view.dispatch(t.editor.state.tr.setDocAttribute('format', 'fanfic'));
    t.pause();
    restoreContent(t.editor, { ...doc('old'), attrs: { format: 'manuscript', customFormat: null } });
    expect(t.editor.state.doc.attrs.format).toBe('manuscript');
    t.undo();
    expect(t.editor.state.doc.attrs.format).toBe('fanfic');
  });

  it('throws on content this editor cannot hold, leaving the document as it was', () => {
    const t = setup(0, '<p>safe</p>');
    expect(() => restoreContent(t.editor, { type: 'doc', content: [{ type: 'mystery' }] })).toThrow();
    expect(t.editor.getText()).toBe('safe');
    expect(t.today).toBe(0);
  });
});

describe('which edits keep the text from before them', () => {
  const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
  /** The first edit that does what `act` does, and whether it counts. */
  function check(t: ReturnType<typeof setup>, act: () => void) {
    const before = t.words();
    let kept: boolean | null = null;
    const listen = ({ transaction }: { transaction: Parameters<typeof isDeletionToKeep>[0] }) => {
      if (transaction.docChanged && kept === null) kept = isDeletionToKeep(transaction, before, t.words());
    };
    t.editor.on('transaction', listen);
    act();
    t.editor.off('transaction', listen);
    return kept;
  }

  it('includes a large deletion, with or without its word credit', () => {
    const t = setup(0, `<p>${words(600)}</p>`);
    t.editor.commands.selectAll();
    expect(check(t, () => t.backspace())).toBe(true);

    const u = setup(0, `<p>${words(600)}</p>`);
    u.editor.commands.selectAll();
    expect(check(u, () => u.keepCreditDelete())).toBe(true);
  });

  it('leaves out a small deletion', () => {
    const t = setup(0, `<p>${words(50)}</p>`);
    t.editor.commands.selectAll();
    expect(check(t, () => t.backspace())).toBe(false);
  });

  it('leaves out undoing a large addition', () => {
    const t = setup(0, '<p>start</p>');
    t.type(` ${words(600)}`);
    expect(check(t, () => t.undo())).toBe(false);
  });

  it('leaves out a restore', () => {
    const t = setup(0, `<p>${words(600)}</p>`);
    expect(check(t, () => restoreContent(t.editor, { type: 'doc', content: [{ type: 'paragraph' }] }))).toBe(false);
  });
});
