import { Editor } from '@tiptap/core';
import { closeHistory, redoDepth, undoDepth } from '@tiptap/pm/history';
import { describe, expect, it } from 'vitest';
import { CreditTracker, KeepCreditDelete } from './credit';
import { baseExtensions } from './extensions';
import { countWords } from './wordcount';

/**
 * Random mixes of typing, deleting, undoing and redoing, as nobody could list them all by
 * hand. Each run is decided by its seed, so a failure names the seed and steps that reproduce it.
 */

const RUNS = 40;
const STEPS = 40;
const WORDS = ['anchor', 'river', "don't", 'well-known', 'Mara', 'seven', 'lantern', 'harbour'];

/** A small seeded generator (mulberry32): the same seed always gives the same run. */
function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { below: (n: number) => Math.floor(next() * n) };
}

type Step = 'type' | 'paragraph' | 'pause' | 'delete' | 'keepCreditDelete' | 'undo' | 'redo';
const STEP_KINDS: Step[] = ['type', 'type', 'type', 'paragraph', 'pause', 'pause', 'delete', 'keepCreditDelete', 'undo', 'redo'];

/** A real editor wired to a CreditTracker the way the Write page does it. */
function play(seed: number, startToday: number, check: (today: number, tracker: CreditTracker, editor: Editor) => void) {
  const random = randomFrom(seed);
  const editor = new Editor({ extensions: [...baseExtensions, KeepCreditDelete], content: '<p>The opening line of the story.</p>' });
  const tracker = new CreditTracker(editor.state);
  let today = startToday;
  editor.on('transaction', ({ transaction }) => {
    if (transaction.docChanged) today += tracker.apply(transaction, editor.state, today);
  });

  const select = () => {
    const size = editor.state.doc.content.size;
    const from = 1 + random.below(Math.max(1, size - 2));
    editor.commands.setTextSelection({ from, to: Math.min(size - 1, from + 1 + random.below(30)) });
  };
  const pause = () => { editor.view.dispatch(closeHistory(editor.state.tr)); };
  const steps: Step[] = [];
  const perform = (step: Step) => {
    if (step === 'type') editor.commands.insertContentAt(editor.state.doc.content.size - 1, ` ${WORDS[random.below(WORDS.length)]}`);
    else if (step === 'paragraph') editor.commands.insertContentAt(editor.state.doc.content.size, `<p>${WORDS[random.below(WORDS.length)]}</p>`);
    else if (step === 'pause') pause();
    else if (step === 'delete') {
      select();
      editor.commands.deleteSelection();
    } else if (step === 'keepCreditDelete') {
      select();
      editor.commands.deleteSelectionKeepCredit();
    } else if (step === 'undo') editor.commands.undo();
    else editor.commands.redo();
  };

  for (let i = 0; i < STEPS; i++) {
    const step = STEP_KINDS[random.below(STEP_KINDS.length)];
    steps.push(step);
    perform(step);
    check(today, tracker, editor);
  }
  return {
    today: () => today,
    editor,
    steps: () => `seed ${seed}: ${steps.join(', ')}`,
    undoAll: () => { while (undoDepth(editor.state) > 0) editor.commands.undo(); },
    redoAll: () => { while (redoDepth(editor.state) > 0) editor.commands.redo(); },
  };
}

const seeds = Array.from({ length: RUNS }, (_, i) => i + 1);

describe('word credit, over random edits', () => {
  it.each(seeds)('keeps its count equal to the words in the document (seed %i)', (seed) => {
    play(seed, 0, (_today, tracker, editor) => {
      const { doc } = editor.state;
      // The whole text, as the count from separate blocks has to match it.
      expect(tracker.words).toBe(countWords(doc.textBetween(0, doc.content.size, '\n', '\n')));
    }).editor.destroy();
  });

  it.each(seeds)("never takes today's total below zero (seed %i)", (seed) => {
    const run = play(seed, 0, (today) => { expect(today).toBeGreaterThanOrEqual(0); });
    run.undoAll();
    expect(run.today(), run.steps()).toBeGreaterThanOrEqual(0);
    run.redoAll();
    expect(run.today(), run.steps()).toBeGreaterThanOrEqual(0);
    run.editor.destroy();
  });

  // With plenty already written today, the zero floor never comes into it.
  it.each(seeds)('undoing everything returns to the starting total, and redoing it comes back (seed %i)', (seed) => {
    const start = 100_000;
    const run = play(seed, start, () => {});
    // A run can end part way through undoing, so the furthest point is after redoing what's left.
    run.redoAll();
    const reached = run.today();
    run.undoAll();
    expect(run.today(), run.steps()).toBe(start);
    run.redoAll();
    expect(run.today(), run.steps()).toBe(reached);
    run.editor.destroy();
  });
});
