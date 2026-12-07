import { closeHistory } from '@tiptap/pm/history';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Write } from './Write';
import { actions } from '../lib/store';
import { getSprint, sprintActions, sprintWords } from '../lib/sprint';
import { paragraph, renderAt, resetStore } from '../../test/helpers';

beforeEach(resetStore);
afterEach(() => { sprintActions.dismiss(); });

const page = <Routes><Route path="/write/:id" element={<Write />} /></Routes>;
const editors = () => [...document.querySelectorAll('.ProseMirror')].map((el) => (el as unknown as { editor: Editor }).editor);
const act2 = (fn: () => void) => act(async () => { fn(); });
const words = () => sprintWords(getSprint());
const statusBar = () => document.querySelector<HTMLElement>('.status-bar')!;

async function openDoc(text = 'Once upon a time') {
  const id = await actions.createDoc('Chapter', paragraph(text), 4);
  const view = renderAt(page, `/write/${id}`);
  await waitFor(() => expect(editors()).toHaveLength(1));
  return { id, editor: editors()[0], view };
}

const startSprint = (minutes = 15) => act2(() => sprintActions.start(minutes));

describe('words in a sprint', () => {
  it('start from zero, with the words already there not counted', async () => {
    await openDoc('Once upon a time');
    await startSprint();
    expect(words()).toBe(0);
    expect(statusBar()).toHaveTextContent('4 words in document');
  });

  it('count what is typed, as it is typed', async () => {
    const { editor } = await openDoc();
    await startSprint();
    await act2(() => editor.commands.insertContent(' there was a dragon'));
    expect(words()).toBe(4);
    expect(statusBar().querySelector('.sprint')).toHaveTextContent('4 words');
  });

  it('go along with "written today"', async () => {
    const { editor } = await openDoc();
    await startSprint();
    await act2(() => editor.commands.insertContent(' one two three'));
    expect(words()).toBe(3);
    expect(statusBar()).toHaveTextContent('3 written today');
  });

  it('are not counted before the sprint starts, or after it ends', async () => {
    const { editor } = await openDoc();
    await act2(() => editor.commands.insertContent(' before'));
    await startSprint();
    await act2(() => editor.commands.insertContent(' during'));
    act(() => sprintActions.end());
    await act2(() => editor.commands.insertContent(' after'));
    expect(words()).toBe(1);
  });

  it('are not counted while paused', async () => {
    const { editor } = await openDoc();
    await startSprint();
    await act2(() => editor.commands.insertContent(' one'));
    act(() => sprintActions.pause());
    await act2(() => editor.commands.insertContent(' two three'));
    act(() => sprintActions.resume());
    await act2(() => editor.commands.insertContent(' four'));
    expect(words()).toBe(2);
  });

  it('go down when words are deleted, and come back with undo', async () => {
    const { editor } = await openDoc();
    await startSprint();
    await act2(() => editor.commands.insertContent(' one two three four'));
    await act2(() => editor.view.dispatch(closeHistory(editor.state.tr))); // so the deletion is its own undo step
    expect(words()).toBe(4);
    await act2(() => editor.commands.setTextSelection({ from: editor.state.doc.content.size - 12, to: editor.state.doc.content.size - 1 }));
    await act2(() => editor.commands.deleteSelection());
    expect(words()).toBe(2);
    await act2(() => editor.commands.undo());
    expect(words()).toBe(4);
  });

  it('keep what a "keep credit" deletion keeps', async () => {
    const { editor } = await openDoc();
    await startSprint();
    await act2(() => editor.commands.insertContent(' one two three four'));
    await act2(() => editor.commands.setTextSelection({ from: editor.state.doc.content.size - 12, to: editor.state.doc.content.size - 1 }));
    await act2(() => editor.commands.deleteSelectionKeepCredit());
    expect(words()).toBe(4);
  });

  it('are the same as the credit saved for today', async () => {
    const { editor } = await openDoc();
    await startSprint();
    await act2(() => editor.commands.insertContent(' a b c d e'));
    expect(words()).toBe(5);
    await waitFor(() => expect(statusBar()).toHaveTextContent('5 written today'));
  });
});

describe('the sprint control on the page', () => {
  it('is in the status bar, outside what the status bar announces', async () => {
    await openDoc();
    const button = within(statusBar()).getByRole('button', { name: /^Sprint/ });
    expect(button.closest('[aria-live="off"]')).not.toBeNull();
  });

  it('starts from the status bar and gives the cursor back to the page', async () => {
    const { editor } = await openDoc();
    fireEvent.click(within(statusBar()).getByRole('button', { name: /^Sprint/ }));
    fireEvent.click(screen.getByRole('button', { name: '10 min' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start 10 min sprint' }));
    expect(within(statusBar()).getByRole('timer')).toHaveTextContent(/^(10:00|9:[45]\d)$/);
    await waitFor(() => expect(editor.isFocused).toBe(true));
  });

  it('carries on after leaving the page and coming back', async () => {
    const { id, view } = await openDoc();
    await startSprint();
    act(() => sprintActions.record(12));
    view.unmount();
    renderAt(page, `/write/${id}`);
    await waitFor(() => expect(within(statusBar()).getByRole('timer')).toBeInTheDocument());
    expect(statusBar()).toHaveTextContent('12 words');
  });

  it('shows in focus mode, where the status bar is gone', async () => {
    const { editor } = await openDoc();
    await startSprint(20);
    await act2(() => screen.getByRole('button', { name: /^Focus/ }).click());
    expect(document.querySelector('.status-bar')).toBeNull();
    const corner = screen.getByRole('group', { name: 'Focus mode' });
    // The clock is running, and a slow machine can take a moment to get here.
    expect(within(corner).getByRole('timer')).toHaveTextContent(/^(20:00|19:[45]\d)$/);
    await act2(() => editor.commands.insertContent(' one two'));
    expect(corner).toHaveTextContent('2 words');
  });

  it('can be started in focus mode, and the picker is not closed by Esc leaving focus mode', async () => {
    await openDoc();
    await act2(() => screen.getByRole('button', { name: /^Focus/ }).click());
    const corner = screen.getByRole('group', { name: 'Focus mode' });
    fireEvent.click(within(corner).getByRole('button', { name: /^Sprint/ }));
    expect(screen.getByRole('dialog', { name: 'Start a sprint' })).toBeInTheDocument();
    // Esc closes the picker first; it must not also leave focus mode.
    await act2(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(document.querySelector('.write-page')!.classList.contains('focus')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Start 15 min sprint' }));
    expect(within(corner).getByRole('timer')).toHaveTextContent(/^(15:00|14:[45]\d)$/);
  });
});

describe('side by side', () => {
  it('counts words typed on either side, with one sprint control', async () => {
    const a = await actions.createDoc('Left', paragraph('one'), 1);
    const b = await actions.createDoc('Right', paragraph('two'), 1);
    renderAt(page, `/write/${a}?with=${b}`);
    await waitFor(() => expect(editors()).toHaveLength(2));
    expect(within(statusBar()).getAllByRole('button', { name: /^Sprint/ })).toHaveLength(1);
    await startSprint();
    await act2(() => editors()[0].commands.insertContent(' three four'));
    await act2(() => editors()[1].chain().focus('end').insertContent(' five').run());
    expect(words()).toBe(3);
  });
});
