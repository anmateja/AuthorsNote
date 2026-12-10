import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Write } from './Write';
import { actions, getState } from '../lib/store';
import { getSprint, sprintActions, sprintWords } from '../lib/sprint';
import { todayKey } from '../lib/dates';
import { RECOVERY_REASONS } from '../lib/versions';
import { paragraph, renderAt, resetStore } from '../../test/helpers';

beforeEach(resetStore);
afterEach(() => { sprintActions.dismiss(); });

const page = <Routes><Route path="/write/:id" element={<Write />} /></Routes>;
const editorEl = (el: Element) => (el as unknown as { editor: Editor }).editor;
const mainEditor = () => editorEl(document.querySelector('.doc-body > .paper-scroll .ProseMirror')!);
const previewEl = () => document.querySelector('.version-preview .ProseMirror');
const today = () => getState().daily[todayKey()] ?? 0;
const panel = () => within(screen.getByRole('complementary', { name: 'Versions' }));
const act2 = (fn: () => unknown) => act(async () => { await fn(); });

async function openDoc(text = 'one two three') {
  const id = await actions.createDoc('Chapter', paragraph(text), text.split(' ').length);
  renderAt(page, `/write/${id}`);
  await waitFor(() => expect(document.querySelector('.ProseMirror')).toBeTruthy());
  await act2(() => {});
  return id;
}

/** Waits for typing to be saved, the way pausing does. */
const settle = () => waitFor(() => expect(screen.queryByText('Saving…')).toBeNull());

async function type(text: string) {
  await act2(() => mainEditor().commands.insertContentAt(mainEditor().state.doc.content.size - 1, text));
  await settle();
}

const openPanel = async () => {
  fireEvent.click(screen.getByRole('button', { name: /Versions/ }));
  await waitFor(() => expect(panel().queryByText('Loading…')).toBeNull());
};

async function saveVersion(name: string, note = '') {
  const before = document.querySelectorAll('.version-entry').length;
  fireEvent.click(panel().getByRole('button', { name: 'Save version…' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Name'), { target: { value: name } });
  if (note) fireEvent.change(dialog.getByLabelText('Note (optional)'), { target: { value: note } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save version' }));
  await waitFor(() => expect(document.querySelectorAll('.version-entry')).toHaveLength(before + 1));
}

const restore = async (label: string) => {
  fireEvent.click(panel().getByRole('button', { name: `Restore ${label}` }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/Restored|Couldn't restore/));
};

describe('saving a version', () => {
  it('lists it with its name, note, words and what changed', async () => {
    await openDoc('one two three');
    await openPanel();
    await saveVersion('First draft', 'Before the rewrite');
    await type(' four five');
    await saveVersion('Second draft');

    const list = within(panel().getByRole('list', { name: 'Saved versions' }));
    const entries = list.getAllByRole('listitem');
    expect(entries.map((e) => e.querySelector('.version-name')!.textContent)).toEqual(['Second draft', 'First draft']);
    expect(entries[0]).toHaveTextContent('5 words');
    expect(entries[0]).toHaveTextContent('+2');
    expect(entries[0]).toHaveTextContent('one two three four five');
    expect(entries[1]).toHaveTextContent('Before the rewrite');
  });

  it('includes what was typed a moment ago, before the automatic save', async () => {
    const id = await openDoc('one');
    await openPanel();
    await act2(() => mainEditor().commands.insertContentAt(mainEditor().state.doc.content.size - 1, ' just typed'));
    await saveVersion('Now');
    const [version] = await actions.listVersions(id);
    const snapshot = await actions.readVersion(id, version.id);
    expect(JSON.stringify(snapshot.content)).toContain('just typed');
  });

  it("doesn't need a name, and then shows the date", async () => {
    await openDoc();
    await openPanel();
    await saveVersion('');
    const entry = within(panel().getByRole('list', { name: 'Saved versions' })).getByRole('listitem');
    expect(entry.querySelector('.version-name')!.textContent).toContain(String(new Date().getFullYear()));
  });

  it('allows a repeated name, and says it is one', async () => {
    await openDoc();
    await openPanel();
    await saveVersion('John');
    fireEvent.click(panel().getByRole('button', { name: 'Save version…' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'john' } });
    expect(dialog.getByText(/Another version has this name/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Save version' }));
    await waitFor(() => expect(within(panel().getByRole('list', { name: 'Saved versions' })).getAllByRole('listitem')).toHaveLength(2));
  });

  it("doesn't change the word counts", async () => {
    await openDoc();
    await type(' four');
    const before = today();
    await openPanel();
    await saveVersion('A');
    expect(today()).toBe(before);
  });

  it('reports a failure, and the document keeps saving', async () => {
    const id = await openDoc('one');
    await openPanel();
    vi.spyOn(actions, 'saveVersion').mockRejectedValue(new Error('Storage is full.'));
    await saveVersionExpectingFailure();
    await type(' two');
    expect(JSON.stringify(getState().docs[id].content)).toContain('one two');
  });

  async function saveVersionExpectingFailure() {
    fireEvent.click(panel().getByRole('button', { name: 'Save version…' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Save version' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Storage is full.'));
    expect(screen.getByRole('status')).toHaveTextContent('still being saved as normal');
  }

  it("leaves the browser's F5 and the editor's underline shortcut alone", async () => {
    await openDoc();
    const f5 = fireEvent.keyDown(window, { key: 'F5' });
    const underline = fireEvent.keyDown(window, { key: 'U', ctrlKey: true, shiftKey: true });
    await act2(() => {});
    expect(f5).toBe(true); // true means nothing cancelled it, so F5 still refreshes the page
    expect(underline).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('previewing a version', () => {
  it('shows it read-only, leaving the document and counts alone', async () => {
    const id = await openDoc('old text');
    await openPanel();
    await saveVersion('Old');
    await type(' and new text');
    const counted = today();
    const content = JSON.stringify(getState().docs[id].content);

    fireEvent.click(panel().getByRole('button', { name: 'Preview Old' }));
    await waitFor(() => expect(previewEl()).toHaveTextContent('old text'));
    expect(previewEl()).not.toHaveTextContent('new text');
    expect(previewEl()).toHaveAttribute('contenteditable', 'false');
    await act2(() => new Promise((r) => setTimeout(r, 500)));
    expect(JSON.stringify(getState().docs[id].content)).toBe(content);
    expect(today()).toBe(counted);

    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(previewEl()).toBeNull();
    expect(mainEditor().state.doc.textContent).toContain('new text');
  });

  it("reports a version it can't open", async () => {
    await openDoc();
    await openPanel();
    await saveVersion('Bad');
    vi.spyOn(actions, 'readVersion').mockResolvedValue({ schemaVersion: 1, title: 'T', content: { type: 'doc', content: [{ type: 'mystery' }] } });
    fireEvent.click(panel().getByRole('button', { name: 'Preview Bad' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent("Couldn't open that version"));
    expect(previewEl()).toBeNull();
  });
});

describe('restoring a version', () => {
  it('brings the text back, leaves today alone, and keeps the replaced text as a recovery point', async () => {
    const id = await openDoc('one two three');
    await openPanel();
    await saveVersion('Three words');
    await type(' four five six');
    const counted = today();

    await restore('Three words');
    expect(mainEditor().state.doc.textContent).toBe('one two three');
    await settle();
    expect(today()).toBe(counted);
    expect(getState().docs[id].wordCount).toBe(3);
    expect(screen.getByRole('status')).toHaveTextContent('Ctrl+Z');

    const recovery = await actions.listVersions(id).then((all) => all.filter((v) => v.name.startsWith('Before restoring')));
    expect(recovery).toHaveLength(1);
    expect(recovery[0].name).toBe('Before restoring "Three words"');
    expect(JSON.stringify((await actions.readVersion(id, recovery[0].id)).content)).toContain('four five six');
    expect(panel().getByText('Before restoring "Three words"')).toBeInTheDocument();
  });

  it("doesn't try to keep the restored text again when the document closes, as it's already a version", async () => {
    const id = await openDoc('one two three');
    await openPanel();
    await saveVersion('Three words');
    await type(' four five six');
    await restore('Three words');
    const keep = vi.spyOn(actions, 'saveRecoveryPoint');
    cleanup();
    expect(keep).not.toHaveBeenCalledWith(id, RECOVERY_REASONS.closed, undefined);
    keep.mockRestore();
  });

  it('can be undone and redone in one step, with no change to the counts', async () => {
    await openDoc('one two three');
    await openPanel();
    await saveVersion('Old');
    await type(' four five');
    const counted = today();

    await restore('Old');
    await act2(() => mainEditor().commands.undo());
    expect(mainEditor().state.doc.textContent).toBe('one two three four five');
    await settle();
    expect(today()).toBe(counted);

    await act2(() => mainEditor().commands.redo());
    expect(mainEditor().state.doc.textContent).toBe('one two three');
    await settle();
    expect(today()).toBe(counted);

    // Writing afterwards counts as usual.
    await type(' more');
    expect(today()).toBe(counted + 1);
  });

  it("doesn't touch a running sprint's count", async () => {
    await openDoc('one two three');
    await openPanel();
    await saveVersion('Old');
    await act2(() => sprintActions.start(15));
    await type(' four five');
    expect(sprintWords(getSprint())).toBe(2);
    await restore('Old');
    expect(sprintWords(getSprint())).toBe(2);
  });

  it('brings back the document format', async () => {
    const id = await openDoc('text');
    await act2(() => mainEditor().view.dispatch(mainEditor().state.tr.setDocAttribute('format', 'manuscript')));
    await settle();
    await openPanel();
    await saveVersion('Manuscript');
    await act2(() => mainEditor().view.dispatch(mainEditor().state.tr.setDocAttribute('format', 'fanfic')));
    await settle();
    await restore('Manuscript');
    await settle();
    expect(mainEditor().state.doc.attrs.format).toBe('manuscript');
    expect(getState().docs[id].content.attrs?.format).toBe('manuscript');
  });

  it('leaves the document alone if the version is unusable', async () => {
    const id = await openDoc('one two');
    await openPanel();
    await saveVersion('Bad');
    await type(' three');
    vi.spyOn(actions, 'readVersion').mockResolvedValue({ schemaVersion: 1, title: 'T', content: { type: 'doc', content: [{ type: 'mystery' }] } });
    await restore('Bad');
    expect(screen.getByRole('status')).toHaveTextContent("hasn't changed");
    expect(mainEditor().state.doc.textContent).toBe('one two three');
    expect(mainEditor().isEditable).toBe(true);
    expect((await actions.listVersions(id)).filter((v) => v.name.startsWith('Before restoring'))).toHaveLength(0);
  });

  it("doesn't restore if the current text can't be kept first", async () => {
    await openDoc('one two');
    await openPanel();
    await saveVersion('Old');
    await type(' three');
    vi.spyOn(actions, 'saveVersion').mockRejectedValue(new Error('Storage is full.'));
    await restore('Old');
    expect(mainEditor().state.doc.textContent).toBe('one two three');
    expect(mainEditor().isEditable).toBe(true);
  });
});

describe('managing versions', () => {
  it('renames a version and its note', async () => {
    await openDoc();
    await openPanel();
    await saveVersion('Old name');
    fireEvent.click(panel().getByRole('button', { name: 'Rename Old name' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Rename version' }));
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'New name' } });
    fireEvent.change(dialog.getByLabelText('Note (optional)'), { target: { value: 'A note' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(panel().getByText('New name')).toBeInTheDocument());
    expect(panel().getByText('A note')).toBeInTheDocument();
  });

  it('deletes a version only after asking', async () => {
    await openDoc();
    await openPanel();
    await saveVersion('Keep me');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(panel().getByRole('button', { name: 'Delete Keep me' }));
    await act2(() => {});
    expect(panel().getByText('Keep me')).toBeInTheDocument();

    confirm.mockReturnValue(true);
    fireEvent.click(panel().getByRole('button', { name: 'Delete Keep me' }));
    await waitFor(() => expect(panel().queryByText('Keep me')).toBeNull());
  });

  it('searches names and notes', async () => {
    await openDoc();
    await openPanel();
    await saveVersion('Alpha');
    await saveVersion('Beta', 'rewrite of the ferry scene');
    fireEvent.change(panel().getByRole('searchbox'), { target: { value: 'FERRY' } });
    expect(panel().queryByText('Alpha')).toBeNull();
    expect(panel().getByText('Beta')).toBeInTheDocument();
    fireEvent.change(panel().getByRole('searchbox'), { target: { value: 'nothing' } });
    expect(panel().getByText('No saved versions match.')).toBeInTheDocument();
  });

  it('removes the history with the document in the browser', async () => {
    const id = await openDoc();
    await openPanel();
    await saveVersion('Gone');
    const historyId = getState().docs[id].historyId!;
    await act2(() => actions.deleteDoc(id));
    const remaining = await new Promise<number>((resolve, reject) => {
      const open = indexedDB.open('authorsnote-versions');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const request = open.result.transaction('versionMeta').objectStore('versionMeta').index('byHistory').getAll(historyId);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          open.result.close();
          resolve(request.result.filter((v: { deletedAt?: number }) => v.deletedAt === undefined).length);
        };
      };
    });
    expect(remaining).toBe(0);
  });
});

describe('notices', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('stay for 5 seconds, then go', async () => {
    const id = await actions.createDoc('Chapter', paragraph('one'), 1);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    render(<MemoryRouter initialEntries={[{ pathname: `/write/${id}`, state: { notice: 'Imported it.' } }]}>{page}</MemoryRouter>);
    expect(screen.getByText('Imported it.')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(4900); });
    expect(screen.getByText('Imported it.')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.queryByText('Imported it.')).toBeNull();
  });
});

describe('comparing versions', () => {
  const compared = () => document.querySelector('.version-compare-text');
  const addedText = () => [...document.querySelectorAll('.version-compare-text .diff-added')].map((el) => el.textContent).join('|');
  const removedText = () => [...document.querySelectorAll('.version-compare-text .diff-removed')].map((el) => el.textContent).join('|');
  const summary = () => screen.getByText(/^From /);
  const compare = async (label: string) => {
    fireEvent.click(panel().getByRole('button', { name: `Compare ${label}` }));
    await waitFor(() => expect(summary()).toBeInTheDocument());
  };
  const setText = async (text: string) => {
    await act2(() => mainEditor().commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, { emitUpdate: true }));
    await settle();
  };

  it('shows what has changed since a version, in the current document', async () => {
    await openDoc('the old ferry left at dawn');
    await openPanel();
    await saveVersion('First draft');
    await setText('the new ferry left at dawn');
    await compare('First draft');

    expect(addedText()).toBe('new');
    expect(removedText()).toBe('old');
    expect(summary()).toHaveTextContent('From First draft to the current document. 1 change: 1 word added, 1 word removed');
    expect(screen.getByText('Change 1 of 1')).toBeInTheDocument();
    expect(compared()!.querySelector('.diff-current')).toBeTruthy();
  });

  it('moves through the changes, and stops at each end', async () => {
    await openDoc('one two three four five six seven eight nine');
    await openPanel();
    await saveVersion('First draft');
    await setText('uno two three four cinco six seven eight nueve');
    await compare('First draft');

    const next = screen.getByRole('button', { name: 'Next change' });
    const previous = screen.getByRole('button', { name: 'Previous change' });
    const current = () => [...compared()!.querySelectorAll('.diff-current')].map((el) => el.textContent);
    expect(screen.getByText('Change 1 of 3')).toBeInTheDocument();
    expect(current()).toEqual(['one', 'uno']);
    expect(previous).toBeDisabled();

    fireEvent.click(next);
    expect(screen.getByText('Change 2 of 3')).toBeInTheDocument();
    expect(current()).toEqual(['five', 'cinco']);
    fireEvent.click(next);
    expect(current()).toEqual(['nine', 'nueve']);
    expect(next).toBeDisabled();

    fireEvent.click(previous);
    expect(screen.getByText('Change 2 of 3')).toBeInTheDocument();
  });

  it('compares two versions from older to newer, whichever was opened', async () => {
    await openDoc('the old ferry left at dawn');
    await openPanel();
    await saveVersion('First draft');
    await setText('the new ferry left at dawn');
    await saveVersion('Second draft');
    await setText('the third ferry left at dawn');

    await compare('Second draft');
    const picker = screen.getByRole('combobox', { name: 'Compare with' });
    await waitFor(() => expect(within(picker).getByRole('option', { name: /First draft/ })).toBeInTheDocument());
    const option = within(picker).getByRole('option', { name: /First draft/ }) as HTMLOptionElement;
    fireEvent.change(picker, { target: { value: option.value } });

    await waitFor(() => expect(summary()).toHaveTextContent('From First draft to Second draft'));
    expect(removedText()).toBe('old');
    expect(addedText()).toBe('new');
  });

  it('keeps up when the writer changes the document beside it', async () => {
    await openDoc('the old ferry left at dawn');
    await openPanel();
    await saveVersion('First draft');
    await compare('First draft');
    expect(screen.getByText('No differences')).toBeInTheDocument();
    expect(summary()).toHaveTextContent('The words and formatting are the same.');

    await type(' today');
    await waitFor(() => expect(addedText()).toBe(' today'));
    expect(summary()).toHaveTextContent('1 change');
    expect(screen.getByText('Change 1 of 1')).toBeInTheDocument();
  });

  it('goes between the version as it is and what changed', async () => {
    await openDoc('the old ferry left at dawn');
    await openPanel();
    await saveVersion('First draft');
    fireEvent.click(panel().getByRole('button', { name: 'Preview First draft' }));
    await waitFor(() => expect(previewEl()).toBeTruthy());
    expect(compared()).toBeNull();

    const toggle = screen.getByRole('button', { name: 'Compare' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    await waitFor(() => expect(summary()).toBeInTheDocument());
    expect(previewEl()).toBeNull();
    expect(screen.getByRole('button', { name: 'Compare' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
    await waitFor(() => expect(previewEl()).toBeTruthy());
    expect(compared()).toBeNull();
  });

  it('changes no counts, and leaves the document alone', async () => {
    const id = await openDoc('the old ferry left at dawn');
    await openPanel();
    await saveVersion('First draft');
    await type(' and more');
    const before = { today: today(), content: JSON.stringify(getState().docs[id].content) };
    await compare('First draft');
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    await act2(() => {});
    expect(today()).toBe(before.today);
    expect(JSON.stringify(getState().docs[id].content)).toBe(before.content);
    expect(mainEditor().getText()).toContain('and more');
  });

  it('can restore from the comparison', async () => {
    await openDoc('the old ferry left at dawn');
    await openPanel();
    await saveVersion('First draft');
    await type(' and more');
    await compare('First draft');
    fireEvent.click(screen.getByRole('button', { name: 'Restore this version' }));
    await waitFor(() => expect(compared()).toBeNull());
    expect(mainEditor().getText()).toBe('the old ferry left at dawn');
  });
});
