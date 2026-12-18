import { act, waitFor } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Write } from './Write';
import { actions } from '../lib/store';
import { paragraph, renderAt, resetStore } from '../../test/helpers';

/** The split menu is drawn each time the editor page is, so counting its draws counts the page's. */
const pageDraws = vi.hoisted(() => ({ count: 0 }));
vi.mock('../components/SplitMenu', () => ({
  SplitMenu: () => {
    pageDraws.count++;
    return null;
  },
}));

const toolbarDraws = vi.hoisted(() => ({ count: 0 }));
vi.mock('../components/FormatMenu', () => ({
  FormatMenu: () => {
    toolbarDraws.count++;
    return null;
  },
}));

beforeEach(resetStore);

async function openDoc() {
  const id = await actions.createDoc('Chapter', paragraph('start'), 1);
  renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${id}`);
  await waitFor(() => expect(document.querySelector('.ProseMirror')).toBeInTheDocument());
  return (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
}

const status = () => document.querySelector('.status-bar')!.textContent;

describe('typing', () => {
  it("doesn't redraw the whole page for each keystroke", async () => {
    const editor = await openDoc();
    await act(async () => { editor.commands.insertContent(' one'); });
    pageDraws.count = 0;
    toolbarDraws.count = 0;
    for (let i = 0; i < 20; i++) {
      await act(async () => { editor.commands.insertContent(` word${i}`); });
    }
    expect(pageDraws.count).toBeLessThan(5);
    expect(toolbarDraws.count).toBeLessThan(5);
  });

  it('still keeps the status bar up to date on every keystroke', async () => {
    const editor = await openDoc();
    for (let i = 1; i <= 5; i++) {
      await act(async () => { editor.commands.insertContent(` word${i}`); });
      expect(status()).toContain(`${i + 1} words in document`);
      expect(status()).toContain(`${i} written today`);
    }
  });

  it('still shows how many words are selected', async () => {
    const editor = await openDoc();
    await act(async () => { editor.commands.insertContent(' two three'); });
    await act(async () => { editor.commands.setTextSelection({ from: 1, to: 6 }); });
    expect(status()).toContain('1 of 3 words selected');
  });
});
