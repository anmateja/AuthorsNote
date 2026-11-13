import { Editor, type JSONContent } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { CreditTracker } from './credit';
import { baseExtensions, htmlToJSON } from './extensions';
import {
  applyDocFormat, cleanCustomFormat, customSpec, describeFormat, getDocFormat, newCustomFormat, paragraphLayout, resolveFormat,
  type BuiltInFormat, type CustomFormat,
} from './docFormats';
import { countWordsInJSON } from './wordcount';

const editors: Editor[] = [];
afterEach(() => { editors.splice(0).forEach((e) => e.destroy()); });

function setup(content: string | JSONContent) {
  const editor = new Editor({ extensions: baseExtensions, content });
  editors.push(editor);
  return editor;
}

/** Fanfic format, returning only what it tidied. */
function applyFanficFormat(e: Editor) {
  const { indentsRemoved, blankLinesAdded, blankLinesRemoved } = applyDocFormat(e, 'fanfic');
  return { indentsRemoved, blankLinesAdded, blankLinesRemoved };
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
    // Saving the format is an edit, and after any edit the editor keeps an empty
    // paragraph after a closing code block, so there's somewhere to type.
    expect(e.getHTML()).toBe(`${before}<p></p>`);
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
    applyFanficFormat(e); // the first time saves the format on the document
    e.commands.insertContentAt(1, 'x');
    applyFanficFormat(e);
    e.commands.undo();
    expect(lines(e)).toEqual(['One', '', 'Two']);
  });
});

describe('manuscript and book formats', () => {
  it.each<BuiltInFormat>(['manuscript', 'book'])('%s removes blank lines and typed indents between paragraphs', (format) => {
    const e = setup('<p>&nbsp;&nbsp;One</p><p></p><p>Two</p><p></p><p></p><p>&emsp;Three</p>');
    expect(applyDocFormat(e, format)).toMatchObject({ indentsRemoved: 2, blankLinesAdded: 0, blankLinesRemoved: 3 });
    expect(lines(e)).toEqual(['One', 'Two', 'Three']);
  });

  it('keeps scene breaks, headings and lists', () => {
    const e = setup('<h2>One</h2><p>A</p><hr><p style="text-align: center">#</p><p>B</p><ul><li><p>item</p></li></ul>');
    applyDocFormat(e, 'manuscript');
    // The empty paragraph after the list is the editor's usual place to keep typing.
    expect(lines(e)).toEqual(['heading:One', 'A', 'horizontalRule:', '#', 'B', 'bulletList:item', '']);
  });

  it("keeps blank lines that aren't between two paragraphs", () => {
    const e = setup('<p></p><h2>Title</h2><p></p><p>Text</p><p></p>');
    applyDocFormat(e, 'book');
    expect(lines(e)).toEqual(['', 'heading:Title', '', 'Text', '']);
  });

  it('fanfic format puts the blank lines back', () => {
    const e = setup('<p>One</p><p>Two</p>');
    applyDocFormat(e, 'manuscript');
    applyDocFormat(e, 'fanfic');
    expect(lines(e)).toEqual(['One', '', 'Two']);
    expect(getDocFormat(e.state.doc)).toBe('fanfic');
  });
});

describe('the saved format', () => {
  it('starts with none', () => {
    expect(getDocFormat(setup('<p>One</p>').state.doc)).toBeNull();
    expect(getDocFormat(htmlToJSON('<p>One</p>'))).toBeNull();
  });

  it('is saved in the document JSON, and loads back', () => {
    const e = setup('<p>One</p>');
    applyDocFormat(e, 'manuscript');
    const json = e.getJSON();
    expect(getDocFormat(json)).toBe('manuscript');
    expect(getDocFormat(setup(json).state.doc)).toBe('manuscript');
  });

  it('loads documents saved before formats existed', () => {
    const e = setup({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Old' }] }] });
    expect(e.getText()).toBe('Old');
    expect(getDocFormat(e.state.doc)).toBeNull();
  });

  it("ignores a format it doesn't know", () => {
    expect(getDocFormat({ type: 'doc', attrs: { format: 'poetry' } })).toBeNull();
  });

  it('shows on the editor, for styles.css', () => {
    const e = setup('<p>One</p>');
    expect(e.view.dom.hasAttribute('data-format')).toBe(false);
    applyDocFormat(e, 'book');
    expect(e.view.dom.getAttribute('data-format')).toBe('book');
  });

  it('changes back with one undo, along with the tidying', () => {
    const e = setup('<p>One</p><p></p><p>Two</p>');
    applyDocFormat(e, 'manuscript');
    e.commands.undo();
    expect(getDocFormat(e.state.doc)).toBeNull();
    expect(lines(e)).toEqual(['One', '', 'Two']);
    expect(e.view.dom.hasAttribute('data-format')).toBe(false);
  });

  it('switching format credits no words to today', () => {
    const e = setup('<p>&nbsp;One two</p><p></p><p>three</p>');
    const tracker = new CreditTracker(e.state);
    let credit = 0;
    e.on('transaction', ({ transaction }) => {
      if (transaction.docChanged) credit += tracker.apply(transaction, e.state, 0);
    });
    applyDocFormat(e, 'manuscript');
    applyDocFormat(e, 'fanfic');
    applyDocFormat(e, 'book');
    expect(countWordsInJSON(e.getJSON())).toBe(3);
    expect(credit).toBe(0);
  });
});

describe('paragraphLayout', () => {
  const p = (align?: string): JSONContent => ({ type: 'paragraph', attrs: align ? { textAlign: align } : {} });
  const heading = { type: 'heading', attrs: { level: 2 } };
  const hr = { type: 'horizontalRule' };

  it('leaves paragraphs alone with no format, or fanfic format', () => {
    expect(paragraphLayout(null, p(), p())).toBeNull();
    expect(paragraphLayout('fanfic', p(), p())).toBeNull();
  });

  it('manuscript: every paragraph indented half an inch, double-spaced', () => {
    expect(paragraphLayout('manuscript', p())).toMatchObject({ indentIn: 0.5, lineSpacing: 2 });
    expect(paragraphLayout('manuscript', p(), heading)).toMatchObject({ indentIn: 0.5, lineSpacing: 2 });
  });

  it('book: no indent first, or after a heading or scene break', () => {
    expect(paragraphLayout('book', p())).toMatchObject({ indentIn: 0, lineSpacing: 1.5 });
    expect(paragraphLayout('book', p(), heading)).toMatchObject({ indentIn: 0, lineSpacing: 1.5 });
    expect(paragraphLayout('book', p(), hr)).toMatchObject({ indentIn: 0, lineSpacing: 1.5 });
    expect(paragraphLayout('book', p(), p('center'))).toMatchObject({ indentIn: 0, lineSpacing: 1.5 }); // after a centred #
    expect(paragraphLayout('book', p(), p())).toMatchObject({ indentIn: 0.25, lineSpacing: 1.5 });
  });

  it('never indents centred or right-aligned paragraphs', () => {
    expect(paragraphLayout('manuscript', p('center'), p())?.indentIn).toBe(0);
    expect(paragraphLayout('book', p('right'), p())?.indentIn).toBe(0);
    expect(paragraphLayout('manuscript', p('justify'), p())?.indentIn).toBe(0.5);
  });

  it('only lays out paragraphs', () => {
    expect(paragraphLayout('manuscript', heading)).toBeNull();
  });
});

describe('describeFormat', () => {
  const none = { indentsRemoved: 0, blankLinesAdded: 0, blankLinesRemoved: 0 };

  it('says what changed', () => {
    expect(describeFormat({ format: 'fanfic', switched: true, ...none, indentsRemoved: 1, blankLinesAdded: 40 }))
      .toBe('Changed to fanfic format: removed 1 typed indent, added 40 blank lines. Press Ctrl+Z to undo.');
    expect(describeFormat({ format: 'manuscript', switched: false, ...none, blankLinesRemoved: 2 }))
      .toBe('Manuscript format: removed 2 blank lines. Press Ctrl+Z to undo.');
  });

  it('says so when only the format changes', () => {
    expect(describeFormat({ format: 'book', switched: true, ...none }))
      .toBe('Changed to book format. Press Ctrl+Z to undo.');
  });

  it('says when there was nothing to do', () => {
    expect(describeFormat({ format: 'fanfic', switched: false, ...none })).toBe('This document is already in fanfic format.');
  });
});

describe('custom formats', () => {
  const ao3: CustomFormat = {
    id: 'f1', name: 'AO3 style', indentIn: 0, lineSpacing: 1.5, spaceBetweenPt: 12,
    blankLine: false, flushAfterBreaks: false, font: 'Georgia, serif', fontSizePt: 14,
  };

  describe('cleanCustomFormat', () => {
    it('keeps a valid format as it is', () => {
      expect(cleanCustomFormat(ao3)).toEqual(ao3);
    });

    it('needs an id and a name', () => {
      expect(cleanCustomFormat({ ...ao3, name: '  ' })).toBeNull();
      expect(cleanCustomFormat({ ...ao3, id: '' })).toBeNull();
      expect(cleanCustomFormat(null)).toBeNull();
      expect(cleanCustomFormat('AO3 style')).toBeNull();
    });

    it('keeps numbers in range, and drops values it doesn’t know', () => {
      expect(cleanCustomFormat({
        ...ao3, name: '  Trimmed  ', indentIn: 9, spaceBetweenPt: -4, lineSpacing: 7, font: 'Comic Sans', fontSizePt: 200,
      })).toMatchObject({ name: 'Trimmed', indentIn: 1.5, spaceBetweenPt: 0, lineSpacing: 1, font: null, fontSizePt: 36 });
      expect(cleanCustomFormat({ ...ao3, indentIn: 'wide', blankLine: 'yes' })).toMatchObject({ indentIn: 0, blankLine: false });
      expect(cleanCustomFormat({ ...ao3, indentIn: 0.333 })?.indentIn).toBe(0.33);
    });

    it('allows no font and no size, meaning the defaults', () => {
      expect(cleanCustomFormat({ ...ao3, font: null, fontSizePt: null })).toMatchObject({ font: null, fontSizePt: null });
    });
  });

  it('a new one starts as Times New Roman 12pt with half-inch indents, but no name', () => {
    expect(newCustomFormat('x')).toMatchObject({ id: 'x', name: '', indentIn: 0.5, fontSizePt: 12, font: '"Times New Roman", serif' });
  });

  it('is saved on the document as a copy, with its name', () => {
    const e = setup('<p>One</p><p>Two</p>');
    applyDocFormat(e, ao3);
    expect(getDocFormat(e.state.doc)).toBe('custom');
    expect(e.state.doc.attrs.customFormat).toEqual(ao3);
    expect(resolveFormat(e.getJSON())).toMatchObject({ format: 'custom', name: 'AO3 style', customId: 'f1', blankLines: 0 });
  });

  it('lays out the editor with CSS variables', () => {
    const e = setup('<p>One</p>');
    applyDocFormat(e, { ...ao3, flushAfterBreaks: true });
    const dom = e.view.dom;
    expect(dom.getAttribute('data-format')).toBe('custom');
    expect(dom.hasAttribute('data-flush')).toBe(true);
    expect(dom.style.getPropertyValue('--fmt-indent')).toBe('0in');
    expect(dom.style.getPropertyValue('--fmt-line')).toBe('1.5');
    expect(dom.style.getPropertyValue('--fmt-gap')).toBe('12pt');
    expect(dom.style.getPropertyValue('--fmt-font')).toBe('Georgia, serif');
    expect(dom.style.getPropertyValue('--fmt-size')).toBe('14pt');
  });

  it('leaves out the font and size when they are the defaults', () => {
    const e = setup('<p>One</p>');
    applyDocFormat(e, { ...ao3, font: null, fontSizePt: null });
    expect(e.view.dom.style.getPropertyValue('--fmt-font')).toBe('');
    expect(e.view.dom.style.getPropertyValue('--fmt-size')).toBe('');
  });

  it('removes blank lines, or keeps one, as chosen', () => {
    const e = setup('<p>One</p><p></p><p></p><p>Two</p><p>Three</p>');
    applyDocFormat(e, ao3);
    expect(lines(e)).toEqual(['One', 'Two', 'Three']);
    applyDocFormat(e, { ...ao3, blankLine: true });
    expect(lines(e)).toEqual(['One', '', 'Two', '', 'Three']);
  });

  it('choosing it again changes nothing, unless the saved format was edited', () => {
    const e = setup('<p>One</p>');
    applyDocFormat(e, ao3);
    expect(applyDocFormat(e, ao3).switched).toBe(false);
    const edited = applyDocFormat(e, { ...ao3, indentIn: 0.3 });
    expect(edited.switched).toBe(true);
    expect(e.state.doc.attrs.customFormat.indentIn).toBe(0.3);
  });

  it('switching to a built-in format drops the copy', () => {
    const e = setup('<p>One</p>');
    applyDocFormat(e, ao3);
    applyDocFormat(e, 'book');
    expect(e.state.doc.attrs.customFormat).toBeNull();
    expect(e.view.dom.getAttribute('data-format')).toBe('book');
    expect(e.view.dom.style.getPropertyValue('--fmt-indent')).toBe('');
  });

  it('one undo goes back to the previous format', () => {
    const e = setup('<p>One</p>');
    applyDocFormat(e, 'manuscript');
    applyDocFormat(e, ao3);
    e.commands.undo();
    expect(getDocFormat(e.state.doc)).toBe('manuscript');
    expect(e.state.doc.attrs.customFormat).toBeNull();
  });

  it('a document whose copy is damaged has no format', () => {
    expect(getDocFormat({ type: 'doc', attrs: { format: 'custom', customFormat: null } })).toBeNull();
    expect(getDocFormat({ type: 'doc', attrs: { format: 'custom', customFormat: { id: 'x' } } })).toBeNull();
  });

  it('paragraph spacing goes between paragraphs only', () => {
    const spec = customSpec(ao3);
    expect(paragraphLayout(spec, { type: 'paragraph' }, { type: 'paragraph' })).toEqual({ indentIn: 0, lineSpacing: 1.5, spaceBeforePt: 12 });
    expect(paragraphLayout(spec, { type: 'paragraph' }, { type: 'heading' })?.spaceBeforePt).toBe(0);
    expect(paragraphLayout(spec, { type: 'paragraph' })?.spaceBeforePt).toBe(0);
  });

  it('says what it did, by name', () => {
    const e = setup('<p>One</p><p></p><p>Two</p>');
    expect(describeFormat(applyDocFormat(e, ao3))).toBe('Changed to “AO3 style”: removed 1 blank line. Press Ctrl+Z to undo.');
    expect(describeFormat(applyDocFormat(e, ao3))).toBe('This document is already in “AO3 style”.');
  });

  it('credits no words to today', () => {
    const e = setup('<p>&nbsp;One two</p><p></p><p>three</p>');
    const tracker = new CreditTracker(e.state);
    let credit = 0;
    e.on('transaction', ({ transaction }) => {
      if (transaction.docChanged) credit += tracker.apply(transaction, e.state, 0);
    });
    applyDocFormat(e, ao3);
    applyDocFormat(e, { ...ao3, blankLine: true });
    expect(credit).toBe(0);
  });
});
