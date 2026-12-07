import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { compareDocs } from './compare';
import { renderComparison, runComparison } from './compareView';

const repeated = (blocks: number) => doc(...Array.from({ length: blocks }, (_, i) => p(`paragraph number ${i} of many`)));

const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

async function draw(older: JSONContent, newer: JSONContent) {
  const target = document.createElement('div');
  const comparison = compareDocs(older, newer);
  return { target, comparison, stops: (await renderComparison(comparison.doc, target))! };
}

describe('runComparison', () => {
  it('still compares where no worker can start', async () => {
    expect(typeof Worker).toBe('undefined');
    const { result } = runComparison(doc(p('the old ferry')), doc(p('the new ferry')));
    expect((await result).changes).toBe(1);
  });
});

describe('renderComparison', () => {
  it('labels added and removed text, not just its colour', async () => {
    const { target } = await draw(doc(p('the old ferry left at dawn')), doc(p('the new ferry left at dawn')));
    const gone = target.querySelector('.diff-removed')!;
    const arrived = target.querySelector('.diff-added')!;
    expect(gone.textContent).toBe('old');
    expect(gone.getAttribute('title')).toBe('Removed');
    expect(arrived.textContent).toBe('new');
    expect(arrived.getAttribute('title')).toBe('Added');
  });

  it('returns the elements of each change, in order', async () => {
    const { stops, comparison } = await draw(doc(p('one two three four five six seven')), doc(p('uno two three four five six siete')));
    expect(stops).toHaveLength(comparison.changes);
    expect(stops.map((els) => els.map((el) => el.textContent))).toEqual([['one', 'uno'], ['seven', 'siete']]);
  });

  it('gives a change that crosses formatting a single label', async () => {
    const { target } = await draw(doc(p('a stem here for pairing')), doc({ type: 'paragraph', content: [
      { type: 'text', text: 'a stem here for pairing and ' },
      { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' text' },
    ] }));
    const labels = target.querySelectorAll('.diff-added');
    expect(labels).toHaveLength(1);
    expect(labels[0].textContent).toBe(' and bold text');
    expect(labels[0].querySelector('strong')?.textContent).toBe('bold');
  });

  it('gives every kind of change somewhere to move to', async () => {
    const { stops, comparison, target } = await draw(
      doc(p('words that only get bolder'), { type: 'horizontalRule' }, { type: 'codeBlock', content: [{ type: 'text', text: 'old code line here' }] }),
      doc({ type: 'paragraph', content: [{ type: 'text', text: 'words that only get bolder', marks: [{ type: 'bold' }] }] }, { type: 'codeBlock', content: [{ type: 'text', text: 'new code line here' }] }),
    );
    expect(comparison.changes).toBe(3);
    expect(stops.filter(Boolean)).toHaveLength(3);
    expect(target.querySelector('p')!.getAttribute('data-diff-block')).toBe('format');
    expect(target.querySelector('hr')!.getAttribute('data-diff-block')).toBe('removed');
    expect(target.querySelector('pre .diff-added')!.textContent).toBe('new');
  });

  it('draws tables, lists and chats', async () => {
    const cell = (text: string) => ({ type: 'tableCell', content: [p(text)] });
    const full = (word: string) => doc(
      { type: 'table', content: [{ type: 'tableRow', content: [cell(`${word} cell`), cell('same cell')] }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(`${word} item`)] }] },
      { type: 'chat', attrs: { title: 'Group', owner: '' }, content: [{ type: 'chatMessage', attrs: { sender: 'Mara', time: '', sent: false }, content: [{ type: 'text', text: `${word} message` }] }] },
    );
    const { target } = await draw(full('old'), full('new'));
    expect(target.querySelector('td .diff-added')!.textContent).toBe('new');
    expect(target.querySelector('li .diff-added')!.textContent).toBe('new');
    expect(target.querySelector('.chat-text .diff-added')!.textContent).toBe('new');
    expect(target.querySelector('.chat-sender')!.textContent).toContain('Mara');
  });

  it("shows the document's format, and clears the last one's", async () => {
    const target = document.createElement('div');
    await renderComparison({ ...doc(p('text')), attrs: { format: 'book' } }, target);
    expect(target.getAttribute('data-format')).toBe('book');
    await renderComparison(doc(p('text')), target);
    expect(target.getAttribute('data-format')).not.toBe('book');
  });

  it('refuses a document it has no way to draw', async () => {
    await expect(renderComparison({ type: 'doc', content: [{ type: 'hologram' }] }, document.createElement('div'))).rejects.toThrow();
  });

  it('draws a long document whole, and replaces what was there', async () => {
    const target = document.createElement('div');
    target.innerHTML = '<p>Earlier</p>';
    await renderComparison(repeated(5000), target);
    expect(target.children).toHaveLength(5000);
    expect(target.textContent).not.toContain('Earlier');
  });

  it("leaves the element alone if it's no longer wanted", async () => {
    const target = document.createElement('div');
    target.innerHTML = '<p>Earlier</p>';
    const stale = await renderComparison(repeated(20000), target, () => true);
    expect(stale).toBeNull();
    expect(target.textContent).toBe('Earlier');
  });
});
