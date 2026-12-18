import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Write } from './Write';
import { actions, getState, saveEverything } from '../lib/store';
import { IDLE_MS, RECOVERY_REASONS } from '../lib/versions';
import { paragraph, renderAt, resetStore } from '../../test/helpers';

beforeEach(resetStore);
afterEach(() => { vi.useRealTimers(); });

const page = <Routes><Route path="/write/:id" element={<Write />} /></Routes>;
const editor = () => (document.querySelector('.doc-body > .paper-scroll .ProseMirror') as unknown as { editor: Editor }).editor;
const act2 = (fn: () => unknown) => act(async () => { await fn(); });
const panel = () => within(screen.getByRole('complementary', { name: 'Versions' }));

const manyWords = (n: number, word = 'word') => Array.from({ length: n }, () => word).join(' ');

async function show(id: string) {
  renderAt(page, `/write/${id}`);
  await waitFor(() => expect(document.querySelector('.ProseMirror')).toBeTruthy());
  await act2(() => saveEverything());
}

async function openDoc(text = 'one two three') {
  const id = await actions.createDoc('Chapter', paragraph(text), text.split(' ').length);
  await show(id);
  return id;
}

const leave = async () => {
  await act2(() => cleanup());
  await saveEverything();
};

/** The document's recovery points, oldest first. */
const points = async (id: string) => (await actions.listVersions(id)).filter((v) => v.kind === 'recovery').reverse();
const names = async (id: string) => (await points(id)).map((v) => v.name);
const pointText = async (id: string, versionId: string) => JSON.stringify((await actions.readVersion(id, versionId)).content);

const type = async (text: string) => {
  await act2(() => editor().commands.insertContentAt(editor().state.doc.content.size - 1, text));
};
const settle = () => waitFor(() => expect(screen.queryByText('Saving…')).toBeNull());

/** Deletes the document's whole text, in one edit. */
const deleteEverything = () => act2(() => {
  const { state, view } = editor();
  view.dispatch(state.tr.delete(1, state.doc.content.size - 1));
});

describe('opening a document', () => {
  it('keeps it the first time, as a starting point', async () => {
    const id = await openDoc('existing words');
    expect(await names(id)).toEqual([RECOVERY_REASONS.opened]);
  });

  it("adds nothing when it hasn't changed since", async () => {
    const id = await openDoc();
    await leave();
    await show(id);
    expect(await names(id)).toEqual([RECOVERY_REASONS.opened]);
  });

  it('catches what a crash left no time to keep', async () => {
    const id = await openDoc('before');
    await leave();
    // The text reached storage, as it does after every pause, but the app died before anything else.
    actions.saveContent(id, paragraph('written just before the crash'), 5, 0);
    await show(id);
    const all = await points(id);
    expect(all.map((v) => v.name)).toEqual([RECOVERY_REASONS.opened, RECOVERY_REASONS.opened]);
    expect(await pointText(id, all[1].id)).toContain('written just before the crash');
  });

  it("leaves a new, empty document with no history", async () => {
    const id = await actions.createDoc('Empty');
    await show(id);
    await leave();
    expect(await actions.listVersions(id)).toEqual([]);
    expect(getState().docs[id].historyId).toBeUndefined();
  });
});

describe('leaving a document', () => {
  it('keeps what changed', async () => {
    const id = await openDoc('start');
    await type(' and more');
    await leave();
    const all = await points(id);
    expect(all.at(-1)!.name).toBe(RECOVERY_REASONS.closed);
    expect(await pointText(id, all.at(-1)!.id)).toContain('start and more');
  });

  it('adds nothing when nothing changed', async () => {
    const id = await openDoc();
    await leave();
    expect(await names(id)).toEqual([RECOVERY_REASONS.opened]);
  });

  it('adds nothing when the writing was undone back to a version it already has', async () => {
    const id = await openDoc('start');
    await type(' extra');
    await settle();
    await act2(() => editor().commands.undo());
    await leave();
    expect(await names(id)).toEqual([RECOVERY_REASONS.opened]);
  });

  it('is what saving everything does as the window closes', async () => {
    const id = await openDoc('start');
    await type(' closing');
    await act2(() => saveEverything());
    expect((await names(id)).at(-1)).toBe(RECOVERY_REASONS.closed);
    expect(await pointText(id, (await points(id)).at(-1)!.id)).toContain('start closing');
  });

  it('keeps a day of steady writing to just the start and the end', async () => {
    const id = await openDoc('start');
    for (let i = 0; i < 10; i++) {
      await type(' more');
      await settle();
    }
    await leave();
    expect(await names(id)).toEqual([RECOVERY_REASONS.opened, RECOVERY_REASONS.closed]);
  });
});

describe('pausing', () => {
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it('keeps the text after 10 minutes without a change, and only once', async () => {
    const id = await openDoc('start');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await type(' paused here');
    advance(IDLE_MS - 1000);
    await type(' still going');
    advance(IDLE_MS - 1000); // the timer started again with that change
    vi.useRealTimers();
    await act2(() => new Promise((done) => setTimeout(done, 100)));
    expect(await names(id)).toEqual([RECOVERY_REASONS.opened]);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await type(' stopped');
    advance(IDLE_MS);
    advance(IDLE_MS);
    vi.useRealTimers();
    await waitFor(async () => expect(await names(id)).toContain(RECOVERY_REASONS.idle));
    await act2(() => new Promise((done) => setTimeout(done, 100)));
    expect(await names(id)).toEqual([RECOVERY_REASONS.opened, RECOVERY_REASONS.idle]);
    expect(await pointText(id, (await points(id)).at(-1)!.id)).toContain('still going stopped');
  });
});

describe('a large deletion', () => {
  it('keeps the text from before the edit', async () => {
    const id = await openDoc(manyWords(600));
    await type(' and the last line');
    await deleteEverything();
    await act2(() => saveEverything());
    const point = (await points(id)).find((v) => v.name === RECOVERY_REASONS.deletion)!;
    expect(point.wordCount).toBe(604);
    expect(await pointText(id, point.id)).toContain('and the last line');
  });

  it('adds nothing when the document already has that text', async () => {
    const id = await openDoc(manyWords(600));
    await deleteEverything();
    await act2(() => saveEverything());
    const all = await points(id);
    expect(all.map((v) => v.name)).not.toContain(RECOVERY_REASONS.deletion);
    expect(await pointText(id, all[0].id)).toContain(manyWords(600));
  });

  it("isn't triggered by trimming a short draft", async () => {
    const id = await openDoc(manyWords(50));
    await deleteEverything();
    await act2(() => saveEverything());
    expect(await names(id)).not.toContain(RECOVERY_REASONS.deletion);
  });

  it("isn't triggered by undo", async () => {
    const id = await openDoc('start');
    await type(` ${manyWords(600)}`);
    await act2(() => editor().commands.undo());
    await act2(() => saveEverything());
    expect(await names(id)).not.toContain(RECOVERY_REASONS.deletion);
  });

  it("isn't triggered by restoring a much shorter version", async () => {
    const id = await openDoc('short');
    await type(` ${manyWords(600)}`);
    await settle();
    const [opening] = await points(id);
    fireEvent.click(screen.getByRole('button', { name: /Versions/ }));
    await waitFor(() => expect(panel().queryByText('Loading…')).toBeNull());
    fireEvent.click(panel().getByRole('button', { name: `Restore ${opening.name}` }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Restored'));
    await act2(() => saveEverything());
    const all = await names(id);
    expect(all).not.toContain(RECOVERY_REASONS.deletion);
    expect(all.at(-1)).toBe(`Before restoring "${opening.name}"`);
  });
});

describe('Replace all', () => {
  it('keeps the text from before it, including what was just typed', async () => {
    const id = await openDoc('the cat sat');
    await type(' on the cat');
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
    const bar = within(await screen.findByLabelText('Find and replace'));
    fireEvent.change(bar.getByLabelText('Find'), { target: { value: 'cat' } });
    fireEvent.change(bar.getByLabelText('Replace with'), { target: { value: 'dog' } });
    fireEvent.click(bar.getByRole('button', { name: 'Replace all' }));
    await act2(() => saveEverything());
    expect(editor().state.doc.textContent).toBe('the dog sat on the dog');
    const point = (await points(id)).find((v) => v.name === RECOVERY_REASONS.replaceAll)!;
    expect(await pointText(id, point.id)).toContain('the cat sat on the cat');
  });
});

describe('recovery points in the panel', () => {
  const openPanel = async () => {
    fireEvent.click(screen.getByRole('button', { name: /Versions/ }));
    await waitFor(() => expect(panel().queryByText('Loading…')).toBeNull());
  };

  it('are folded away below the saved versions, with a count', async () => {
    await openDoc();
    await openPanel();
    const summary = panel().getByText('Recovery points (1)');
    expect(summary.closest('details')).not.toHaveAttribute('open');
  });

  it('can be kept, which moves one to the saved versions under a new name', async () => {
    const id = await openDoc('keep this text');
    await openPanel();
    fireEvent.click(panel().getByRole('button', { name: `Keep ${RECOVERY_REASONS.opened}` }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Keep this recovery point' }));
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Worth keeping' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Keep' }));
    await waitFor(() => expect(within(panel().getByRole('list', { name: 'Saved versions' })).getByText('Worth keeping')).toBeInTheDocument());
    expect(panel().queryByText(/Recovery points/)).toBeNull();
    const [kept] = await actions.listVersions(id);
    expect(kept.kind).toBe('saved');
    expect(await pointText(id, kept.id)).toContain('keep this text');
  });

  it('appear in an open list as they are saved', async () => {
    await openDoc('start');
    await openPanel();
    await type(' and a lot more than that');
    await settle();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await type(' stopping');
    act(() => { vi.advanceTimersByTime(IDLE_MS); });
    vi.useRealTimers();
    await waitFor(() => expect(panel().getByText('Recovery points (2)')).toBeInTheDocument());
  });

  it('warn about Safari clearing data only in Safari', async () => {
    await openDoc();
    await openPanel();
    expect(panel().queryByText(/Safari can clear/)).toBeNull();
    fireEvent.click(panel().getByRole('button', { name: 'Close versions' }));
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15');
    await openPanel();
    expect(panel().getByText(/Safari can clear/)).toBeInTheDocument();
  });
});

describe('a saved version', () => {
  it('compares with the last saved version, not the recovery points between them', async () => {
    const id = await openDoc('one two');
    await actions.saveVersion(id, { name: 'First' });
    actions.saveContent(id, paragraph('one two three'), 3, 0);
    await actions.saveVersion(id, { name: 'Between', kind: 'recovery' });
    actions.saveContent(id, paragraph('one two three four five'), 5, 0);
    const second = await actions.saveVersion(id, { name: 'Second' });
    expect(second!.wordDelta).toBe(3);
  });

  it('opens with its first words when it is the first, even after recovery points', async () => {
    const id = await openDoc('how it opens');
    const first = await actions.saveVersion(id, { name: 'First' });
    expect(first).toMatchObject({ wordDelta: null, excerpt: 'how it opens' });
  });
});

describe('a recovery point that cannot be saved', () => {
  it('is mentioned once, and the document keeps saving', async () => {
    const id = await actions.createDoc('Chapter', paragraph('start'), 1);
    vi.spyOn(actions, 'saveVersion').mockRejectedValue(new Error('Storage is full.'));
    expect(await actions.saveRecoveryPoint(id, 'A')).toBeNull();
    expect(getState().problems.map((p) => p.message).join('\n')).toContain('Storage is full.');
    expect(getState().problems.map((p) => p.message).join('\n')).toContain('still saving as normal');

    actions.saveContent(id, paragraph('still saved'), 2, 0);
    expect(JSON.stringify(getState().docs[id].content)).toContain('still saved');
  });
});
