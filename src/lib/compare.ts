import type { JSONContent } from '@tiptap/core';
import { diffArrays } from 'diff';
import { countWords } from './wordcount';

/**
 * Compares two versions of a document, for showing the writer what changed.
 * Prose has no useful lines, so this first pairs up the blocks of the two
 * versions, then compares the words of each pair. The result is one document
 * holding both sides, with the differences marked (compareView.ts draws it).
 *
 * It only handles plain JSON, so it can run in a Web Worker (compare.worker.ts),
 * and it never changes what it's given.
 */

export type ChangeKind = 'added' | 'removed';

export interface Comparison {
  /** The newer text, with removed text put back. See compareView.ts for the marks and attributes it uses. */
  doc: JSONContent;
  /** How many places differ. Each is numbered from 1, for moving between them. */
  changes: number;
  wordsAdded: number;
  wordsRemoved: number;
  /** The document's page format differs, which isn't shown in the text itself. */
  formatChanged: boolean;
}

// ---------- pairing blocks ----------

/** Past this, two blocks are similar enough to be one block that was edited. */
const SIMILAR = 0.5;
/** Lists, tables and chats change by gaining and losing parts, so they stay paired on less. */
const SIMILAR_CONTAINER = 0.2;
/** How far a pairing can stray from the diagonal. It keeps a gap of thousands of rewritten blocks affordable. */
const BAND = 100;
/** A paragraph that was only added to is still the same paragraph, if it shares this many words. */
const CONTAINED_WORDS = 5;

const isInline = (node: JSONContent) => node.type === 'text' || node.type === 'hardBreak';
const isLeaf = (node: JSONContent) => node.type === 'horizontalRule';
const isTextBlock = (node: JSONContent) => !isLeaf(node) && (!node.content?.length || isInline(node.content[0]));

/**
 * A document can be stored without the attributes at their defaults, where the
 * editor spells them out as null, and that mustn't look like a change of formatting.
 */
const withoutDefaults = (key: string, value: unknown) => {
  if (value === null) return undefined;
  if (key === 'attrs' && Object.values(value as object).every((v) => v === null)) return undefined;
  return value;
};
export const sameJSON = (a: unknown, b: unknown) => JSON.stringify(a, withoutDefaults) === JSON.stringify(b, withoutDefaults);

export function nodeText(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const children = node.content ?? [];
  return children.map(nodeText).join(isTextBlock(node) ? '' : '\n');
}

interface Block {
  node: JSONContent;
  /** Blocks with the same key read the same, whatever their formatting. */
  key: string;
  words: Set<string>;
}

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

function toBlock(node: JSONContent): Block {
  const text = nodeText(node);
  return {
    node,
    key: text || `\0${node.type}`,
    words: new Set(text.toLowerCase().match(WORD) ?? []),
  };
}

function similarity(a: Block, b: Block): number {
  if (a.key === b.key) return 1;
  const small = a.words.size <= b.words.size ? a.words : b.words;
  const large = small === a.words ? b.words : a.words;
  if (!small.size) return 0;
  const container = a.node.type === b.node.type && !isTextBlock(a.node) && !isLeaf(a.node);
  const needed = container ? SIMILAR_CONTAINER : SIMILAR;
  const total = a.words.size + b.words.size;
  // Even if every word in the smaller one matched, it may not be enough to bother counting.
  if ((2 * small.size) / total < needed && small.size < CONTAINED_WORDS) return 0;
  let shared = 0;
  for (const word of small) if (large.has(word)) shared++;
  const score = (2 * shared) / total;
  const contained = shared >= CONTAINED_WORDS && shared / small.size >= 0.8;
  if (score >= needed) return score;
  return contained ? needed : 0;
}

/** Indexes into `values` of its longest strictly rising run. */
function longestRising(values: number[]): number[] {
  const tails: number[] = [];
  const previous = new Array<number>(values.length);
  values.forEach((value, i) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (values[tails[mid]] < value) low = mid + 1;
      else high = mid;
    }
    previous[i] = low > 0 ? tails[low - 1] : -1;
    tails[low] = i;
  });
  const run: number[] = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = previous[i]) run.push(i);
  return run.reverse();
}

/** Pairs of blocks whose text appears exactly once on each side, in an order they agree on. */
function anchors(a: Block[], b: Block[]): [number, number][] {
  const once = (blocks: Block[]) => {
    const seen = new Map<string, number>();
    blocks.forEach((block, i) => seen.set(block.key, seen.has(block.key) ? -1 : i));
    return seen;
  };
  const inB = once(b);
  const pairs: [number, number][] = [];
  for (const [key, i] of once(a)) {
    const j = inB.get(key);
    if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]);
  }
  pairs.sort((x, y) => x[0] - y[0]);
  return longestRising(pairs.map((p) => p[1])).map((i) => pairs[i]);
}

/**
 * The best in-order pairing of two runs of blocks, by similarity, as a list of
 * pairs where null means that block has no partner. Removed blocks come first.
 */
function pairGap(a: Block[], b: Block[], offsetA: number, offsetB: number, out: [number | null, number | null][]) {
  const n = a.length;
  const m = b.length;
  const removed = (from: number, to: number) => { for (let i = from; i < to; i++) out.push([offsetA + i, null]); };
  const added = (from: number, to: number) => { for (let j = from; j < to; j++) out.push([null, offsetB + j]); };
  if (!n || !m) {
    removed(0, n);
    added(0, m);
    return;
  }

  // rows[i][j - first(i)] is the best total for a[i..] and b[j..]. Only a band around the diagonal is
  // kept, and anywhere outside it counts as nothing left to gain.
  const first = (i: number) => Math.max(0, Math.floor((i * m) / n) - BAND);
  const last = (i: number) => Math.min(m - 1, Math.floor((i * m) / n) + BAND);
  const rows: Float64Array[] = [];
  const best = (i: number, j: number) => {
    if (i >= n || j >= m || j < first(i) || j > last(i)) return 0;
    return rows[i][j - first(i)];
  };
  for (let i = n - 1; i >= 0; i--) {
    const low = first(i);
    const high = last(i);
    rows[i] = new Float64Array(Math.max(0, high - low + 1));
    for (let j = high; j >= low; j--) {
      const pair = similarity(a[i], b[j]);
      rows[i][j - low] = Math.max(pair ? pair + best(i + 1, j + 1) : 0, best(i + 1, j), best(i, j + 1));
    }
  }

  let i = 0;
  let j = 0;
  let doneA = 0;
  let doneB = 0;
  // Once the total reaches nothing, no pairs are left, and the rest has no partner.
  while (best(i, j) > 0) {
    const pair = similarity(a[i], b[j]);
    if (pair && best(i, j) === pair + best(i + 1, j + 1)) {
      removed(doneA, i);
      added(doneB, j);
      out.push([offsetA + i, offsetB + j]);
      doneA = ++i;
      doneB = ++j;
    } else if (best(i, j) === best(i + 1, j)) i++;
    else j++;
  }
  removed(doneA, n);
  added(doneB, m);
}

/** Pairs up two lists of sibling nodes. Null means a node has no partner on the other side. */
export function alignBlocks(older: JSONContent[], newer: JSONContent[]): [number | null, number | null][] {
  const a = older.map(toBlock);
  const b = newer.map(toBlock);
  const out: [number | null, number | null][] = [];
  let i = 0;
  let j = 0;
  for (const [anchorA, anchorB] of [...anchors(a, b), [a.length, b.length] as [number, number]]) {
    pairGap(a.slice(i, anchorA), b.slice(j, anchorB), i, j, out);
    if (anchorA < a.length) out.push([anchorA, anchorB]);
    i = anchorA + 1;
    j = anchorB + 1;
  }
  return out;
}

// ---------- comparing words ----------

/** Past this many differences in one block, it's quicker and clearer to show it as replaced. */
const MAX_EDITS = 4000;

// Words stay whole, like the word count's. Chinese and Japanese have no spaces, so each character stands alone.
const TOKEN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*|\s+|[^\p{L}\p{N}\s]/gu;

export const tokenize = (text: string): string[] => text.match(TOKEN) ?? [];

export interface WordChange {
  kind: 'same' | ChangeKind;
  text: string;
}

/**
 * The words of two texts, in order, as what stayed, went and arrived. Within one
 * change, what went comes first. A lone space between two changes is folded into
 * them, so a reworded phrase reads as one change and not a word-by-word zigzag.
 */
export function compareWords(older: string, newer: string): WordChange[] {
  if (older === newer) return older ? [{ kind: 'same', text: older }] : [];
  const parts = diffArrays(tokenize(older), tokenize(newer), { maxEditLength: MAX_EDITS });
  if (!parts) {
    return [
      ...(older ? [{ kind: 'removed' as const, text: older }] : []),
      ...(newer ? [{ kind: 'added' as const, text: newer }] : []),
    ];
  }

  const out: WordChange[] = [];
  let removed = '';
  let added = '';
  const finishChange = () => {
    if (removed) out.push({ kind: 'removed', text: removed });
    if (added) out.push({ kind: 'added', text: added });
    removed = '';
    added = '';
  };
  parts.forEach((part, at) => {
    const text = part.value.join('');
    if (part.removed) removed += text;
    else if (part.added) added += text;
    else if ((removed || added) && at < parts.length - 1 && !text.trim()) {
      removed += text;
      added += text;
    } else {
      finishChange();
      out.push({ kind: 'same', text });
    }
  });
  finishChange();
  return out;
}

// ---------- building the merged document ----------

/** Cuts inline content by character position, with a hard break counting as one character. */
function sliceInline(inline: JSONContent[], from: number, to: number): JSONContent[] {
  const out: JSONContent[] = [];
  let at = 0;
  for (const node of inline) {
    const length = node.type === 'text' ? (node.text ?? '').length : 1;
    const start = Math.max(from, at);
    const end = Math.min(to, at + length);
    if (start < end) {
      out.push(node.type === 'text' ? { ...node, text: node.text!.slice(start - at, end - at) } : node);
    }
    at += length;
  }
  return out;
}

const markName = (kind: ChangeKind) => (kind === 'added' ? 'diffAdded' : 'diffRemoved');

const withMark = (inline: JSONContent[], kind: ChangeKind, change: number): JSONContent[] =>
  inline.map((node) => ({ ...node, marks: [...(node.marks ?? []), { type: markName(kind), attrs: { change } }] }));

class Merger {
  changes = 0;
  wordsAdded = 0;
  wordsRemoved = 0;
  /** The last thing written was a whole changed block, so the next one can join its change. */
  private inBlockChange = false;

  private newChange() {
    this.inBlockChange = false;
    return ++this.changes;
  }

  private count(kind: ChangeKind, text: string) {
    if (kind === 'added') this.wordsAdded += countWords(text);
    else this.wordsRemoved += countWords(text);
  }

  /** A block that's only on one side. Its text is marked, or the block itself when it has no text. */
  private whole(node: JSONContent, kind: ChangeKind): JSONContent | null {
    const text = nodeText(node);
    if (!text.trim() && !isLeaf(node) && isTextBlock(node)) return kind === 'added' ? node : null;
    if (!this.inBlockChange) {
      this.newChange();
      this.inBlockChange = true;
    }
    this.count(kind, text);
    return this.markAll(node, kind, this.changes);
  }

  private markAll(node: JSONContent, kind: ChangeKind, change: number): JSONContent {
    if (isLeaf(node)) return { ...node, attrs: { ...node.attrs, diffBlock: kind, diffChange: change } };
    if (!node.content) return node;
    if (isTextBlock(node)) return { ...node, content: withMark(node.content, kind, change) };
    return { ...node, content: node.content.map((child) => this.markAll(child, kind, change)) };
  }

  private pairedText(older: JSONContent, newer: JSONContent): JSONContent {
    const before = older.content ?? [];
    const after = newer.content ?? [];
    const parts = compareWords(nodeText(older), nodeText(newer));
    if (parts.every((part) => part.kind === 'same')) {
      this.inBlockChange = false;
      // The same words, so if anything differs it's how they look or what kind of block they're in.
      if (sameJSON(older, newer)) return newer;
      const change = this.newChange();
      return { ...newer, attrs: { ...newer.attrs, diffBlock: 'format', diffChange: change } };
    }

    const content: JSONContent[] = [];
    let atOld = 0;
    let atNew = 0;
    let change = 0;
    parts.forEach((part) => {
      const size = part.text.length;
      if (part.kind === 'same') {
        content.push(...sliceInline(after, atNew, atNew + size));
        atOld += size;
        atNew += size;
        change = 0;
        return;
      }
      if (!change) change = this.newChange();
      this.count(part.kind, part.text);
      if (part.kind === 'removed') {
        content.push(...withMark(sliceInline(before, atOld, atOld + size), 'removed', change));
        atOld += size;
      } else {
        content.push(...withMark(sliceInline(after, atNew, atNew + size), 'added', change));
        atNew += size;
      }
    });
    this.inBlockChange = false;
    return { ...newer, content };
  }

  private pair(older: JSONContent, newer: JSONContent): JSONContent[] {
    if (sameJSON(older, newer)) {
      this.inBlockChange = false;
      return [newer];
    }
    // A chat's sender, time and title are labels rather than text, so a change to one shows as the whole thing replaced.
    // A message has no place for a note about its formatting either, so the same goes for that.
    const labelsChanged = (older.type === 'chat' && !sameJSON(older.attrs, newer.attrs))
      || (older.type === 'chatMessage' && (!sameJSON(older.attrs, newer.attrs) || nodeText(older) === nodeText(newer)));
    if (isTextBlock(older) && isTextBlock(newer) && !labelsChanged) return [this.pairedText(older, newer)];
    if (older.type === newer.type && !isLeaf(older) && !labelsChanged) {
      return [{ ...newer, content: this.siblings(older.content ?? [], newer.content ?? []) }];
    }
    return [this.whole(older, 'removed'), this.whole(newer, 'added')].filter((n): n is JSONContent => !!n);
  }

  siblings(older: JSONContent[], newer: JSONContent[]): JSONContent[] {
    const out: JSONContent[] = [];
    for (const [i, j] of alignBlocks(older, newer)) {
      if (i !== null && j !== null) out.push(...this.pair(older[i], newer[j]));
      else {
        const node = i !== null ? this.whole(older[i], 'removed') : this.whole(newer[j!], 'added');
        if (node) out.push(node);
      }
    }
    return out;
  }
}

/** Compares an older version of a document with a newer one. */
export function compareDocs(older: JSONContent, newer: JSONContent): Comparison {
  const merger = new Merger();
  const content = merger.siblings(older.content ?? [], newer.content ?? []);
  return {
    doc: { ...newer, content: content.length ? content : [{ type: 'paragraph' }] },
    changes: merger.changes,
    wordsAdded: merger.wordsAdded,
    wordsRemoved: merger.wordsRemoved,
    formatChanged: !sameJSON(older.attrs?.format ?? null, newer.attrs?.format ?? null)
      || !sameJSON(older.attrs?.customFormat ?? null, newer.attrs?.customFormat ?? null),
  };
}
