import type { JSONContent } from '@tiptap/core';
import { alignBlocks, compareWords, nodeText, sameJSON } from './compare';
import { isBreak } from './sceneBreak';

/**
 * Matches the passages of two drafts, for composing a new draft from them.
 * compare.ts pairs blocks that stayed in order and mostly read the same. A writer
 * choosing between drafts also needs to see what that leaves apart: passages that
 * were rewritten, joined, split or moved. This adds those, takes the writer's own
 * corrections, and builds the result of their choices.
 *
 * It only handles plain JSON, so it can run in a Web Worker, and it never changes
 * what it's given. Blocks are named by their index in their draft. Drafts being
 * composed are frozen, so those indexes stay true between sittings.
 */

export type RowKind =
  | 'same'
  /** One block on each side, with some of it changed. */
  | 'edited'
  /** One block on each side, sharing few enough words that the pairing is only likely. */
  | 'rewritten'
  /** Several blocks in the base became fewer in the other. */
  | 'joined'
  /** One block in the base became several in the other. */
  | 'split'
  /** Two different scene dividers, such as a rule and a ~name~ line. */
  | 'break'
  | 'baseOnly'
  | 'otherOnly';

/** One passage: what it is in each draft. Every block of both drafts is in exactly one row. */
export interface Row {
  /** Stays the same for these blocks whenever they're matched again, so choices can be saved against it. */
  key: string;
  kind: RowKind;
  base: number[];
  other: number[];
  /** The writer made this match. */
  matchedByWriter?: boolean;
  /** Only in the base, and probably became this block of the other draft elsewhere. */
  movedTo?: number;
  /** Only in the other draft, and probably came from this block of the base elsewhere. */
  movedFrom?: number;
}

/**
 * The writer's corrections, applied in order. `match` makes these blocks one passage,
 * at the place of the first base block, whatever they were matched with before.
 * `separate` stops these blocks being matched or linked as moved.
 */
export type Correction =
  | { type: 'match'; base: number[]; other: number[] }
  | { type: 'separate'; base: number[]; other: number[] };

export interface Rename {
  from: string;
  to: string;
  /** How many passages make the swap. */
  passages: number;
}

export interface Alignment {
  rows: Row[];
  renames: Rename[];
}

export interface AlignOptions {
  sceneMarker?: string;
  corrections?: Correction[];
}

export type Choice = 'base' | 'other' | 'both' | 'neither';
/** By row key. A passage with no choice counts as the base. */
export type Choices = Record<string, Choice>;

// ---------- scene breaks ----------

/**
 * Whether a line is the writer's own scene marker. A marker like ~name~ or ~❄~
 * stands for every line of that form, so one setting covers ~Mara~ and ~Tom~.
 */
export function matchesSceneMarker(line: string, marker?: string): boolean {
  const wanted = marker?.trim();
  if (!wanted) return false;
  const text = line.trim();
  if (/^~[^~]+~$/.test(wanted)) return /^~[^~]+~$/.test(text);
  return text === wanted;
}

const isMarker = (node: JSONContent, marker?: string) => node.type === 'paragraph' && matchesSceneMarker(nodeText(node), marker);

/** Headings, scene breaks and the writer's own marker all start a new scene. */
export const isSceneBreak = (node: JSONContent, marker?: string) => isBreak(node) || isMarker(node, marker);
const isDivider = (node: JSONContent, marker?: string) => node.type !== 'heading' && isSceneBreak(node, marker);

/**
 * Groups rows into scenes, in order, each starting at a row that holds a break in
 * either draft. A scene that moved shows up as two: one only in each draft.
 */
export function scenesOf(base: JSONContent[], other: JSONContent[], rows: Row[], marker?: string): Row[][] {
  const scenes: Row[][] = [];
  for (const row of rows) {
    const breaks = row.base.some((i) => isSceneBreak(base[i], marker)) || row.other.some((j) => isSceneBreak(other[j], marker));
    if (breaks || !scenes.length) scenes.push([]);
    scenes[scenes.length - 1].push(row);
  }
  return scenes;
}

// ---------- counting words ----------

/** Below this share of words, two blocks in the same gap aren't worth calling a rewrite. */
const REWRITTEN = 0.3;
const REWRITTEN_WORDS = 3;
/** Blocks alone in each draft that share this much probably moved. */
const MOVED = 0.5;
/** A block alone beside a pair is part of it if this much of the pair's unmatched words are its words, or the other way round. */
const JOINED = 0.75;
const JOINED_WORDS = 4;
/** A one-word swap in this many passages is probably a rename. */
const RENAMED_PASSAGES = 3;
/** How far from its proportional place a rewrite can sit in a gap. It keeps a gap of thousands of rewritten blocks affordable. */
const REWRITTEN_REACH = 50;
/** A word in more than this share of the candidates says nothing about which one moved, so isn't looked up. */
const COMMON_WORD = 0.05;
/** Shorter sentences repeat by chance, or on purpose. */
const REPEATED_SENTENCE_WORDS = 4;

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
type Bag = Map<string, number>;

function bagOf(node: JSONContent): Bag {
  const bag: Bag = new Map();
  for (const word of nodeText(node).toLowerCase().match(WORD) ?? []) bag.set(word, (bag.get(word) ?? 0) + 1);
  return bag;
}
const sizeOf = (bag: Bag) => { let n = 0; for (const c of bag.values()) n += c; return n; };
function sharedWords(a: Bag, b: Bag): number {
  let n = 0;
  for (const [word, count] of a) n += Math.min(count, b.get(word) ?? 0);
  return n;
}
function addTo(total: Bag, bag: Bag) {
  for (const [word, count] of bag) total.set(word, (total.get(word) ?? 0) + count);
}
function without(a: Bag, b: Bag): Bag {
  const out: Bag = new Map();
  for (const [word, count] of a) {
    const left = count - (b.get(word) ?? 0);
    if (left > 0) out.set(word, left);
  }
  return out;
}

const hasOwnWords = (node: JSONContent) => node.type === 'paragraph' || node.type === 'heading';

// ---------- matching ----------

/** A row while it's being worked out. Its kind and key come at the end. */
interface Draft {
  base: number[];
  other: number[];
  rewritten?: boolean;
  matchedByWriter?: boolean;
  movedTo?: number;
  movedFrom?: number;
}
const isLone = (row: Draft) => !row.base.length || !row.other.length;

class Matcher {
  private readonly baseWords: Bag[];
  private readonly otherWords: Bag[];

  constructor(private readonly base: JSONContent[], private readonly other: JSONContent[], private readonly marker?: string) {
    this.baseWords = base.map(bagOf);
    this.otherWords = other.map(bagOf);
  }

  /**
   * Within a stretch with no pair, dividers and headings pair in order, since they mark the same
   * place. Then each passage takes its closest partner, as long as that doesn't cross another pair.
   */
  private pairGap(baseAt: number[], otherAt: number[], out: Draft[]) {
    const { base, other, marker } = this;
    const links: { i: number; j: number; rewritten: boolean }[] = [];
    const sameRole = (test: (node: JSONContent) => boolean) => {
      const js = otherAt.filter((j) => test(other[j]));
      baseAt.filter((i) => test(base[i])).slice(0, js.length).forEach((i, n) => links.push({ i, j: js[n], rewritten: false }));
    };
    sameRole((node) => isDivider(node, marker));
    sameRole((node) => node.type === 'heading');
    const taken = new Set(links.flatMap((link) => [`b${link.i}`, `o${link.j}`]));

    baseAt.forEach((i, place) => {
      if (taken.has(`b${i}`) || !hasOwnWords(base[i])) return;
      let closest = 0;
      let partner = -1;
      const middle = Math.floor((place * otherAt.length) / baseAt.length);
      const reach = otherAt.slice(Math.max(0, middle - REWRITTEN_REACH), middle + REWRITTEN_REACH + 1);
      for (const j of reach) {
        if (taken.has(`o${j}`) || base[i].type !== other[j].type) continue;
        const shared = sharedWords(this.baseWords[i], this.otherWords[j]);
        const score = (2 * shared) / (sizeOf(this.baseWords[i]) + sizeOf(this.otherWords[j]) || 1);
        if (score >= REWRITTEN && shared >= REWRITTEN_WORDS && score > closest) {
          closest = score;
          partner = j;
        }
      }
      if (partner >= 0) links.push({ i, j: partner, rewritten: true });
    });

    links.sort((x, y) => x.i - y.i);
    let lastOther = -1;
    let nextBase = 0;
    let nextOther = 0;
    for (const { i, j, rewritten } of links) {
      // Two passages can have the same closest partner. The first keeps it.
      if (j <= lastOther) continue;
      lastOther = j;
      while (baseAt[nextBase] < i) out.push({ base: [baseAt[nextBase++]], other: [] });
      while (otherAt[nextOther] < j) out.push({ base: [], other: [otherAt[nextOther++]] });
      out.push({ base: [i], other: [j], rewritten });
      nextBase++;
      nextOther++;
    }
    while (nextBase < baseAt.length) out.push({ base: [baseAt[nextBase++]], other: [] });
    while (nextOther < otherAt.length) out.push({ base: [], other: [otherAt[nextOther++]] });
  }

  private pairGaps(rows: Draft[]): Draft[] {
    const out: Draft[] = [];
    for (let start = 0; start < rows.length;) {
      if (!isLone(rows[start])) {
        out.push(rows[start++]);
        continue;
      }
      let end = start;
      while (end < rows.length && isLone(rows[end])) end++;
      const gap = rows.slice(start, end);
      this.pairGap(gap.flatMap((row) => row.base), gap.flatMap((row) => row.other), out);
      start = end;
    }
    return out;
  }

  /** The pair has words on one side that its other side lacks. If this lone block supplies them, it belongs to the pair. */
  private belongsTo(row: Draft, pair: Draft | undefined): boolean {
    if (!pair || isLone(pair)) return false;
    const { base, other, marker } = this;
    const onBase = row.base.length > 0;
    const node = onBase ? base[row.base[0]] : other[row.other[0]];
    if (node.type !== 'paragraph' || isDivider(node, marker)) return false;
    const blocks = [...pair.base.map((i) => base[i]), ...pair.other.map((j) => other[j])];
    if (!blocks.every((block) => block.type === 'paragraph') || blocks.some((block) => isDivider(block, marker))) return false;

    const own = onBase ? this.baseWords : this.otherWords;
    const opposite = onBase ? this.otherWords : this.baseWords;
    const ownSide: Bag = new Map();
    const oppositeSide: Bag = new Map();
    (onBase ? pair.base : pair.other).forEach((at) => addTo(ownSide, own[at]));
    (onBase ? pair.other : pair.base).forEach((at) => addTo(oppositeSide, opposite[at]));
    const words = own[onBase ? row.base[0] : row.other[0]];
    const unmatched = without(oppositeSide, ownSide);
    const shared = sharedWords(words, unmatched);
    if (shared < JOINED_WORDS) return false;
    return Math.max(shared / sizeOf(words), shared / sizeOf(unmatched)) >= JOINED;
  }

  /** Folds lone blocks into a pair beside them, one at a time, since each changes what the pair still lacks. */
  private foldInParts(rows: Draft[]): Draft[] {
    const out = [...rows];
    for (let changed = true; changed;) {
      changed = false;
      for (let at = 0; at < out.length; at++) {
        const row = out[at];
        if (!isLone(row)) continue;
        const pair = this.belongsTo(row, out[at - 1]) ? out[at - 1] : this.belongsTo(row, out[at + 1]) ? out[at + 1] : null;
        if (!pair) continue;
        pair.base = [...pair.base, ...row.base].sort((x, y) => x - y);
        pair.other = [...pair.other, ...row.other].sort((x, y) => x - y);
        pair.rewritten = false;
        out.splice(at, 1);
        at = Math.max(-1, at - 2);
        changed = true;
      }
    }
    return out;
  }

  /** Links what's left alone in each draft and looks alike. Each stays in its place, for the writer to keep one. */
  private linkMoves(rows: Draft[], keptApart: Set<string>) {
    const alone = rows.filter((row) => !row.base.length);
    // Only those sharing a telling word can be alike enough, which saves comparing everything with everything.
    const byWord = new Map<string, Draft[]>();
    for (const candidate of alone) {
      for (const word of this.otherWords[candidate.other[0]].keys()) {
        const list = byWord.get(word);
        if (list) list.push(candidate);
        else byWord.set(word, [candidate]);
      }
    }
    const common = Math.max(10, alone.length * COMMON_WORD);
    for (const row of rows) {
      if (row.other.length || row.base.length !== 1) continue;
      const i = row.base[0];
      const wordsA = this.baseWords[i];
      const sizeA = sizeOf(wordsA);
      let closest = 0;
      let partner: Draft | undefined;
      const candidates = new Set<Draft>();
      for (const word of wordsA.keys()) {
        const list = byWord.get(word);
        if (list && list.length <= common) for (const candidate of list) candidates.add(candidate);
      }
      for (const candidate of candidates) {
        const j = candidate.other[0];
        if (candidate.movedFrom !== undefined || candidate.other.length !== 1 || this.base[i].type !== this.other[j].type || keptApart.has(`${i}:${j}`)) continue;
        const sizeB = sizeOf(this.otherWords[j]);
        // Even if every word in the smaller one matched, it may not be enough to bother counting.
        if ((2 * Math.min(sizeA, sizeB)) / (sizeA + sizeB || 1) < MOVED) continue;
        const score = (2 * sharedWords(wordsA, this.otherWords[j])) / (sizeA + sizeB || 1);
        if (score >= MOVED && score > closest) {
          closest = score;
          partner = candidate;
        }
      }
      if (partner) {
        row.movedTo = partner.other[0];
        partner.movedFrom = i;
      }
    }
  }

  private applyCorrections(rows: Draft[], corrections: Correction[]): { rows: Draft[]; keptApart: Set<string> } {
    const keptApart = new Set<string>();
    let out = rows;
    const validBase = (i: number) => Number.isInteger(i) && i >= 0 && i < this.base.length;
    const validOther = (j: number) => Number.isInteger(j) && j >= 0 && j < this.other.length;
    for (const correction of corrections) {
      const baseAt = [...new Set(correction.base.filter(validBase))].sort((x, y) => x - y);
      const otherAt = [...new Set(correction.other.filter(validOther))].sort((x, y) => x - y);
      if (correction.type === 'separate') for (const i of baseAt) for (const j of otherAt) keptApart.add(`${i}:${j}`);
      if (!baseAt.length || !otherAt.length) continue;

      const next: Draft[] = [];
      let placed = false;
      for (const row of out) {
        const inBase = row.base.filter((i) => baseAt.includes(i));
        const inOther = row.other.filter((j) => otherAt.includes(j));
        const touched = inBase.length > 0 || inOther.length > 0;
        if (!touched) {
          next.push(row);
          continue;
        }
        if (correction.type === 'separate') {
          // Everything in the row goes its own way, in order. A match can then rebuild any part of it.
          if (inBase.length && inOther.length) {
            row.base.forEach((i) => next.push({ base: [i], other: [] }));
            row.other.forEach((j) => next.push({ base: [], other: [j] }));
          } else next.push(row);
          continue;
        }
        const restBase = row.base.filter((i) => !baseAt.includes(i));
        const restOther = row.other.filter((j) => !otherAt.includes(j));
        const rest: Draft = { ...row, base: restBase, other: restOther, rewritten: false };
        const hasRest = restBase.length > 0 || restOther.length > 0;
        const placeHere = !placed && inBase.includes(baseAt[0]);
        // What's left of the row keeps its side of the order around the new passage.
        if (hasRest && (!placeHere || restBase.some((i) => i < baseAt[0]))) next.push(rest);
        if (placeHere) {
          next.push({ base: baseAt, other: otherAt, matchedByWriter: true });
          placed = true;
          if (hasRest && !restBase.some((i) => i < baseAt[0])) next.push(rest);
        }
      }
      out = next;
    }
    return { rows: out, keptApart };
  }

  private classify(row: Draft): RowKind {
    const { base, other, marker } = this;
    if (!row.other.length) return 'baseOnly';
    if (!row.base.length) return 'otherOnly';
    if (row.base.length > 1) return 'joined';
    if (row.other.length > 1) return 'split';
    const a = base[row.base[0]];
    const b = other[row.other[0]];
    if (sameJSON(a, b)) return 'same';
    if (isDivider(a, marker) && isDivider(b, marker)) return 'break';
    return row.rewritten ? 'rewritten' : 'edited';
  }

  private findRenames(rows: Draft[]): Rename[] {
    const CAPITALISED = /^\p{Lu}[\p{L}'’-]+$/u;
    const found = new Map<string, Rename>();
    for (const row of rows) {
      if (isLone(row)) continue;
      const older = row.base.map((i) => nodeText(this.base[i])).join(' ');
      const newer = row.other.map((j) => nodeText(this.other[j])).join(' ');
      if (older === newer) continue;
      const here = new Map<string, Rename>();
      const changes = compareWords(older, newer);
      changes.forEach((change, at) => {
        const next = changes[at + 1];
        if (change.kind !== 'removed' || next?.kind !== 'added') return;
        const from = change.text.trim();
        const to = next.text.trim();
        if (CAPITALISED.test(from) && CAPITALISED.test(to)) here.set(`${from}\0${to}`, { from, to, passages: 0 });
      });
      for (const [key, rename] of here) {
        const known = found.get(key) ?? rename;
        known.passages++;
        found.set(key, known);
      }
    }
    return [...found.values()].filter((rename) => rename.passages >= RENAMED_PASSAGES);
  }

  run(corrections: Correction[]): Alignment {
    const paired: Draft[] = alignBlocks(this.base, this.other).map(([i, j]) => ({ base: i === null ? [] : [i], other: j === null ? [] : [j] }));
    const { rows, keptApart } = this.applyCorrections(this.foldInParts(this.pairGaps(paired)), corrections);
    this.linkMoves(rows, keptApart);
    return {
      rows: rows.map((row) => ({
        key: `${row.base.join('+')}|${row.other.join('+')}`,
        kind: this.classify(row),
        base: row.base,
        other: row.other,
        ...(row.matchedByWriter && { matchedByWriter: true }),
        ...(row.movedTo !== undefined && { movedTo: row.movedTo }),
        ...(row.movedFrom !== undefined && { movedFrom: row.movedFrom }),
      })),
      renames: this.findRenames(rows),
    };
  }
}

export function alignDrafts(base: JSONContent[], other: JSONContent[], options: AlignOptions = {}): Alignment {
  return new Matcher(base, other, options.sceneMarker).run(options.corrections ?? []);
}

// ---------- building the result ----------

/** Which blocks of each draft a choice keeps in this row. A same row is one passage, however it's chosen. */
function kept(row: Row, choices: Choices): { base: number[]; other: number[] } {
  const choice = choices[row.key] ?? 'base';
  if (choice === 'neither') return { base: [], other: [] };
  if (row.kind === 'same') return { base: row.base, other: [] };
  return {
    base: choice === 'other' ? [] : row.base,
    other: choice === 'base' ? [] : row.other,
  };
}

/** The new draft: copies of exactly the blocks chosen, in row order, base first where both are kept. */
export function buildDraft(base: JSONContent[], other: JSONContent[], rows: Row[], choices: Choices): JSONContent[] {
  const out: JSONContent[] = [];
  for (const row of rows) {
    const keep = kept(row, choices);
    for (const i of keep.base) out.push(structuredClone(base[i]));
    for (const j of keep.other) out.push(structuredClone(other[j]));
  }
  return out.length ? out : [{ type: 'paragraph' }];
}

/** Rows that differ and have no choice yet. They count as the base, and the writer is told how many. */
export const undecided = (rows: Row[], choices: Choices) => rows.filter((row) => row.kind !== 'same' && !choices[row.key]);

// ---------- likely duplicates ----------

export interface Duplicate {
  /** The rows that repeat each other, in order. */
  rows: string[];
  reason: 'moved' | 'sentence';
  /** What repeats, or the opening of the moved passage. */
  text: string;
}

const sentences = new WeakMap<JSONContent, { key: string; text: string }[]>();
const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });

/** The sentences of a block long enough to matter. Worked out once per block, since it's asked again on every choice. */
function sentencesOf(node: JSONContent): { key: string; text: string }[] {
  let found = sentences.get(node);
  if (!found) {
    found = [];
    for (const { segment } of segmenter.segment(nodeText(node))) {
      const words = segment.toLowerCase().match(WORD) ?? [];
      if (words.length >= REPEATED_SENTENCE_WORDS) found.push({ key: words.join(' '), text: segment.trim() });
    }
    sentences.set(node, found);
  }
  return found;
}

function countSentences(blocks: JSONContent[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const block of blocks) for (const { key } of sentencesOf(block)) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
}

const opening = (node: JSONContent) => nodeText(node).split(/\s+/).slice(0, 10).join(' ');

/**
 * What these choices would probably repeat: a moved passage kept in both places, or a
 * sentence the result holds more often than either draft did, so a refrain in the drafts
 * isn't flagged. A row kept as Both is left out, since repeating there is what was asked for.
 */
export function findDuplicates(base: JSONContent[], other: JSONContent[], rows: Row[], choices: Choices): Duplicate[] {
  const out: Duplicate[] = [];
  const byOther = new Map<number, Row>();
  for (const row of rows) if (row.movedFrom !== undefined) byOther.set(row.other[0], row);
  for (const row of rows) {
    if (row.movedTo === undefined || !kept(row, choices).base.length) continue;
    const arrival = byOther.get(row.movedTo);
    if (arrival && kept(arrival, choices).other.length) {
      out.push({ rows: [row.key, arrival.key], reason: 'moved', text: opening(base[row.base[0]]) });
    }
  }
  const coveredByMoves = new Set(out.flatMap((duplicate) => duplicate.rows));

  const inBase = countSentences(base);
  const inOther = countSentences(other);
  const seen = new Map<string, { rows: string[]; count: number; text: string }>();
  for (const row of rows) {
    const keep = kept(row, choices);
    const blocks = [...keep.base.map((i) => base[i]), ...keep.other.map((j) => other[j])];
    for (const block of blocks) {
      for (const { key, text } of sentencesOf(block)) {
        const entry = seen.get(key) ?? { rows: [], count: 0, text };
        entry.count++;
        if (!entry.rows.includes(row.key)) entry.rows.push(row.key);
        seen.set(key, entry);
      }
    }
  }
  const reported = new Set<string>();
  for (const [key, { rows: where, count, text }] of seen) {
    if (where.length < 2 || count <= Math.max(inBase.get(key) ?? 0, inOther.get(key) ?? 0)) continue;
    if (where.every((rowKey) => coveredByMoves.has(rowKey))) continue;
    const place = where.join('\0');
    if (reported.has(place)) continue;
    reported.add(place);
    out.push({ rows: where, reason: 'sentence', text });
  }
  return out;
}
