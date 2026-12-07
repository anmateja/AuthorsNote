import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { alignBlocks, compareDocs, compareWords, tokenize } from './compare';

const p = (text: string, attrs?: Record<string, unknown>): JSONContent => ({ type: 'paragraph', ...(attrs && { attrs }), ...(text && { content: [{ type: 'text', text }] }) });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const words = (n: number, base: string) => Array.from({ length: n }, (_, i) => `${base}${i}`).join(' ');

/** All the text of a node carrying this mark, change by change. */
function marked(node: JSONContent, name: string, out: string[] = []): string[] {
  if (node.type === 'text' && node.marks?.some((m) => m.type === name)) out.push(node.text!);
  node.content?.forEach((child) => marked(child, name, out));
  return out;
}
const added = (node: JSONContent) => marked(node, 'diffAdded');
const removed = (node: JSONContent) => marked(node, 'diffRemoved');

/** Reads one side back out of a merged document, leaving out what's marked as only on the other. */
function side(node: JSONContent, leaveOut: string): string {
  if (node.type === 'text') return node.marks?.some((m) => m.type === leaveOut) ? '' : node.text!;
  if (node.type === 'hardBreak') return node.marks?.some((m) => m.type === leaveOut) ? '' : '\n';
  return (node.content ?? []).map((child) => side(child, leaveOut)).join(node.type === 'doc' ? '\n' : '');
}
const blocksOf = (text: string) => text.split('\n').filter((line) => line.trim());

describe('tokenize', () => {
  it('keeps every character, and keeps words whole', () => {
    const text = "Don't  go—well-known café, 42 times!\n";
    expect(tokenize(text).join('')).toBe(text);
    expect(tokenize(text)).toContain("Don't");
    expect(tokenize(text)).toContain('well-known');
    expect(tokenize(text)).toContain('café');
  });

  it('splits scripts written without spaces into characters', () => {
    expect(tokenize('雪が降る')).toEqual(['雪', 'が', '降', 'る']);
  });
});

describe('compareWords', () => {
  it('finds a changed word, and leaves the rest alone', () => {
    expect(compareWords('the old ferry left', 'the new ferry left')).toEqual([
      { kind: 'same', text: 'the ' },
      { kind: 'removed', text: 'old' },
      { kind: 'added', text: 'new' },
      { kind: 'same', text: ' ferry left' },
    ]);
  });

  it('treats a changed contraction as one word, not part of one', () => {
    const parts = compareWords("she don't know", "she didn't know");
    expect(parts.filter((c) => c.kind === 'removed')).toEqual([{ kind: 'removed', text: "don't" }]);
    expect(parts.filter((c) => c.kind === 'added')).toEqual([{ kind: 'added', text: "didn't" }]);
  });

  it('reads a reworded phrase as one change, not a zigzag', () => {
    expect(compareWords('a big red dog', 'a small blue dog')).toEqual([
      { kind: 'same', text: 'a ' },
      { kind: 'removed', text: 'big red' },
      { kind: 'added', text: 'small blue' },
      { kind: 'same', text: ' dog' },
    ]);
  });

  it('handles text on only one side', () => {
    expect(compareWords('', 'new')).toEqual([{ kind: 'added', text: 'new' }]);
    expect(compareWords('old', '')).toEqual([{ kind: 'removed', text: 'old' }]);
    expect(compareWords('', '')).toEqual([]);
  });
});

describe('alignBlocks', () => {
  it('pairs what stayed around what was added and removed', () => {
    const a = [p(words(8, 'a')), p(words(8, 'b')), p(words(8, 'c'))];
    const b = [p(words(8, 'a')), p(words(8, 'new')), p(words(8, 'c'))];
    expect(alignBlocks(a, b)).toEqual([[0, 0], [1, null], [null, 1], [2, 2]]);
  });

  it('pairs an edited paragraph with its earlier self', () => {
    const before = `${words(10, 'w')} ending`;
    const after = `${words(10, 'w')} finish`;
    expect(alignBlocks([p(words(8, 'x')), p(before)], [p(words(8, 'x')), p(after)])).toEqual([[0, 0], [1, 1]]);
  });

  it('pairs a paragraph that was only added to, even when it has grown a lot', () => {
    const before = words(8, 'w');
    const after = `${before} ${words(60, 'extra')}`;
    expect(alignBlocks([p(before)], [p(after)])).toEqual([[0, 0]]);
  });

  it('pairs repeated text, such as scene breaks, in order', () => {
    const a = [p('~'), p(words(8, 'a')), p('~'), p(words(8, 'b'))];
    const b = [p('~'), p(words(8, 'a')), p('~'), p(words(8, 'b'))];
    expect(alignBlocks(a, b)).toEqual([[0, 0], [1, 1], [2, 2], [3, 3]]);
  });

  it('keeps every block of both sides, once and in order, in a heavily changed document', () => {
    const a = Array.from({ length: 400 }, (_, i) => p(words(12, `a${i % 7}x`)));
    const b = Array.from({ length: 700 }, (_, i) => p(words(12, `a${i % 5}x`)));
    const pairs = alignBlocks(a, b);
    expect(pairs.map(([i]) => i).filter((i) => i !== null)).toEqual(a.map((_, i) => i));
    expect(pairs.map(([, j]) => j).filter((j) => j !== null)).toEqual(b.map((_, j) => j));
  });
});

describe('compareDocs', () => {
  it('finds nothing between identical documents', () => {
    const a = doc(p('one two'), { type: 'horizontalRule' }, p('three'));
    expect(compareDocs(a, structuredClone(a))).toEqual({ doc: a, changes: 0, wordsAdded: 0, wordsRemoved: 0, formatChanged: false });
  });

  it('marks words inside an edited paragraph, and counts them', () => {
    const result = compareDocs(doc(p('the old ferry left at dawn today')), doc(p('the new white ferry left at dawn today')));
    expect(removed(result.doc)).toEqual(['old ']);
    expect(added(result.doc)).toEqual(['new white ']);
    expect(result).toMatchObject({ changes: 1, wordsAdded: 2, wordsRemoved: 1 });
  });

  it('numbers separate changes from 1', () => {
    const result = compareDocs(doc(p('one two three four five six seven')), doc(p('uno two three four five six siete')));
    expect(result.changes).toBe(2);
    const changes = result.doc.content![0].content!.flatMap((n) => n.marks ?? []).map((m) => m.attrs!.change);
    expect(changes).toEqual([1, 1, 2, 2]);
  });

  it('keeps formatting on both sides, including a change that crosses it', () => {
    const older = doc({ type: 'paragraph', content: [
      { type: 'text', text: 'keep this ' },
      { type: 'text', text: 'bold words', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' and these' },
    ] });
    const newer = doc({ type: 'paragraph', content: [
      { type: 'text', text: 'keep this ' },
      { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' and these' },
    ] });
    const inline = compareDocs(older, newer).doc.content![0].content!;
    const gone = inline.find((n) => n.marks?.some((m) => m.type === 'diffRemoved'))!;
    expect(gone.text).toBe('words');
    expect(gone.marks!.map((m) => m.type)).toEqual(['bold', 'diffRemoved']);
    expect(inline.find((n) => n.text === 'bold')!.marks!.map((m) => m.type)).toEqual(['bold']);
  });

  it('keeps hard breaks in the right place', () => {
    const line = (first: string, second: string) => doc({ type: 'paragraph', content: [
      { type: 'text', text: first }, { type: 'hardBreak' }, { type: 'text', text: second },
    ] });
    const inline = compareDocs(line('roses are red', 'violets blue'), line('roses are pink', 'violets blue')).doc.content![0].content!;
    expect(inline.filter((n) => n.type === 'hardBreak')).toHaveLength(1);
    expect(inline.at(-1)!.text).toBe('violets blue');
  });

  it('shows a moved paragraph as removed and added', () => {
    const [a, b, c] = [words(10, 'a'), words(10, 'b'), words(10, 'c')];
    const result = compareDocs(doc(p(a), p(b), p(c)), doc(p(b), p(c), p(a)));
    expect(removed(result.doc)).toEqual([a]);
    expect(added(result.doc)).toEqual([a]);
    expect(result.changes).toBe(2);
  });

  it('treats a run of new paragraphs as one change', () => {
    const [a, x, y, z] = [words(10, 'a'), words(10, 'x'), words(10, 'y'), words(10, 'z')];
    const result = compareDocs(doc(p(a)), doc(p(a), p(x), p(y), p(z)));
    expect(result.changes).toBe(1);
    expect(added(result.doc)).toEqual([x, y, z]);
    expect(result.wordsAdded).toBe(30);
  });

  it('says so when the words are the same but the formatting changed', () => {
    const plain = doc(p('the same words'));
    const bold = doc({ type: 'paragraph', content: [{ type: 'text', text: 'the same words', marks: [{ type: 'bold' }] }] });
    const result = compareDocs(plain, bold);
    expect(result.changes).toBe(1);
    expect(result.doc.content![0].attrs).toMatchObject({ diffBlock: 'format', diffChange: 1 });
    expect(result).toMatchObject({ wordsAdded: 0, wordsRemoved: 0 });
  });

  it("doesn't mistake attributes left at their defaults for a change", () => {
    expect(compareDocs(doc(p('the same words')), doc(p('the same words', { textAlign: null }))).changes).toBe(0);
    expect(compareDocs(doc(p('the same words', { textAlign: null })), doc(p('the same words'))).changes).toBe(0);
    expect(compareDocs(doc(p('the same words')), doc(p('the same words', { textAlign: 'center' }))).changes).toBe(1);
  });

  it('says so when a paragraph becomes a heading', () => {
    const result = compareDocs(doc(p('Chapter One')), doc({ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Chapter One' }] }));
    expect(result.doc.content![0].type).toBe('heading');
    expect(result.doc.content![0].attrs).toMatchObject({ diffBlock: 'format', level: 1 });
  });

  it('marks a scene break that has no text', () => {
    const [a, b] = [words(10, 'a'), words(10, 'b')];
    const result = compareDocs(doc(p(a), { type: 'horizontalRule' }, p(b)), doc(p(a), p(b)));
    expect(result.changes).toBe(1);
    expect(result.doc.content!.map((n) => n.type)).toEqual(['paragraph', 'horizontalRule', 'paragraph']);
    expect(result.doc.content![1].attrs).toEqual({ diffBlock: 'removed', diffChange: 1 });
  });

  it("doesn't call a blank line a change", () => {
    const [a, b] = [words(10, 'a'), words(10, 'b')];
    expect(compareDocs(doc(p(a), p(''), p(b)), doc(p(a), p(b))).changes).toBe(0);
    expect(compareDocs(doc(p(a), p(b)), doc(p(a), p(''), p(b))).changes).toBe(0);
  });

  it('compares inside lists, keeping the list whole', () => {
    const list = (...items: string[]) => doc({ type: 'bulletList', content: items.map((text) => ({ type: 'listItem', content: [p(text)] })) });
    const result = compareDocs(list('first item here', 'second item here'), list('first item here', 'second item here', 'third entirely fresh line'));
    expect(result.doc.content).toHaveLength(1);
    expect(result.doc.content![0].content).toHaveLength(3);
    expect(added(result.doc)).toEqual(['third entirely fresh line']);
    expect(removed(result.doc)).toEqual([]);
  });

  it('compares inside table cells, keeping the table the same shape', () => {
    const table = (cell: string) => doc({ type: 'table', content: [{ type: 'tableRow', content: [
      { type: 'tableCell', content: [p('the same heading text')] },
      { type: 'tableCell', content: [p(cell)] },
    ] }] });
    const result = compareDocs(table('three old words'), table('three new words'));
    expect(result.doc.content![0].content![0].content).toHaveLength(2);
    expect(removed(result.doc)).toEqual(['old']);
    expect(added(result.doc)).toEqual(['new']);
  });

  it('compares a chat message by its text, and shows a new sender as a replaced message', () => {
    const chat = (sender: string, text: string) => doc({ type: 'chat', attrs: { title: 'Group' }, content: [
      { type: 'chatMessage', attrs: { sender, time: '9:41', sent: false }, content: [{ type: 'text', text }] },
    ] });
    const edited = compareDocs(chat('Mara', 'see you at the old ferry'), chat('Mara', 'see you at the new ferry'));
    expect(edited.doc.content![0].content).toHaveLength(1);
    expect(removed(edited.doc)).toEqual(['old']);

    const resent = compareDocs(chat('Mara', 'see you at the ferry'), chat('Ana', 'see you at the ferry'));
    expect(resent.doc.content![0].content!.map((m) => m.attrs!.sender)).toEqual(['Mara', 'Ana']);
    expect(removed(resent.doc)).toEqual(['see you at the ferry']);
    expect(added(resent.doc)).toEqual(['see you at the ferry']);
  });

  it('notices a change of page format, and keeps the newer one', () => {
    const result = compareDocs(
      { ...doc(p('text')), attrs: { format: 'book', customFormat: null } },
      { ...doc(p('text')), attrs: { format: 'manuscript', customFormat: null } },
    );
    expect(result.formatChanged).toBe(true);
    expect(result.changes).toBe(0);
    expect(result.doc.attrs!.format).toBe('manuscript');
  });

  it('handles an empty document on either side', () => {
    const empty = doc(p(''));
    expect(compareDocs(empty, doc(p('new words'))).wordsAdded).toBe(2);
    expect(compareDocs(doc(p('old words')), empty).wordsRemoved).toBe(2);
    expect(compareDocs({ type: 'doc' }, { type: 'doc' }).doc.content).toEqual([{ type: 'paragraph' }]);
  });

  it("doesn't change what it's given", () => {
    const older = doc(p('the old ferry left at dawn'), { type: 'horizontalRule' });
    const newer = doc(p('the new ferry left at dawn'));
    const [olderCopy, newerCopy] = [structuredClone(older), structuredClone(newer)];
    compareDocs(older, newer);
    expect(older).toEqual(olderCopy);
    expect(newer).toEqual(newerCopy);
  });

  it('always holds both documents: either can be read back out of the result', () => {
    // A small repeatable generator, so a failure here happens every time.
    let seed = 12345;
    const random = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % n; };
    const vocab = "the ferry had left when Ana's letter, soft and grey; reached water? nobody knew it".split(' ');
    const sentence = () => Array.from({ length: 3 + random(25) }, () => vocab[random(vocab.length)]).join(' ');
    for (let round = 0; round < 40; round++) {
      const older = Array.from({ length: 1 + random(30) }, sentence);
      const newer = older.flatMap((text) => {
        const roll = random(10);
        if (roll === 0) return [];
        if (roll === 1) return [text, sentence()];
        if (roll < 5) return [text.split(' ').map((w) => (random(5) ? w : vocab[random(vocab.length)])).join(' ')];
        return [text];
      });
      const result = compareDocs(doc(...older.map((t) => p(t))), doc(...newer.map((t) => p(t))));
      expect(blocksOf(side(result.doc, 'diffRemoved'))).toEqual(newer);
      expect(blocksOf(side(result.doc, 'diffAdded'))).toEqual(older);
    }
  });
});
