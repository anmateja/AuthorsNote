import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { Write } from './Write';
import { actions, getState } from '../lib/store';
import { paragraph, renderAt, resetStore, today } from '../../test/helpers';

beforeEach(async () => {
  await resetStore();
  actions.setSplitRatio(0.5);
  actions.setSplitSide('right');
});

/** Shows where the page is, so tests can check navigation. */
function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname}{search}</output>;
}

const page = <><Where /><Routes><Route path="/write/:id" element={<Write />} /></Routes></>;
const where = () => screen.getByTestId('where').textContent;
const editors = () => [...document.querySelectorAll('.ProseMirror')].map((el) => (el as unknown as { editor: Editor }).editor);
const panes = () => [...document.querySelectorAll<HTMLElement>('.pane')];
const status = () => document.querySelector('.status-bar')!.textContent;
const act2 = (fn: () => void) => act(async () => { fn(); });
const use = (side: number) => act2(() => { fireEvent.mouseDown(panes()[side]); });
/** Types at the end of a document. */
const append = (side: number, text: string) => act2(() => {
  const editor = editors()[side];
  editor.commands.insertContentAt(editor.state.doc.content.size - 1, text);
});

/** Two documents, opened side by side: Outline on the left, Draft on the right. */
async function openSplit() {
  const left = await actions.createDoc('Outline', paragraph('plan the heist'), 3);
  const right = await actions.createDoc('Draft', paragraph('It was raining'), 3);
  renderAt(page, `/write/${left}?with=${right}`);
  await waitFor(() => expect(editors()).toHaveLength(2));
  await waitFor(() => expect(editors()[0].isFocused).toBe(true)); // the left side takes the cursor a moment after opening
  return { left, right };
}

describe('two documents side by side', () => {
  it('shows both, with one toolbar and one status bar', async () => {
    await openSplit();
    expect(screen.getByRole('region', { name: 'Left document' })).toHaveTextContent('plan the heist');
    expect(screen.getByRole('region', { name: 'Right document' })).toHaveTextContent('It was raining');
    expect(screen.getAllByRole('toolbar')).toHaveLength(1);
    expect(document.querySelectorAll('.status-bar')).toHaveLength(1);
    expect(screen.getAllByLabelText('Document title').map((t) => (t as HTMLInputElement).value)).toEqual(['Outline', 'Draft']);
    expect(screen.getByRole('separator', { name: 'Resize the two documents' })).toBeInTheDocument();
  });

  it('starts on the left side, and puts the cursor there', async () => {
    await openSplit();
    expect(panes().map((p) => p.classList.contains('active'))).toEqual([true, false]);
    expect(status()).toContain('Outline');
    expect(status()).toContain('3 words in document');
    await waitFor(() => expect(editors()[0].isFocused).toBe(true));
    expect(editors()[1].isFocused).toBe(false);
  });

  it('the status bar follows the side you click', async () => {
    const { right } = await openSplit();
    await append(1, ' again today');
    await use(1);
    expect(panes().map((p) => p.classList.contains('active'))).toEqual([false, true]);
    expect(status()).toContain('Draft');
    expect(status()).toContain('5 words in document');
    expect(getState().settings.lastEditedId).toBe(right);
    await waitFor(() => expect(editors()[1].isFocused).toBe(true)); // the cursor follows a moment later
    await use(0);
    expect(status()).toContain('Outline');
    expect(status()).toContain('3 words in document');
  });

  it('choosing a side by its background moves the cursor there too', async () => {
    await openSplit();
    await use(1);
    await waitFor(() => expect(editors()[1].isFocused).toBe(true));
    expect(editors()[0].isFocused).toBe(false);
  });

  it('focusing a side makes it the active one', async () => {
    await openSplit();
    await act2(() => { fireEvent.focus(editors()[1].view.dom); });
    expect(status()).toContain('Draft');
  });

  it('the toolbar acts on the active side only', async () => {
    await openSplit();
    await use(1);
    await act2(() => editors()[1].commands.selectAll());
    await act2(() => screen.getByRole('button', { name: 'Bold (Ctrl+B)' }).click());
    expect(editors()[1].getHTML()).toBe('<p><strong>It was raining</strong></p>');
    expect(editors()[0].getHTML()).toBe('<p>plan the heist</p>');
    expect(screen.getByRole('button', { name: 'Bold (Ctrl+B)' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(editors()[1].isFocused).toBe(true)); // the button hands the cursor back to its editor
    await use(0);
    expect(screen.getByRole('button', { name: 'Bold (Ctrl+B)' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('each side saves to its own document, and both count towards today', async () => {
    const { left, right } = await openSplit();
    await append(0, ' carefully');
    await use(1);
    await append(1, ' all night');
    await waitFor(() => expect(getState().docs[left].wordCount).toBe(4));
    await waitFor(() => expect(getState().docs[right].wordCount).toBe(5));
    expect(JSON.stringify(getState().docs[left].content)).toContain('carefully');
    expect(JSON.stringify(getState().docs[right].content)).toContain('all night');
    expect(getState().daily[today()]).toBe(3);
    expect(status()).toContain('3 written today');
  });

  it('Ctrl+F searches the active side', async () => {
    await openSplit();
    await use(1);
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    expect(screen.getAllByRole('search')).toHaveLength(1);
    await act2(() => { fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'raining' } }); });
    expect(screen.getByText('1 of 1')).toBeInTheDocument();
    expect(editors()[1].view.dom.querySelector('.find-match')).not.toBeNull();
    expect(editors()[0].view.dom.querySelector('.find-match')).toBeNull();
    // Going to the other side closes the bar and clears the highlights.
    await use(0);
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
    expect(editors()[1].view.dom.querySelector('.find-match')).toBeNull();
    await use(1);
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
  });

  it('renaming a side renames that document', async () => {
    const { left, right } = await openSplit();
    const title = screen.getAllByLabelText('Document title')[1] as HTMLInputElement;
    await act2(() => { title.focus(); fireEvent.change(title, { target: { value: 'Chapter 1' } }); title.blur(); });
    expect(getState().docs[right].title).toBe('Chapter 1');
    expect(getState().docs[left].title).toBe('Outline');
    expect(status()).toContain('Chapter 1'); // focusing its title made it the active side
  });

  it('closing a side leaves the other, with its undo history', async () => {
    const { right } = await openSplit();
    await use(1);
    await append(1, ' hard');
    const kept = editors()[1];
    await act2(() => screen.getByRole('button', { name: 'Close Outline' }).click());
    expect(where()).toBe(`/write/${right}`);
    expect(editors()).toEqual([kept]);
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    expect(status()).toContain('4 words in document');
    expect(status()).not.toContain('Draft'); // one document needs no label
    await act2(() => screen.getByRole('button', { name: /^Undo/ }).click());
    expect(kept.getText()).toBe('It was raining');
  });

  it('closing the right side goes back to the left document', async () => {
    const { left } = await openSplit();
    await act2(() => screen.getByRole('button', { name: 'Close Draft' }).click());
    expect(where()).toBe(`/write/${left}`);
    expect(editors()).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Side by side/ })).toBeInTheDocument();
  });
});

describe('the Side by side menu', () => {
  it('lists the other documents, same project first, and opens the one chosen on the right', async () => {
    const project = await actions.createProject('Heist novel', '');
    const id = await actions.createDoc('Chapter 1', paragraph('one'), 1, project);
    await actions.createDoc('Shopping list', paragraph('eggs'), 1);
    const notes = await actions.createDoc('Notes', paragraph('two words'), 2, project);
    renderAt(page, `/write/${id}`);
    await waitFor(() => expect(editors()).toHaveLength(1));
    const first = editors()[0];
    await act2(() => screen.getByRole('button', { name: /Side by side/ }).click());
    const items = within(screen.getByRole('menu', { name: 'Open next to this document' })).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['NotesHeist novel', 'Shopping list']);
    await act2(() => items[0].click());
    expect(where()).toBe(`/write/${id}?with=${notes}`);
    await waitFor(() => expect(editors()).toHaveLength(2));
    expect(editors()[0]).toBe(first); // the left editor wasn't rebuilt
    expect(screen.getByRole('region', { name: 'Right document' })).toHaveTextContent('two words');
    expect(screen.queryByRole('button', { name: /Side by side/ })).not.toBeInTheDocument();
  });

  it('opens on the left when asked, leaving the first document in use and intact', async () => {
    const id = await actions.createDoc('Chapter 1', paragraph('one'), 1);
    const notes = await actions.createDoc('Notes', paragraph('two words'), 2);
    renderAt(page, `/write/${id}`);
    await waitFor(() => expect(editors()).toHaveLength(1));
    const first = editors()[0];
    await act2(() => first.commands.insertContentAt(first.state.doc.content.size - 1, ' more'));

    await act2(() => screen.getByRole('button', { name: /Side by side/ }).click());
    const menu = within(screen.getByRole('menu', { name: 'Open next to this document' }));
    expect(menu.getByRole('menuitemradio', { name: 'Right' })).toHaveAttribute('aria-checked', 'true');
    await act2(() => menu.getByRole('menuitemradio', { name: 'Left' }).click());
    expect(menu.getByRole('menuitemradio', { name: 'Left' })).toHaveAttribute('aria-checked', 'true');
    expect(menu.getByRole('menuitemradio', { name: 'Right' })).toHaveAttribute('aria-checked', 'false');
    await act2(() => menu.getByRole('menuitem', { name: 'Notes' }).click());

    expect(where()).toBe(`/write/${notes}?with=${id}`);
    await waitFor(() => expect(editors()).toHaveLength(2));
    expect(screen.getByRole('region', { name: 'Left document' })).toHaveTextContent('two words');
    expect(screen.getByRole('region', { name: 'Right document' })).toHaveTextContent('one more');
    expect(editors()[1]).toBe(first); // not rebuilt, so its undo history survives
    expect(panes()[1]).toHaveClass('active');
    await act2(() => { first.commands.undo(); });
    expect(first.getText()).toBe('one');
  });

  it.each(['left', 'right'] as const)('gives the cursor back to the document in use after opening on the %s, and after closing', async (side) => {
    actions.setSplitSide(side);
    const id = await actions.createDoc('Chapter 1', paragraph('one'), 1);
    await actions.createDoc('Notes', paragraph('two'), 1);
    renderAt(page, `/write/${id}`);
    await waitFor(() => expect(editors()).toHaveLength(1));
    const first = editors()[0];
    await waitFor(() => expect(first.isFocused).toBe(true));
    const menuButton = screen.getByRole('button', { name: /Side by side/ });
    menuButton.focus();
    await act2(() => menuButton.click());
    const item = screen.getByRole('menuitem', { name: 'Notes' });
    item.focus();
    await act2(() => item.click());
    await waitFor(() => expect(editors()).toHaveLength(2));
    await waitFor(() => expect(first.isFocused).toBe(true));

    const close = screen.getByRole('button', { name: 'Close Notes' });
    close.focus();
    await act2(() => close.click());
    await waitFor(() => expect(editors()).toHaveLength(1));
    await waitFor(() => expect(first.isFocused).toBe(true));
  });

  it("doesn't take the cursor from somewhere else in the page when a side opens", async () => {
    const id = await actions.createDoc('Chapter 1', paragraph('one'), 1);
    const notes = await actions.createDoc('Notes', paragraph('two'), 1);
    const { unmount } = renderAt(page, `/write/${id}`);
    await waitFor(() => expect(editors()).toHaveLength(1));
    const first = editors()[0];
    await waitFor(() => expect(first.isFocused).toBe(true));
    const outside = document.body.appendChild(document.createElement('input'));
    outside.focus();
    await act2(() => screen.getByRole('button', { name: /Side by side/ }).click());
    await act2(() => screen.getByRole('menuitem', { name: 'Notes' }).click());
    await waitFor(() => expect(where()).toBe(`/write/${id}?with=${notes}`));
    await waitFor(() => expect(editors()).toHaveLength(2));
    expect(document.activeElement).toBe(outside);
    outside.remove();
    unmount();
  });

  it('remembers the side for next time', async () => {
    actions.setSplitSide('left');
    const id = await actions.createDoc('Chapter 1', paragraph('one'), 1);
    const notes = await actions.createDoc('Notes', paragraph('two'), 1);
    renderAt(page, `/write/${id}`);
    await waitFor(() => expect(editors()).toHaveLength(1));
    await act2(() => screen.getByRole('button', { name: /Side by side/ }).click());
    await act2(() => screen.getByRole('menuitem', { name: 'Notes' }).click());
    expect(where()).toBe(`/write/${notes}?with=${id}`);
  });

  it('says so when there is nothing else to open', async () => {
    const id = await actions.createDoc('Only one', paragraph('alone'), 1);
    renderAt(page, `/write/${id}`);
    await waitFor(() => expect(editors()).toHaveLength(1));
    await act2(() => screen.getByRole('button', { name: /Side by side/ }).click());
    expect(screen.getByText('There are no other documents yet.')).toBeInTheDocument();
    expect(screen.queryByRole('menuitemradio')).not.toBeInTheDocument();
  });
});

describe('the address', () => {
  it.each([
    ['the same document twice', (id: string) => `?with=${id}`],
    ["a document that doesn't exist", () => '?with=nope'],
  ])('shows one document for %s', async (_name, query) => {
    const id = await actions.createDoc('Solo', paragraph('alone'), 1);
    renderAt(page, `/write/${id}${query(id)}`);
    await waitFor(() => expect(editors()).toHaveLength(1));
    expect(panes()).toHaveLength(1);
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
  });
});

describe('the divider', () => {
  const divider = () => screen.getByRole('separator', { name: 'Resize the two documents' });
  const share = () => document.querySelector<HTMLElement>('.panes')!.style.getPropertyValue('--split');

  it('starts with equal widths', async () => {
    await openSplit();
    expect(share()).toBe('0.5');
    expect(divider()).toHaveAttribute('aria-valuenow', '50');
  });

  it('the arrow keys resize, and the widths are remembered', async () => {
    await openSplit();
    await act2(() => { fireEvent.keyDown(divider(), { key: 'ArrowLeft' }); });
    await act2(() => { fireEvent.keyDown(divider(), { key: 'ArrowLeft' }); });
    expect(share()).toBe('0.46');
    expect(divider()).toHaveAttribute('aria-valuenow', '46');
    expect(getState().settings.splitRatio).toBe(0.46);
    await act2(() => { fireEvent.keyDown(divider(), { key: 'ArrowRight' }); });
    expect(getState().settings.splitRatio).toBe(0.48);
  });

  it("can't squeeze a side below a fifth of the width", async () => {
    await openSplit();
    await act2(() => { fireEvent.keyDown(divider(), { key: 'Home' }); });
    expect(share()).toBe('0.2');
    await act2(() => { fireEvent.keyDown(divider(), { key: 'ArrowLeft' }); });
    expect(share()).toBe('0.2');
    await act2(() => { fireEvent.keyDown(divider(), { key: 'End' }); });
    expect(share()).toBe('0.8');
  });

  it('dragging resizes, and saves when let go', async () => {
    await openSplit();
    const box = { left: 100, width: 1000, top: 0, height: 500, right: 1100, bottom: 500, x: 100, y: 0, toJSON: () => ({}) };
    document.querySelector<HTMLElement>('.panes')!.getBoundingClientRect = () => box;
    await act2(() => { fireEvent.pointerDown(divider(), { button: 0, pointerId: 1, clientX: 600 }); });
    await act2(() => { fireEvent.pointerMove(divider(), { pointerId: 1, clientX: 400 }); });
    expect(share()).toBe('0.3');
    expect(getState().settings.splitRatio).toBe(0.5); // not saved until let go
    await act2(() => { fireEvent.pointerMove(divider(), { pointerId: 1, clientX: 50 }); });
    expect(share()).toBe('0.2'); // stops at the limit
    await act2(() => { fireEvent.pointerMove(divider(), { pointerId: 1, clientX: 750 }); });
    await act2(() => { fireEvent.pointerUp(divider(), { pointerId: 1, clientX: 750 }); });
    expect(share()).toBe('0.65');
    expect(getState().settings.splitRatio).toBe(0.65);
    await act2(() => { fireEvent.pointerMove(divider(), { pointerId: 1, clientX: 300 }); });
    expect(share()).toBe('0.65'); // moving without holding does nothing
  });

  it('double-click makes the sides equal again', async () => {
    actions.setSplitRatio(0.7);
    await openSplit();
    expect(share()).toBe('0.7');
    await act2(() => { fireEvent.doubleClick(divider()); });
    expect(share()).toBe('0.5');
    expect(getState().settings.splitRatio).toBe(0.5);
  });
});
