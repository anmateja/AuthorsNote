import { act, screen, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Write } from './Write';
import { actions, getState } from '../lib/store';
import { paragraph, renderAt, resetStore } from '../../test/helpers';
import { failStorageWrites, fakeLocks, removeFakeLocks } from '../../test/faults';

beforeEach(resetStore);
afterEach(removeFakeLocks);

const show = (id: string) => renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${id}`);
const editorOnPage = () => document.querySelector('.ProseMirror') as unknown as { editor: Editor } | null;

describe("a document the editor can't read", () => {
  // As a newer copy of the app might write it: a kind of block this copy doesn't know.
  const fromTheFuture = { type: 'doc', content: [{ type: 'hologram', content: [{ type: 'text', text: 'precious words' }] }] };

  it('is shown as unreadable, not as an empty page to type over', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const id = await actions.createDoc('Chapter', fromTheFuture, 2);
    show(id);
    expect(await screen.findByText(/can't open "Chapter"/i)).toBeInTheDocument();
    expect(editorOnPage()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps its text and word count', async () => {
    const id = await actions.createDoc('Chapter', fromTheFuture, 2);
    show(id);
    await screen.findByText(/can't open "Chapter"/i);
    expect(getState().docs[id].content).toEqual(fromTheFuture);
    expect(getState().docs[id].wordCount).toBe(2);
    expect(localStorage.getItem(`authorsnote:doc:${id}`)).toContain('precious words');
  });

  it('still opens a document that is only slightly out of order', async () => {
    // The editor shows this as it is, so refusing it would lock the writer out for nothing.
    const id = await actions.createDoc('Chapter', { type: 'doc', content: [] }, 0);
    show(id);
    await waitFor(() => expect(editorOnPage()).not.toBeNull());
  });
});

describe('what the save status says (browser)', () => {
  async function openAndType() {
    const id = await actions.createDoc('Chapter', paragraph('start'), 0);
    show(id);
    await waitFor(() => expect(editorOnPage()).not.toBeNull());
    await act(async () => { editorOnPage()!.editor.commands.insertContent('more words'); });
    return id;
  }

  it('says saved once it is', async () => {
    await openAndType();
    expect(await screen.findByText('Saved to this browser')).toBeInTheDocument();
  });

  it("doesn't say saved when the save failed, and says so instead", async () => {
    failStorageWrites();
    await openAndType();
    expect(await screen.findByText('Not saved')).toBeInTheDocument();
    expect(screen.queryByText('Saved to this browser')).toBeNull();
  });

  it('goes back to saved after the next save works', async () => {
    const writes = failStorageWrites();
    await openAndType();
    await screen.findByText('Not saved');
    writes.mockRestore();
    await act(async () => { editorOnPage()!.editor.commands.insertContent(' again'); });
    expect(await screen.findByText('Saved to this browser')).toBeInTheDocument();
  });

  it('asks before leaving the page while the work is unsaved', async () => {
    failStorageWrites();
    await openAndType();
    await screen.findByText('Not saved');
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
  });

  it("doesn't ask when everything is saved", async () => {
    await openAndType();
    await screen.findByText('Saved to this browser');
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
  });
});

describe('a document open in another tab', () => {
  const lockName = (id: string) => `authorsnote-doc:${id}`;

  it('takes the lock and opens normally when no other tab has it', async () => {
    const locks = fakeLocks();
    const id = await actions.createDoc('Chapter', paragraph('words'), 1);
    show(id);
    await waitFor(() => expect(editorOnPage()).not.toBeNull());
    expect(locks.isHeld(lockName(id))).toBe(true);
  });

  it("doesn't open an editor here while the other tab has it", async () => {
    const id = await actions.createDoc('Chapter', paragraph('words'), 1);
    fakeLocks([lockName(id)]);
    show(id);
    expect(await screen.findByText(/"Chapter" is open in another tab/)).toBeInTheDocument();
    expect(editorOnPage()).toBeNull();
  });

  it('opens here, with the latest text, once the other tab closes', async () => {
    const id = await actions.createDoc('Chapter', paragraph('old words'), 2);
    const locks = fakeLocks([lockName(id)]);
    show(id);
    await screen.findByText(/"Chapter" is open in another tab/);
    // The other tab's last save, which this tab hasn't heard about yet.
    const stored = JSON.parse(localStorage.getItem(`authorsnote:doc:${id}`)!);
    localStorage.setItem(`authorsnote:doc:${id}`, JSON.stringify({ ...stored, content: paragraph('newest words') }));
    await act(async () => { locks.release(lockName(id)); });
    await waitFor(() => expect(editorOnPage()).not.toBeNull());
    expect(editorOnPage()!.editor.getText()).toBe('newest words');
  });

  it('lets go of the lock when the page closes', async () => {
    const locks = fakeLocks();
    const id = await actions.createDoc('Chapter', paragraph('words'), 1);
    const { unmount } = show(id);
    await waitFor(() => expect(locks.isHeld(lockName(id))).toBe(true));
    unmount();
    await waitFor(() => expect(locks.isHeld(lockName(id))).toBe(false));
  });

  it('opens normally in a browser without locks', async () => {
    const id = await actions.createDoc('Chapter', paragraph('words'), 1);
    show(id);
    await waitFor(() => expect(editorOnPage()).not.toBeNull());
  });
});
