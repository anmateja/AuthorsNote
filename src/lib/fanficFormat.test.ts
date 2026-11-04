import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { CreditTracker } from './credit';
import { baseExtensions, htmlToJSON } from './extensions';
import { applyFanficFormat, describeFanfic } from './fanficFormat';
import { countWordsInJSON } from './wordcount';

const editors: Editor[] = [];
afterEach(() => { editors.splice(0).forEach((e) => e.destroy()); });

function setup(html: string) {
  const editor = new Editor({ extensions: baseExtensions, content: html });
  editors.push(editor);
  return editor;
}

/** Each top-level block, as `type:text`, or just the text for paragraphs. */
const lines = (e: Editor) => {
  const out: string[] = [];
  e.state.doc.forEach((n) => out.push(n.type.name === 'paragraph' ? n.textContent : `${n.type.name}:${n.textContent}`));
  return out;
};

describe('blank lines', () => {
  it('adds one between paragraphs that have none', () => {
    const e = setup('<p>One</p><p>Two</p><p>Three</p>');
    expect(applyFanficFormat(e)).toEqual({ indentsRemoved: 0, blankLinesAdded: 2, blankLinesRemoved: 0 });
    expect(lines(e)).toEqual(['One', '', 'Two', '', 'Three']);
  });

  it('adds nothing where there already is one', () => {
    const e = setup('<p>One</p><p></p><p>Two</p>');
    expect(applyFanficFormat(e).blankLinesAdded).toBe(0);
    expect(lines(e)).toEqual(['One', '', 'Two']);
  });

  it('only adds where needed in a mixed document', () => {
    const e = setup('<p>One</p><p></p><p>Two</p><p>Three</p>');
    expect(applyFanficFormat(e).blankLinesAdded).toBe(1);
    expect(lines(e)).toEqual(['One', '', 'Two', '', 'Three']);
  });

  it('reduces several blank lines to one', () => {
    const e = setup('<p>One</p><p></p><p></p><p></p><p>Two</p>');
    expect(applyFanficFormat(e).blankLinesRemoved).toBe(2);
    expect(lines(e)).toEqual(['One', '', 'Two']);
  });

  it('counts a paragraph holding only spaces as blank', () => {
    const e = setup('<p>One</p><p>&nbsp;</p><p>Two</p>');
    expect(applyFanficFormat(e).blankLinesAdded).toBe(0);
    expect(lines(e)).toEqual(['One', '', 'Two']);
  });

  it('leaves blank lines at the start and end alone', () => {
    const e = setup('<p></p><p>One</p><p></p>');
    applyFanficFormat(e);
    expect(lines(e)).toEqual(['', 'One', '']);
  });
});

describe('indents', () => {
  it.each([
    ['non-breaking spaces', '&nbsp;&nbsp;&nbsp;Text'],
    ['an em space', '&emsp;Text'],
    ['a wide space', '　Text'],
    ['a zero-width space', '​Text'],
    ['a mix', '&nbsp;&emsp;&nbsp;Text'],
  ])('removes %s', (_name, text) => {
    const e = setup(`<p>${text}</p>`);
    expect(applyFanficFormat(e).indentsRemoved).toBe(1);
    expect(lines(e)).toEqual(['Text']);
  });

  it('removes a typed tab', () => {
    const e = setup('<p>Text</p>');
    e.commands.insertContentAt(1, '\t\t');
    applyFanficFormat(e);
    expect(lines(e)).toEqual(['Text']);
  });

  it('keeps spaces inside and at the end of a paragraph', () => {
    const e = setup('<p>&nbsp;One&nbsp;&nbsp;two&nbsp;</p>');
    applyFanficFormat(e);
    expect(e.state.doc.textContent).toBe('One  two ');
  });

  it('keeps formatting when an indent crosses into bold text', () => {
    const e = setup('<p>&nbsp;<strong>&nbsp;Bold</strong> plain</p>');
    applyFanficFormat(e);
    expect(e.getHTML()).toBe('<p><strong>Bold</strong> plain</p>');
  });

  it('keeps a line break inside a paragraph', () => {
    const e = setup('<p>&nbsp;One<br>Two</p>');
    applyFanficFormat(e);
    expect(e.getHTML()).toContain('One<br');
  });

  it('keeps alignment', () => {
    const e = setup('<p style="text-align: center">&nbsp;***</p>');
    applyFanficFormat(e);
    expect(e.getHTML()).toContain('text-align: center');
    expect(lines(e)).toEqual(['***']);
  });
});

describe('everything else in the document', () => {
  it('leaves headings, lists, quotes and code blocks as they are', () => {
    const html = '<h1>&nbsp;Title</h1><ul><li><p>&nbsp;A</p></li><li><p>B</p></li></ul><blockquote><p>&nbsp;Q</p><p>R</p></blockquote><pre><code>  code</code></pre>';
    const e = setup(html);
    const before = e.getHTML();
    expect(applyFanficFormat(e)).toEqual({ indentsRemoved: 0, blankLinesAdded: 0, blankLinesRemoved: 0 });
    expect(e.getHTML()).toBe(before);
  });

  it('adds no blank line between a heading and a paragraph', () => {
    const e = setup('<h2>Chapter</h2><p>Text</p><p>More</p>');
    applyFanficFormat(e);
    expect(lines(e)).toEqual(['heading:Chapter', 'Text', '', 'More']);
  });

  it('handles an empty document', () => {
    const e = setup('');
    applyFanficFormat(e);
    expect(lines(e)).toEqual(['']);
  });
});

describe('as an edit', () => {
  const messy = '<p>&nbsp;&nbsp;One two</p><p>&nbsp;Three</p><p></p><p></p><p>Four</p>';

  it('changes nothing the second time', () => {
    const e = setup(messy);
    applyFanficFormat(e);
    const once = e.getHTML();
    expect(applyFanficFormat(e)).toEqual({ indentsRemoved: 0, blankLinesAdded: 0, blankLinesRemoved: 0 });
    expect(e.getHTML()).toBe(once);
  });

  it('keeps every word, and credits none to today', () => {
    const e = setup(messy);
    const tracker = new CreditTracker(e.state);
    let credit = 0;
    e.on('transaction', ({ transaction }) => {
      if (transaction.docChanged) credit += tracker.apply(transaction, e.state, 0);
    });
    applyFanficFormat(e);
    expect(countWordsInJSON(e.getJSON())).toBe(countWordsInJSON(htmlToJSON(messy)));
    expect(credit).toBe(0);
  });

  it('undoes in one step', () => {
    const e = setup(messy);
    const before = e.getHTML();
    applyFanficFormat(e);
    e.commands.undo();
    expect(e.getHTML()).toBe(before);
  });

  it('does not add to the undo history when nothing changes', () => {
    const e = setup('<p>One</p><p></p><p>Two</p>');
    e.commands.insertContentAt(1, 'x');
    applyFanficFormat(e);
    e.commands.undo();
    expect(lines(e)).toEqual(['One', '', 'Two']);
  });
});

describe('describeFanfic', () => {
  it('says what changed', () => {
    expect(describeFanfic({ indentsRemoved: 1, blankLinesAdded: 40, blankLinesRemoved: 0 }))
      .toBe('Fanfiction format: removed 1 indent, added 40 blank lines. Press Ctrl+Z to undo.');
  });

  it('says when there was nothing to do', () => {
    expect(describeFanfic({ indentsRemoved: 0, blankLinesAdded: 0, blankLinesRemoved: 0 }))
      .toBe('This document is already in fanfiction format.');
  });
});
