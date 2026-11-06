import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { CreditTracker } from './credit';
import { baseExtensions } from './extensions';
import {
  closeFind, describeReplaceAll, FindReplace, findMatches, getFind, replaceAll, replaceCurrent, setFind, stepFind,
} from './findReplace';

const editors: Editor[] = [];
afterEach(() => { editors.splice(0).forEach((e) => e.destroy()); });

function setup(html: string) {
  const editor = new Editor({ extensions: [...baseExtensions, FindReplace], content: html });
  editors.push(editor);
  return editor;
}

const ANYWHERE = { matchCase: false, wholeWord: false };

/** The text each match covers. */
const found = (html: string, query: string, options = ANYWHERE) => {
  const { doc } = setup(html).state;
  return findMatches(doc, query, options).map((m) => doc.textBetween(m.from, m.to));
};

const current = (e: Editor) => {
  const { matches, current: i } = getFind(e.state);
  return matches[i] ? `${i + 1}/${matches.length}@${matches[i].from}` : null;
};

describe('findMatches', () => {
  it('finds nothing for an empty search', () => {
    expect(found('<p>Maya</p>', '')).toEqual([]);
  });

  it('finds each match, across paragraphs', () => {
    expect(found('<p>Maya ran.</p><p>Maya and Maya.</p>', 'Maya')).toHaveLength(3);
  });

  it('ignores case by default, and keeps it when asked', () => {
    expect(found('<p>Maya MAYA maya</p>', 'maya')).toEqual(['Maya', 'MAYA', 'maya']);
    expect(found('<p>Maya MAYA maya</p>', 'maya', { matchCase: true, wholeWord: false })).toEqual(['maya']);
  });

  it('ignores case in accented letters', () => {
    expect(found('<p>Éloïse</p>', 'éloïse')).toEqual(['Éloïse']);
  });

  it('can stick to whole words', () => {
    const whole = { matchCase: false, wholeWord: true };
    expect(found('<p>Al also met Hal, Al’s friend, and Al.</p>', 'Al', whole)).toHaveLength(3);
    expect(found('<p>Élan</p>', 'lan', whole)).toEqual([]);
  });

  it('treats search text literally', () => {
    expect(found('<p>Cost (a.b)* and aXb</p>', '(a.b)*')).toEqual(['(a.b)*']);
    expect(found('<p>a\\b [x] ^y$</p>', '[x]')).toEqual(['[x]']);
    expect(found('<p>a\\b</p>', '\\')).toEqual(['\\']);
  });

  it('matches straight and curly apostrophes', () => {
    expect(found('<p>Maya’s and Maya\'s</p>', "Maya's")).toHaveLength(2);
    expect(found('<p>Maya’s and Maya\'s</p>', 'Maya’s')).toHaveLength(2);
  });

  it('finds a match that crosses formatting', () => {
    const e = setup('<p>Ma<strong>ya</strong> ran</p>');
    expect(findMatches(e.state.doc, 'Maya', ANYWHERE)).toEqual([{ from: 1, to: 5 }]);
  });

  it('looks in headings, lists, tables, quotes and code', () => {
    const html = '<h1>Maya</h1><ul><li><p>Maya</p></li></ul><table><tbody><tr><td>Maya</td></tr></tbody></table><blockquote><p>Maya</p></blockquote><pre><code>Maya</code></pre>';
    expect(found(html, 'Maya')).toHaveLength(5);
  });

  it('keeps positions right after a line break', () => {
    const e = setup('<p>One<br>Maya</p>');
    const [m] = findMatches(e.state.doc, 'Maya', ANYWHERE);
    expect(e.state.doc.textBetween(m.from, m.to)).toBe('Maya');
  });

  it('does not match across two paragraphs', () => {
    expect(found('<p>one</p><p>two</p>', 'onetwo')).toEqual([]);
  });

  it('does not stop or crash on many matches', () => {
    expect(found(`<p>${'a '.repeat(5000)}</p>`, 'a')).toHaveLength(5000);
  });
});

describe('moving between matches', () => {
  const three = '<p>Maya Maya Maya</p>';

  it('starts at the first match after the cursor', () => {
    const e = setup(three);
    e.commands.setTextSelection(5);
    setFind(e, { query: 'Maya' });
    expect(current(e)).toBe('2/3@6');
  });

  it('wraps to the first match when the cursor is past the last', () => {
    const e = setup(three);
    e.commands.setTextSelection(15);
    setFind(e, { query: 'Maya' });
    expect(current(e)).toBe('1/3@1');
  });

  it('steps forwards and backwards, wrapping at each end', () => {
    const e = setup(three);
    e.commands.setTextSelection(1);
    setFind(e, { query: 'Maya' });
    stepFind(e, -1);
    expect(current(e)).toBe('3/3@11');
    stepFind(e, 1);
    expect(current(e)).toBe('1/3@1');
    stepFind(e, 1);
    expect(current(e)).toBe('2/3@6');
  });

  it('keeps its place as the search gets longer', () => {
    const e = setup('<p>Ma Maya</p>');
    e.commands.setTextSelection(1);
    setFind(e, { query: 'M', wholeWord: false });
    stepFind(e, 1);
    setFind(e, { query: 'Ma' });
    expect(current(e)).toBe('2/2@4');
  });

  it('does nothing when there are no matches', () => {
    const e = setup(three);
    setFind(e, { query: 'Zoe' });
    stepFind(e, 1);
    expect(current(e)).toBeNull();
  });

  it('updates as the document is edited', () => {
    const e = setup(three);
    setFind(e, { query: 'Maya' });
    e.commands.insertContentAt(1, 'Maya ');
    expect(getFind(e.state).matches).toHaveLength(4);
  });

  it('highlights every match, and the current one differently', () => {
    const e = setup(three);
    e.commands.setTextSelection(1);
    setFind(e, { query: 'Maya' });
    expect(e.view.dom.querySelectorAll('.find-match')).toHaveLength(3);
    expect(e.view.dom.querySelectorAll('.find-current')).toHaveLength(1);
  });

  it('leaves the document out of it', () => {
    const e = setup(three);
    const before = e.getHTML();
    setFind(e, { query: 'Maya' });
    expect(e.getHTML()).toBe(before);
    expect(e.can().undo()).toBe(false);
  });

  it('removes the highlights on close and selects the match', () => {
    const e = setup(three);
    e.commands.setTextSelection(1);
    setFind(e, { query: 'Maya' });
    stepFind(e, 1);
    closeFind(e);
    expect(e.view.dom.querySelectorAll('.find-match')).toHaveLength(0);
    expect(e.state.doc.textBetween(e.state.selection.from, e.state.selection.to)).toBe('Maya');
    expect(e.state.selection.from).toBe(6);
  });
});

describe('Replace', () => {
  it('replaces the current match and moves to the next', () => {
    const e = setup('<p>Maya Maya Maya</p>');
    e.commands.setTextSelection(1);
    setFind(e, { query: 'Maya' });
    stepFind(e, 1);
    expect(replaceCurrent(e, 'Zoe')).toBe(true);
    expect(e.getText()).toBe('Maya Zoe Maya');
    expect(current(e)).toBe('2/2@10');
  });

  it('wraps to the first match after the last', () => {
    const e = setup('<p>Maya Maya</p>');
    e.commands.setTextSelection(6);
    setFind(e, { query: 'Maya' });
    replaceCurrent(e, 'Zoe');
    expect(current(e)).toBe('1/1@1');
  });

  it('skips its own text when the new name contains the old one', () => {
    const e = setup('<p>Ann Ann</p>');
    e.commands.setTextSelection(1);
    setFind(e, { query: 'Ann', wholeWord: false });
    replaceCurrent(e, 'Anna');
    replaceCurrent(e, 'Anna');
    expect(e.getText()).toBe('Anna Anna');
  });

  it('does nothing with no matches', () => {
    const e = setup('<p>Maya</p>');
    setFind(e, { query: 'Zoe' });
    expect(replaceCurrent(e, 'Ann')).toBe(false);
    expect(e.getText()).toBe('Maya');
  });

  it('undoes one replacement at a time', () => {
    const e = setup('<p>Maya Maya</p>');
    e.commands.setTextSelection(1);
    setFind(e, { query: 'Maya' });
    replaceCurrent(e, 'Zoe');
    replaceCurrent(e, 'Zoe');
    expect(e.getText()).toBe('Zoe Zoe');
    e.commands.undo();
    expect(e.getText()).toBe('Zoe Maya');
  });
});

describe('Replace all', () => {
  it('replaces every match and says how many', () => {
    const e = setup('<h2>Maya</h2><p>Maya, Maya</p><ul><li><p>Maya</p></li></ul>');
    setFind(e, { query: 'Maya' });
    expect(replaceAll(e, 'Zoe')).toBe(4);
    expect(e.getHTML()).not.toContain('Maya');
    expect(getFind(e.state).matches).toHaveLength(0);
  });

  it('handles replacements longer and shorter than the match', () => {
    const e = setup('<p>a b a b a</p>');
    setFind(e, { query: 'a', wholeWord: true });
    replaceAll(e, 'long');
    expect(e.getText()).toBe('long b long b long');
    setFind(e, { query: 'long' });
    replaceAll(e, 'c');
    expect(e.getText()).toBe('c b c b c');
  });

  it('terminates when the new name contains the old one', () => {
    const e = setup('<p>Ann and Ann</p>');
    setFind(e, { query: 'Ann', wholeWord: false });
    replaceAll(e, 'Annabel');
    expect(e.getText()).toBe('Annabel and Annabel');
  });

  it('removes matches when the replacement is empty', () => {
    const e = setup('<p>very very good</p>');
    setFind(e, { query: 'very ' , wholeWord: false });
    replaceAll(e, '');
    expect(e.getText()).toBe('good');
  });

  it('keeps bold, italic, colour and links', () => {
    const e = setup('<p><strong>Maya</strong> <em>Maya</em> <a href="https://a.example">Maya</a> <span style="color: rgb(255, 0, 0)">Maya</span></p>');
    setFind(e, { query: 'Maya' });
    replaceAll(e, 'Zoe');
    const html = e.getHTML();
    expect(html).toContain('<strong>Zoe</strong>');
    expect(html).toContain('<em>Zoe</em>');
    expect(html).toMatch(/<a [^>]*href="https:\/\/a\.example"[^>]*>Zoe<\/a>/);
    expect(html).toContain('color: rgb(255, 0, 0)');
  });

  it('takes the formatting of the first letter when a match crosses formatting', () => {
    const e = setup('<p>Ma<strong>ya</strong> ran</p>');
    setFind(e, { query: 'Maya' });
    replaceAll(e, 'Zoe');
    expect(e.getHTML()).toBe('<p>Zoe ran</p>');
  });

  it('keeps line breaks and alignment', () => {
    const e = setup('<p style="text-align: center">Maya<br>Maya</p>');
    setFind(e, { query: 'Maya' });
    replaceAll(e, 'Zoe');
    expect(e.getHTML()).toContain('text-align: center');
    expect(e.getHTML()).toContain('Zoe<br');
  });

  it('does not add to the undo history when nothing matches', () => {
    const e = setup('<p>Maya</p>');
    e.commands.insertContentAt(1, 'x');
    setFind(e, { query: 'Zoe' });
    expect(replaceAll(e, 'Ann')).toBe(0);
    e.commands.undo();
    expect(e.getText()).toBe('Maya');
  });

  it('undoes in one step, and redoes', () => {
    const e = setup('<p>Maya Maya</p><p>Maya</p>');
    const before = e.getHTML();
    setFind(e, { query: 'Maya' });
    replaceAll(e, 'Zoe');
    const after = e.getHTML();
    e.commands.undo();
    expect(e.getHTML()).toBe(before);
    expect(getFind(e.state).matches).toHaveLength(3);
    e.commands.redo();
    expect(e.getHTML()).toBe(after);
  });
});

describe('today\'s word count', () => {
  function tracked(html: string) {
    const e = setup(html);
    const tracker = new CreditTracker(e.state);
    const credit = { total: 0 };
    e.on('transaction', ({ transaction }) => {
      if (transaction.docChanged) credit.total += tracker.apply(transaction, e.state, 100);
    });
    return { e, credit };
  }

  it('earns nothing when a name gets longer', () => {
    const { e, credit } = tracked('<p>Maya ran. Maya sat.</p>');
    setFind(e, { query: 'Maya' });
    replaceAll(e, 'Mary Jane');
    expect(credit.total).toBe(0);
  });

  it('loses nothing when text is removed', () => {
    const { e, credit } = tracked('<p>very good, very bad</p>');
    setFind(e, { query: 'very ', wholeWord: false });
    replaceAll(e, '');
    expect(credit.total).toBe(0);
  });

  it('stays the same through Replace, undo and redo', () => {
    const { e, credit } = tracked('<p>Maya ran</p>');
    setFind(e, { query: 'Maya' });
    replaceCurrent(e, 'Mary Jane');
    e.commands.undo();
    e.commands.redo();
    expect(credit.total).toBe(0);
  });

  it('still counts ordinary typing after a replacement', () => {
    const { e, credit } = tracked('<p>Maya ran</p>');
    setFind(e, { query: 'Maya' });
    replaceAll(e, 'Zoe');
    e.commands.insertContentAt(1, 'Then ');
    expect(credit.total).toBe(1);
  });
});

describe('describeReplaceAll', () => {
  it('says how many', () => {
    expect(describeReplaceAll(1)).toContain('Replaced 1 match.');
    expect(describeReplaceAll(1200)).toContain('Replaced 1,200 matches.');
  });
});
