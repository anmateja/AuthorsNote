import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { Route, Routes } from 'react-router-dom';
import { StrictMode, Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Write } from './Write';
import { actions, getState } from '../lib/store';
import { paragraph, renderAt, resetStore, today } from '../../test/helpers';

beforeEach(resetStore);

async function openDoc(text = '') {
  const id = await actions.createDoc('Chapter', text ? paragraph(text) : undefined, 0);
  renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${id}`);
  await waitFor(() => expect(document.querySelector('.ProseMirror')).toBeInTheDocument());
  const editor = (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
  return { id, editor };
}

const status = () => document.querySelector('.status-bar')!.textContent;
const act2 = (fn: () => void) => act(async () => { fn(); });

describe('Write page', () => {
  it("says so when the document doesn't exist", () => {
    renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, '/write/nope');
    expect(screen.getByText('Document not found')).toBeInTheDocument();
  });

  it('counts words live, and saves them after a pause', async () => {
    const { id, editor } = await openDoc();
    await act2(() => editor.commands.insertContent('one two three'));
    expect(status()).toContain('3 words in document');
    expect(status()).toContain('3 written today');
    expect(screen.getByText('Saving…')).toBeInTheDocument();
    await waitFor(() => expect(getState().docs[id].wordCount).toBe(3));
    expect(getState().daily[today()]).toBe(3);
    expect(screen.getByText('Saved to this browser')).toBeInTheDocument();
  });

  it('sets up without updating a page that has not mounted yet', async () => {
    const id = await actions.createDoc('Chapter', paragraph('words already here'), 0);
    const warnings: unknown[] = [];
    const errors = vi.spyOn(console, 'error').mockImplementation((message) => {
      if (String(message).includes("hasn't mounted")) warnings.push(message);
    });
    // The neighbour holds back the mount for a moment after the editor is made, as a
    // slow navigation does in the app. Strict mode renders twice, like the dev server.
    let ready = false;
    const wait = new Promise<void>((r) => setTimeout(() => { ready = true; r(); }, 50));
    function Slow() {
      if (!ready) throw wait;
      return null;
    }
    try {
      renderAt(
        <StrictMode>
          <Suspense fallback={null}>
            <Slow />
            <Routes><Route path="/write/:id" element={<Write />} /></Routes>
          </Suspense>
        </StrictMode>,
        `/write/${id}`,
      );
      await waitFor(() => expect(document.querySelector('.ProseMirror')).toBeInTheDocument());
    } finally {
      errors.mockRestore();
    }
    expect(warnings).toEqual([]);
    expect(status()).toContain('3 words in document');
    expect(status()).toContain('0 written today');
  });

  it('does not count opening a document as writing', async () => {
    await openDoc('words already here');
    expect(status()).toContain('3 words in document');
    expect(status()).toContain('0 written today');
  });

  it('shows the selected word count, then the total again', async () => {
    const { editor } = await openDoc('one two three four');
    await act2(() => editor.commands.setTextSelection({ from: 1, to: 8 }));
    expect(status()).toContain('2 of 4 words selected');
    await act2(() => editor.commands.setTextSelection(1));
    expect(status()).toContain('4 words in document');
  });

  it('says "1 word", not "1 words"', async () => {
    await openDoc('one');
    expect(status()).toContain('1 word in document');
  });

  it('renames the document when the title loses focus', async () => {
    const { id } = await openDoc();
    const title = screen.getByLabelText('Document title');
    await act2(() => {
      (title as HTMLInputElement).value = 'New title';
      (title as HTMLInputElement).focus();
      (title as HTMLInputElement).blur();
    });
    expect(getState().docs[id].title).toBe('New title');
  });

  const chooseFormat = async (label: string) => {
    await act2(() => screen.getByRole('button', { name: /^Document format/ }).click());
    await act2(() => screen.getByRole('menuitemradio', { name: new RegExp(`^${label}`) }).click());
  };

  it('Fanfic format reformats and says what it did', async () => {
    const { id, editor } = await openDoc();
    await act2(() => { editor.commands.setContent('<p>&nbsp;&nbsp;One</p><p>Two three</p>', { emitUpdate: true }); });
    await chooseFormat('Fanfic format');
    expect(editor.getHTML()).toBe('<p>One</p><p></p><p>Two three</p>');
    expect(screen.getByRole('status')).toHaveTextContent('Changed to fanfic format: removed 1 typed indent, added 1 blank line.');
    expect(status()).toContain('3 words in document');
    await waitFor(() => expect(JSON.stringify(getState().docs[id].content)).not.toContain('\u00a0'));
    await chooseFormat('Fanfic format');
    expect(screen.getByRole('status')).toHaveTextContent('already in fanfic format');
  });

  it('Manuscript format lays out the page, saves the format, and keeps it on reopening', async () => {
    const { id, editor } = await openDoc();
    await act2(() => { editor.commands.setContent('<p>One</p><p></p><p>Two three</p>', { emitUpdate: true }); });
    expect(screen.getByRole('button', { name: /^Document format/ })).toHaveTextContent('Format');
    expect(status()).toContain('3 written today'); // typing the text in
    await chooseFormat('Manuscript format');
    expect(editor.getHTML()).toBe('<p>One</p><p>Two three</p>');
    expect(editor.view.dom).toHaveAttribute('data-format', 'manuscript');
    expect(screen.getByRole('button', { name: /^Document format/ })).toHaveTextContent('Manuscript format');
    expect(screen.getByRole('status')).toHaveTextContent('Changed to manuscript format: removed 1 blank line.');
    expect(status()).toContain('3 written today'); // the format added nothing
    await waitFor(() => expect(getState().docs[id].content.attrs?.format).toBe('manuscript'));

    cleanup();
    renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${id}`);
    await waitFor(() => expect(document.querySelector('.ProseMirror')).toHaveAttribute('data-format', 'manuscript'));
    await act2(() => screen.getByRole('button', { name: /^Document format/ }).click());
    expect(screen.getByRole('menuitemradio', { name: /^Manuscript format/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemradio', { name: /^Book format/ })).toHaveAttribute('aria-checked', 'false');
  });

  it('Undo puts the old format back', async () => {
    const { editor } = await openDoc('Words');
    await chooseFormat('Book format');
    expect(editor.view.dom).toHaveAttribute('data-format', 'book');
    await act2(() => screen.getByRole('button', { name: /^Undo/ }).click());
    expect(editor.view.dom).not.toHaveAttribute('data-format');
    expect(screen.getByRole('button', { name: /^Document format/ })).toHaveTextContent('Format');
  });

  it('opens find with Ctrl+F or the toolbar, and closes with Esc', async () => {
    const { editor } = await openDoc('Maya ran');
    await waitFor(() => expect(editor.isFocused).toBe(true)); // it takes focus a moment after opening
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    expect(screen.getByLabelText('Find')).toHaveFocus();
    await act2(() => { fireEvent.keyDown(screen.getByLabelText('Find'), { key: 'Escape' }); });
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
    expect(editor.view.dom.querySelector('.find-match')).toBeNull();
    await act2(() => screen.getByRole('button', { name: /^Find and replace/ }).click());
    expect(screen.getByRole('search')).toBeInTheDocument();
  });

  it('starts from the selected word', async () => {
    const { editor } = await openDoc('Maya ran');
    await act2(() => editor.commands.setTextSelection({ from: 1, to: 5 }));
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    expect(screen.getByLabelText('Find')).toHaveValue('Maya');
    expect(screen.getByText('1 of 1')).toBeInTheDocument();
  });

  it('counts matches, and Enter moves through them', async () => {
    const { editor } = await openDoc('Maya and Maya');
    await act2(() => editor.commands.setTextSelection(1));
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    const find = screen.getByLabelText('Find');
    await act2(() => { fireEvent.change(find, { target: { value: 'Maya' } }); });
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    await act2(() => { fireEvent.keyDown(find, { key: 'Enter' }); });
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
    await act2(() => { fireEvent.keyDown(find, { key: 'Enter', shiftKey: true }); });
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    await act2(() => { fireEvent.change(find, { target: { value: 'Zoe' } }); });
    expect(screen.getByText('No matches')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Replace all' })).toBeDisabled();
  });

  it('the options change what matches', async () => {
    await openDoc('Al also AL');
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    await act2(() => { fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'al' } }); });
    expect(screen.getByText(/of 2$/)).toBeInTheDocument();
    await act2(() => screen.getByLabelText('Whole words').click());
    expect(screen.getByText(/of 3$/)).toBeInTheDocument();
    await act2(() => screen.getByLabelText('Match case').click());
    expect(screen.getByText(/of 1$/)).toBeInTheDocument();
  });

  it('Replace all renames, saves, and leaves today\'s count alone', async () => {
    const { id, editor } = await openDoc('Maya ran and Maya sat');
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    await act2(() => { fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'Maya' } }); });
    await act2(() => { fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'Mary Jane' } }); });
    await act2(() => screen.getByRole('button', { name: 'Replace all' }).click());
    expect(editor.getText()).toBe('Mary Jane ran and Mary Jane sat');
    expect(screen.getByRole('status')).toHaveTextContent('Replaced 2 matches.');
    expect(screen.getByLabelText('Find')).toHaveFocus();
    expect(screen.getByText('No matches')).toBeInTheDocument();
    expect(status()).toContain('7 words in document');
    expect(status()).toContain('0 written today');
    await waitFor(() => expect(getState().docs[id].wordCount).toBe(7));
    expect(JSON.stringify(getState().docs[id].content)).toContain('Mary Jane');
    expect(getState().daily[today()] ?? 0).toBe(0);
  });

  it('Enter in the Replace box replaces one match', async () => {
    const { editor } = await openDoc('Maya and Maya');
    await act2(() => editor.commands.setTextSelection(1));
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    await act2(() => { fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'Maya' } }); });
    const replace = screen.getByLabelText('Replace with');
    await act2(() => { fireEvent.change(replace, { target: { value: 'Zoe' } }); });
    await act2(() => { fireEvent.keyDown(replace, { key: 'Enter' }); });
    expect(editor.getText()).toBe('Zoe and Maya');
    expect(screen.getByText('1 of 1')).toBeInTheDocument();
  });

  it('links back to its project', async () => {
    const p = await actions.createProject('Novel', '');
    const id = await actions.createDoc('Chapter', undefined, undefined, p);
    renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${id}`);
    expect(await screen.findByRole('link', { name: /Novel/ })).toHaveAttribute('href', `/projects/${p}`);
  });
});
