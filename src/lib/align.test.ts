import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { alignDrafts, buildDraft, findDuplicates, isSceneBreak, matchesSceneMarker, scenesOf, undecided, type Alignment, type Choice, type Choices, type Correction, type Row } from './align';
import { nodeText, sameJSON } from './compare';
import { ferry1, ferry2 } from '../../test/fixtures/ferry';
import longestNight from '../../test/fixtures/longest-night.json';

const night1 = longestNight.draft1 as JSONContent[];
const night2 = longestNight.draft2 as JSONContent[];
const MARKER = '~❄~';

const p = (text: string, attrs?: Record<string, unknown>): JSONContent => ({ type: 'paragraph', ...(attrs && { attrs }), content: [{ type: 'text', text }] });
const at = (draft: JSONContent[], words: string) => {
  const found = draft.findIndex((node) => nodeText(node).includes(words));
  if (found < 0) throw new Error(`no block has: ${words}`);
  return found;
};
const rowOf = (rows: Row[], side: 'base' | 'other', index: number) => rows.find((row) => row[side].includes(index))!;
const chooseAll = (rows: Row[], choice: Choice): Choices => Object.fromEntries(rows.map((row) => [row.key, choice]));
const sameDraft = (a: JSONContent[], b: JSONContent[]) => expect(sameJSON(a, b)).toBe(true);
/** Every block of both drafts is in exactly one row. */
function expectEveryBlockOnce({ rows }: Alignment, base: JSONContent[], other: JSONContent[]) {
  const sorted = (list: number[]) => [...list].sort((x, y) => x - y);
  expect(sorted(rows.flatMap((row) => row.base))).toEqual(base.map((_, i) => i));
  expect(sorted(rows.flatMap((row) => row.other))).toEqual(other.map((_, i) => i));
}

describe('matching two drafts of The Longest Night', () => {
  const { rows, renames } = alignDrafts(night1, night2, { sceneMarker: MARKER });
  const base = (words: string) => rowOf(rows, 'base', at(night1, words));
  const other = (words: string) => rowOf(rows, 'other', at(night2, words));

  it('uses every block once', () => {
    expectEveryBlockOnce({ rows, renames }, night1, night2);
  });

  it('flags the rename', () => {
    expect(renames).toEqual([{ from: 'Tilly', to: 'Tamsin', passages: 6 }]);
  });

  it('matches the rule to the custom marker at every scene break', () => {
    const breaks = rows.filter((row) => row.kind === 'break');
    expect(breaks).toHaveLength(3);
    for (const row of breaks) {
      expect(night1[row.base[0]].type).toBe('horizontalRule');
      expect(nodeText(night2[row.other[0]])).toBe(MARKER);
    }
  });

  it('matches the heavily rewritten opening', () => {
    expect(base('The snow came early').other).toEqual([at(night2, 'Winter arrived')]);
  });

  it('matches two paragraphs to one when they were merged', () => {
    const row = base('The Yule log');
    expect(row.kind).toBe('joined');
    expect(row.base).toEqual([at(night1, 'The Yule log'), at(night1, 'The flame caught')]);
    expect(row.other).toEqual([at(night2, 'The Yule log')]);
  });

  it('matches one paragraph to two when it was split', () => {
    const row = base('The hound on the step');
    expect(row.kind).toBe('split');
    expect(row.other).toEqual([at(night2, 'The hound on the step'), at(night2, 'It had eaten')]);
  });

  it('links the moved passage, leaving each in its place', () => {
    const left = base('Marigold thought about her grandmother');
    const arrived = other('She thought, too');
    expect(left.kind).toBe('baseOnly');
    expect(arrived.kind).toBe('otherOnly');
    expect(left.movedTo).toBe(arrived.other[0]);
    expect(arrived.movedFrom).toBe(left.base[0]);
  });

  it('shows the cut as a deletion, and the new lines as additions', () => {
    expect(base('"Are they real?"').kind).toBe('baseOnly');
    expect(base('"Are they real?"').movedTo).toBeUndefined();
    expect(other('"And if I cannot?"').kind).toBe('otherOnly');
    expect(other('"Then we\'ll both find out,"').kind).toBe('otherOnly');
  });

  it('matches the changed ending as a likely rewrite', () => {
    const row = base('The dog stayed');
    expect(row.kind).toBe('rewritten');
    expect(row.other).toEqual([at(night2, 'The dog stayed')]);
  });

  it('leaves unchanged passages as the same', () => {
    expect(base('She opened the door').kind).toBe('same');
    expect(rows.filter((row) => row.kind === 'same')).toHaveLength(14);
  });

  it('mirrors when the drafts swap sides', () => {
    const back = alignDrafts(night2, night1, { sceneMarker: MARKER }).rows;
    const count = (list: Row[], kind: Row['kind']) => list.filter((row) => row.kind === kind).length;
    expect(count(back, 'joined')).toBe(count(rows, 'split'));
    expect(count(back, 'split')).toBe(count(rows, 'joined'));
    expect(count(back, 'baseOnly')).toBe(count(rows, 'otherOnly'));
    expect(count(back, 'same')).toBe(count(rows, 'same'));
  });
});

describe('drafts written to trap the matcher', () => {
  const { rows } = alignDrafts(ferry1, ferry2);
  const base = (index: number) => rowOf(rows, 'base', index);

  it('uses every block once', () => {
    expectEveryBlockOnce({ rows, renames: [] }, ferry1, ferry2);
  });

  it('matches a renamed heading in the same place', () => {
    expect(base(0).other).toEqual([0]);
    expect(base(0).kind).toBe('edited');
  });

  it("doesn't match unrelated text just because it's in the same place", () => {
    expect(base(3).kind).toBe('baseOnly');
    expect(rowOf(rows, 'other', 3).kind).toBe('otherOnly');
  });

  it('keeps near-identical paragraphs with their own partners', () => {
    expect(base(4)).toMatchObject({ kind: 'same', other: [4] });
    expect(base(5)).toMatchObject({ kind: 'edited', other: [5] });
  });

  it('pairs repeated lines in order, and shows the removed one as a deletion', () => {
    expect(base(2).other).toEqual([2]);
    expect(base(7).other).toEqual([7]);
    expect(base(8).kind).toBe('baseOnly');
    expect(base(17).other).toEqual([14]);
  });

  it('matches three paragraphs joined into one', () => {
    expect(base(10)).toMatchObject({ kind: 'joined', base: [10, 11, 12], other: [9] });
  });

  it('handles two swapped paragraphs as one match and one move', () => {
    expect(base(14).other).toEqual([10]);
    expect(base(13).movedTo).toBe(11);
  });

  it('keeps a table whole, with an edited cell', () => {
    expect(base(16)).toMatchObject({ kind: 'edited', base: [16], other: [13] });
  });

  it('links a passage that moved and was edited', () => {
    expect(base(19).movedTo).toBe(20);
  });

  it("doesn't fold a deleted lookalike into the paragraph beside it", () => {
    expect(base(24).other).toEqual([19]);
    expect(base(23).kind).toBe('baseOnly');
  });

  it("doesn't fold in a paragraph that shares only a few of the words a pair lacks", () => {
    const shared = 'the river ran past the mill and on down the valley towards the sea';
    const a = [p(shared), p('While herons stood about she thought of nothing much at all except how the long summer would end and who would be left to see it through to the first frost.')];
    const b = [p(`${shared} while herons stood about in the shallows watching for anything silver that dared to move there`)];
    const found = alignDrafts(a, b).rows;
    expect(rowOf(found, 'base', 0).base).toEqual([0]);
    expect(rowOf(found, 'base', 1).kind).toBe('baseOnly');
  });

  it("can't match a full paraphrase, which is what corrections are for", () => {
    expect(base(15).kind).toBe('baseOnly');
    expect(rowOf(rows, 'other', 12).kind).toBe('otherOnly');
    const fixed = alignDrafts(ferry1, ferry2, { corrections: [{ type: 'match', base: [15], other: [12] }] }).rows;
    expect(rowOf(fixed, 'base', 15)).toMatchObject({ kind: 'edited', other: [12], matchedByWriter: true });
  });

  it('finds almost nothing in common between unrelated stories', () => {
    const paired = alignDrafts(night1, ferry1).rows.filter((row) => row.base.length && row.other.length);
    expect(paired.every((row) => night1[row.base[0]].type === 'horizontalRule')).toBe(true);
    expect(alignDrafts(night1, ferry1).rows.some((row) => row.movedTo !== undefined)).toBe(false);
  });
});

describe('formatting', () => {
  it('offers a choice when only the formatting differs', () => {
    const bold: JSONContent = { type: 'paragraph', content: [{ type: 'text', text: 'the same words here', marks: [{ type: 'bold' }] }] };
    expect(alignDrafts([p('the same words here')], [bold]).rows[0].kind).toBe('edited');
  });

  it("doesn't take a missing attribute for a change", () => {
    const spelledOut = { ...p('the same words here'), attrs: { textAlign: null } };
    expect(alignDrafts([p('the same words here')], [spelledOut]).rows[0].kind).toBe('same');
  });
});

describe('scenes', () => {
  it("recognises the writer's marker, and any line of the form ~name~", () => {
    expect(matchesSceneMarker('~❄~', '~❄~')).toBe(true);
    expect(matchesSceneMarker(' ~Mara~ ', '~❄~')).toBe(true);
    expect(matchesSceneMarker('~two~ words~', '~❄~')).toBe(false);
    expect(matchesSceneMarker('* * *', '* * *')).toBe(true);
    expect(matchesSceneMarker('* * * *', '* * *')).toBe(false);
    expect(matchesSceneMarker('~❄~')).toBe(false);
    expect(matchesSceneMarker('anything', '  ')).toBe(false);
  });

  it('treats headings, rules, centred lines and the marker as breaks', () => {
    expect(isSceneBreak({ type: 'heading', content: [] })).toBe(true);
    expect(isSceneBreak({ type: 'horizontalRule' })).toBe(true);
    expect(isSceneBreak(p('#', { textAlign: 'center' }))).toBe(true);
    expect(isSceneBreak(p('~❄~'), '~❄~')).toBe(true);
    expect(isSceneBreak(p('~❄~'))).toBe(false);
    expect(isSceneBreak(p('Just text'), '~❄~')).toBe(false);
  });

  it('splits on the custom marker, covering every row once', () => {
    const { rows } = alignDrafts(night1, night2, { sceneMarker: MARKER });
    const scenes = scenesOf(night1, night2, rows, MARKER);
    expect(scenes).toHaveLength(4);
    expect(scenes.flat()).toEqual(rows);
    expect(scenes[3][0].kind).toBe('break');
  });

  it('is one scene when a draft has no breaks, so the paragraph view still works', () => {
    const { rows } = alignDrafts([p('one thing'), p('another thing')], [p('one thing')]);
    expect(scenesOf([p('one thing'), p('another thing')], [p('one thing')], rows)).toHaveLength(1);
  });

  it('copes with nothing at all', () => {
    expect(alignDrafts([], []).rows).toEqual([]);
    expect(scenesOf([], [], [])).toEqual([]);
    expect(buildDraft([], [], [], {})).toEqual([{ type: 'paragraph' }]);
  });
});

describe('corrections', () => {
  const rowsWith = (corrections: Correction[]) => alignDrafts(night1, night2, { sceneMarker: MARKER, corrections }).rows;
  const log1 = at(night1, 'The Yule log');
  const flame = at(night1, 'The flame caught');
  const log2 = at(night2, 'The Yule log');

  it('separates a wrong match, without it coming back', () => {
    const rows = rowsWith([{ type: 'separate', base: [log1, flame], other: [log2] }]);
    expect(rowOf(rows, 'base', log1)).toMatchObject({ kind: 'baseOnly', other: [] });
    expect(rowOf(rows, 'base', flame)).toMatchObject({ kind: 'baseOnly', other: [] });
    expect(rowOf(rows, 'other', log2)).toMatchObject({ kind: 'otherOnly', base: [] });
    expect(rowOf(rows, 'base', log1).movedTo).toBeUndefined();
  });

  it('can rebuild part of a match it separated', () => {
    const rows = rowsWith([
      { type: 'separate', base: [flame], other: [log2] },
      { type: 'match', base: [log1], other: [log2] },
    ]);
    expect(rowOf(rows, 'base', log1)).toMatchObject({ kind: 'edited', other: [log2], matchedByWriter: true });
    expect(rowOf(rows, 'base', flame).kind).toBe('baseOnly');
    expect(rows.flatMap((row) => row.base)).toEqual(night1.map((_, i) => i));
  });

  it('dismisses a moved link', () => {
    const left = at(night1, 'Marigold thought about');
    const arrived = at(night2, 'She thought, too');
    const rows = rowsWith([{ type: 'separate', base: [left], other: [arrived] }]);
    expect(rowOf(rows, 'base', left).movedTo).toBeUndefined();
    expect(rowOf(rows, 'other', arrived).movedFrom).toBeUndefined();
  });

  it('matches blocks from far apart, at the place of the base block', () => {
    const left = at(night1, 'Marigold thought about');
    const arrived = at(night2, 'She thought, too');
    const rows = rowsWith([{ type: 'match', base: [left], other: [arrived] }]);
    expect(rowOf(rows, 'base', left)).toMatchObject({ other: [arrived], matchedByWriter: true });
    expect(rows.flatMap((row) => row.base)).toEqual(night1.map((_, i) => i));
  });

  it('takes a block out of the match it was in', () => {
    const rows = rowsWith([{ type: 'match', base: [flame], other: [at(night2, 'By sunset')] }]);
    expect(rowOf(rows, 'base', log1)).toMatchObject({ base: [log1], other: [log2] });
    expect(rowOf(rows, 'other', at(night2, 'By sunset')).base).toEqual([flame]);
    expect(rowOf(rows, 'base', at(night1, 'By sunset')).kind).toBe('baseOnly');
  });

  it("ignores corrections that name blocks that don't exist, or only one side", () => {
    const plain = alignDrafts(night1, night2, { sceneMarker: MARKER }).rows;
    expect(rowsWith([
      { type: 'match', base: [999], other: [1] },
      { type: 'match', base: [1], other: [] },
      { type: 'separate', base: [-1], other: [1.5] },
    ])).toEqual(plain);
  });

  it('gives a row the same key whenever it holds the same blocks', () => {
    const before = alignDrafts(night1, night2, { sceneMarker: MARKER }).rows;
    const after = rowsWith([{ type: 'separate', base: [log1, flame], other: [log2] }]);
    const untouched = before.filter((row) => !row.base.includes(log1));
    for (const row of untouched) expect(after.map((r) => r.key)).toContain(row.key);
  });
});

describe('building the result', () => {
  const { rows } = alignDrafts(night1, night2, { sceneMarker: MARKER });

  it('gives back the base, untouched, when nothing is chosen', () => {
    sameDraft(buildDraft(night1, night2, rows, {}), night1);
    sameDraft(buildDraft(night1, night2, rows, chooseAll(rows, 'base')), night1);
  });

  it('gives back the other draft when it is chosen throughout', () => {
    sameDraft(buildDraft(night1, night2, rows, chooseAll(rows, 'other')), night2);
  });

  it('applies each choice to only its own passage', () => {
    const row = rowOf(rows, 'base', at(night1, 'The Yule log'));
    const result = buildDraft(night1, night2, rows, { [row.key]: 'other' });
    expect(result.map(nodeText)).toContain(nodeText(night2[row.other[0]]));
    expect(result.map(nodeText)).not.toContain(nodeText(night1[at(night1, 'The flame caught')]));
    expect(result).toHaveLength(night1.length - 1);
  });

  it('keeps the base first when both are kept', () => {
    const row = rowOf(rows, 'base', at(night1, 'The dog stayed'));
    const result = buildDraft(night1, night2, rows, { [row.key]: 'both' });
    expect(result.slice(-2).map(nodeText)).toEqual([nodeText(night1[row.base[0]]), nodeText(night2[row.other[0]])]);
  });

  it('leaves out a passage when neither is kept', () => {
    const row = rowOf(rows, 'base', at(night1, 'The dog stayed'));
    expect(buildDraft(night1, night2, rows, { [row.key]: 'neither' })).toHaveLength(night1.length - 1);
  });

  it('adds a passage only in the other draft when it is chosen, and only then', () => {
    const row = rowOf(rows, 'other', at(night2, '"And if I cannot?"'));
    expect(buildDraft(night1, night2, rows, {}).map(nodeText)).not.toContain(nodeText(night2[row.other[0]]));
    expect(buildDraft(night1, night2, rows, { [row.key]: 'other' }).map(nodeText)).toContain(nodeText(night2[row.other[0]]));
    expect(buildDraft(night1, night2, rows, { [row.key]: 'both' }).map(nodeText)).toContain(nodeText(night2[row.other[0]]));
  });

  it('keeps one copy of a same passage, however it is chosen', () => {
    const [a, b] = [[p('alike')], [p('alike')]];
    const same = alignDrafts(a, b).rows;
    for (const choice of ['base', 'other', 'both'] as const) expect(buildDraft(a, b, same, chooseAll(same, choice))).toHaveLength(1);
    expect(buildDraft(a, b, same, chooseAll(same, 'neither'))).toEqual([{ type: 'paragraph' }]);
  });

  it('brings formatting, tables and chats across intact', () => {
    const rich: JSONContent = { type: 'paragraph', attrs: { textAlign: 'right' }, content: [
      { type: 'text', text: 'Bold words', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' and a link', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] },
    ] };
    const table: JSONContent = { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 2 }, content: [p('cell text here')] }] }] };
    const chat: JSONContent = { type: 'chat', attrs: { title: 'Group', owner: 'Mara' }, content: [
      { type: 'chatMessage', attrs: { sender: 'Mara', time: '10:04' }, content: [{ type: 'text', text: 'on my way home now' }] },
    ] };
    const other = [rich, table, chat];
    const { rows: added } = alignDrafts([], other);
    const result = buildDraft([], other, added, chooseAll(added, 'other'));
    expect(result).toEqual(other);
    expect(result[0]).not.toBe(rich);
  });

  it('never changes the drafts it is given', () => {
    const [a, b] = [structuredClone(night1), structuredClone(night2)];
    const result = alignDrafts(a, b, { sceneMarker: MARKER });
    const built = buildDraft(a, b, result.rows, chooseAll(result.rows, 'both'));
    built[0].content = [];
    findDuplicates(a, b, result.rows, {});
    expect(a).toEqual(night1);
    expect(b).toEqual(night2);
  });

  it('counts what is still undecided, leaving out passages with no difference', () => {
    const left = undecided(rows, {});
    expect(left).toHaveLength(rows.filter((row) => row.kind !== 'same').length);
    expect(undecided(rows, { [left[0].key]: 'other' })).toHaveLength(left.length - 1);
    expect(left.some((row) => row.kind === 'same')).toBe(false);
  });
});

describe('likely duplicates', () => {
  const { rows } = alignDrafts(night1, night2, { sceneMarker: MARKER });
  const left = rowOf(rows, 'base', at(night1, 'Marigold thought about'));
  const arrived = rowOf(rows, 'other', at(night2, 'She thought, too'));

  it('warns when a moved passage is kept in both places', () => {
    const found = findDuplicates(night1, night2, rows, { [arrived.key]: 'other' });
    expect(found).toEqual([{ rows: [left.key, arrived.key], reason: 'moved', text: expect.stringContaining('Marigold thought about her grandmother') }]);
  });

  it("doesn't warn when it is kept in only one", () => {
    expect(findDuplicates(night1, night2, rows, {})).toEqual([]);
    expect(findDuplicates(night1, night2, rows, { [arrived.key]: 'other', [left.key]: 'other' })).toEqual([]);
    expect(findDuplicates(night1, night2, rows, { [arrived.key]: 'neither' })).toEqual([]);
  });

  it('warns about a sentence that moved into another paragraph', () => {
    const edited = rowOf(rows, 'base', at(night1, 'Because tonight the Frost walks'));
    const found = findDuplicates(night1, night2, rows, { [edited.key]: 'other' });
    const cut = rowOf(rows, 'base', at(night1, '"Real enough,"'));
    expect(found).toEqual([{ rows: [edited.key, cut.key], reason: 'sentence', text: expect.stringContaining('Help me with the cakes') }]);
  });

  it("doesn't warn about a line the drafts already repeat", () => {
    const refrain = 'The old bell rang again.';
    const a = [p(refrain), p('Something quite different happened next.'), p(refrain)];
    const b = [p(refrain), p('Something quite different happened next.'), p(refrain)];
    const same = alignDrafts(a, b).rows;
    expect(findDuplicates(a, b, same, chooseAll(same, 'both'))).toEqual([]);
  });

  it("doesn't warn about Both on one passage, which asks for the repeat", () => {
    // Its long sentence is the same on both sides, so Both really does repeat it.
    const row = rowOf(rows, 'base', at(night1, 'It was not a loud knock'));
    const result = buildDraft(night1, night2, rows, { [row.key]: 'both' }).map(nodeText);
    expect(result.filter((text) => text.includes('something very cold touching wood'))).toHaveLength(2);
    expect(findDuplicates(night1, night2, rows, { [row.key]: 'both' })).toEqual([]);
  });

  it('ignores short sentences', () => {
    const a = [p('She ran. Then some other words came along here.')];
    const b = [p('A completely new thing. She ran.')];
    const apart = alignDrafts(a, b).rows;
    expect(findDuplicates(a, b, apart, chooseAll(apart, 'both'))).toEqual([]);
  });
});

describe('passages far apart', () => {
  const filler = (at: number) => p(`filler paragraph number ${at} with words of its very own, entry${at}`);

  it('still links a move across a long stretch where everything changed', () => {
    const passage = 'Marigold had never known whether that was wisdom or just a way to get a child to help';
    // Two passages stay in order, so the moved one can't be what lines the drafts up.
    const stays = [p('This one stays exactly where it was all along'), p('And so does this other one right after it')];
    const a = [p(passage), ...stays, ...Array.from({ length: 400 }, (_, i) => filler(i))];
    const b = [...stays, ...Array.from({ length: 400 }, (_, i) => filler(i + 1000)), p(`${passage} with the baking`)];
    const { rows } = alignDrafts(a, b);
    expect(rowOf(rows, 'base', 0).movedTo).toBe(402);
  });

  it("doesn't call something a rewrite when it is far from its place in a long gap", () => {
    const passage = 'the crane stood in the shallows and the water ran clear over the stones';
    const a = [p(passage), ...Array.from({ length: 300 }, (_, i) => p(`old${i} entirely separate wording`))];
    const b = [...Array.from({ length: 300 }, (_, i) => p(`new${i} different material`)), p(`${passage} until the rain`)];
    const { rows } = alignDrafts(a, b);
    expect(rowOf(rows, 'base', 0).kind).toBe('baseOnly');
    expect(rowOf(rows, 'base', 0).movedTo).toBe(300);
  });
});

describe('any pair of drafts', () => {
  // A small generator with a fixed seed, so a failure can be repeated.
  let seed = 11;
  const random = (n: number) => (seed = (seed * 1664525 + 1013904223) >>> 0) % n;
  const sentence = () => Array.from({ length: 3 + random(25) }, () => ['the', 'ferry', 'tide', 'bell', 'letter', 'island', 'she', 'said', 'and', `word${random(40)}`][random(10)]).join(' ');
  const block = (): JSONContent => {
    const kind = random(12);
    if (kind === 0) return { type: 'horizontalRule' };
    if (kind === 1) return { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: sentence() }] };
    if (kind === 2) return { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p(sentence())] }] }] };
    return p(sentence());
  };
  const revise = (draft: JSONContent[]) => {
    const out: JSONContent[] = [];
    for (const node of draft) {
      const change = random(10);
      if (change === 0) continue;
      if (change === 1) out.push(block());
      if (change === 2 && node.type === 'paragraph') out.push(p(`${nodeText(node)} ${sentence()}`));
      else out.push(node);
    }
    if (out.length > 2 && random(2)) {
      const [moved] = out.splice(random(out.length), 1);
      out.splice(random(out.length), 0, moved);
    }
    return out;
  };

  it('uses every block once, and all-base and all-other give back each draft exactly', () => {
    for (let round = 0; round < 200; round++) {
      const a = Array.from({ length: random(30) }, block);
      const b = revise(a);
      const result = alignDrafts(a, b, { sceneMarker: '~x~' });
      expectEveryBlockOnce(result, a, b);
      if (a.length) sameDraft(buildDraft(a, b, result.rows, chooseAll(result.rows, 'base')), a);
      if (b.length) sameDraft(buildDraft(a, b, result.rows, chooseAll(result.rows, 'other')), b);
    }
  });

  it('still uses every block once after any corrections', () => {
    for (let round = 0; round < 200; round++) {
      const a = Array.from({ length: 1 + random(30) }, block);
      const b = revise(a);
      const corrections: Correction[] = Array.from({ length: 1 + random(4) }, () => ({
        type: random(2) ? 'match' as const : 'separate' as const,
        base: Array.from({ length: 1 + random(2) }, () => random(a.length + 1)),
        other: Array.from({ length: 1 + random(2) }, () => random(b.length + 1)),
      }));
      expectEveryBlockOnce(alignDrafts(a, b, { corrections }), a, b);
    }
  });
});
