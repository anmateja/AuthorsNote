import { act, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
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

  it('the Fanfic format button reformats and says what it did', async () => {
    const { id, editor } = await openDoc();
    await act2(() => { editor.commands.setContent('<p>&nbsp;&nbsp;One</p><p>Two three</p>', { emitUpdate: true }); });
    await act2(() => screen.getByRole('button', { name: /^Fanfiction format/ }).click());
    expect(editor.getHTML()).toBe('<p>One</p><p></p><p>Two three</p>');
    expect(screen.getByRole('status')).toHaveTextContent('Fanfiction format: removed 1 indent, added 1 blank line.');
    expect(status()).toContain('3 words in document');
    await waitFor(() => expect(JSON.stringify(getState().docs[id].content)).not.toContain('\u00a0'));
    await act2(() => screen.getByRole('button', { name: /^Fanfiction format/ }).click());
    expect(screen.getByRole('status')).toHaveTextContent('already in fanfiction format');
  });

  it('links back to its project', async () => {
    const p = await actions.createProject('Novel', '');
    const id = await actions.createDoc('Chapter', undefined, undefined, p);
    renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${id}`);
    expect(await screen.findByRole('link', { name: /Novel/ })).toHaveAttribute('href', `/projects/${p}`);
  });
});
