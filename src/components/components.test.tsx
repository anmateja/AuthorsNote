import { render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/react';
import { describe, expect, it, vi } from 'vitest';
import { EditorContextMenu } from './EditorContextMenu';
import { WordsChart, type DayDatum } from './WordsChart';

const day = (key: string, words: number, extra: Partial<DayDatum> = {}): DayDatum => ({
  key, label: key, fullLabel: `Day ${key}`, words, isToday: false, isFuture: false, ...extra,
});

describe('WordsChart', () => {
  const data = [day('1', 2000), day('2', 300, { isToday: true }), day('3', 0, { isFuture: true })];

  it('has a table view with totals and progress against the target', async () => {
    render(<WordsChart data={data} dailyTarget={1000} caption="Words" />);
    await userEvent.click(screen.getByRole('button', { name: 'Table' }));
    const [, first, second, future] = within(screen.getByRole('table')).getAllByRole('row');
    expect(first).toHaveTextContent('2,000✓ met');
    expect(second).toHaveTextContent('Day 2 (today)300−700');
    expect(future).toHaveTextContent('Day 3');
    expect(future).not.toHaveTextContent('−');
    expect(within(screen.getByRole('table')).getByRole('rowheader', { name: 'Total' }).closest('tr')).toHaveTextContent('2,300');
  });

  it('keeps the numbers available to screen readers in chart view', () => {
    render(<WordsChart data={data} caption="Words" />);
    expect(screen.getByRole('table', { hidden: true })).toBeInTheDocument();
  });
});

describe('EditorContextMenu (browser)', () => {
  /** Just enough of an editor: a selection covering positions 1 to 10. */
  function fakeEditor(selection: { from: number; to: number; empty: boolean }, clickedPos = 5) {
    const dom = document.createElement('div');
    const run = vi.fn(() => true);
    const chain = { focus: () => chain, deleteSelection: vi.fn(() => ({ run })), deleteSelectionKeepCredit: vi.fn(() => ({ run })) };
    const editor = {
      view: { dom, posAtCoords: () => ({ pos: clickedPos }) },
      state: { selection, doc: { textBetween: () => 'three little words' } },
      commands: { focus: vi.fn() },
      chain: () => chain,
    };
    return { editor: editor as unknown as Editor, dom, chain };
  }

  function setup(fake: ReturnType<typeof fakeEditor>) {
    render(<EditorContextMenu editor={fake.editor}><div data-testid="wrap" /></EditorContextMenu>);
    screen.getByTestId('wrap').appendChild(fake.dom);
    return fireEvent.contextMenu(fake.dom, { clientX: 10, clientY: 10 });
  }

  it('opens over selected text, replacing the browser menu', () => {
    const notPrevented = setup(fakeEditor({ from: 1, to: 10, empty: false }));
    expect(notPrevented).toBe(false);
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent?.split('Ctrl')[0].trim())).toEqual([
      'Cut', 'Copy', 'Paste', expect.stringContaining('Delete'), expect.stringContaining('Delete, keep word credit'),
    ]);
    expect(screen.getByRole('menu')).toHaveTextContent("3 words, subtracted from today's count");
  });

  it('leaves the browser menu alone with no selection', () => {
    const notPrevented = setup(fakeEditor({ from: 1, to: 1, empty: true }));
    expect(notPrevented).toBe(true);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('leaves the browser menu alone for a click outside the selection', () => {
    const notPrevented = setup(fakeEditor({ from: 1, to: 10, empty: false }, 50));
    expect(notPrevented).toBe(true);
  });

  it('runs the keep-credit delete, then closes', async () => {
    const fake = fakeEditor({ from: 1, to: 10, empty: false });
    setup(fake);
    await userEvent.click(screen.getByRole('menuitem', { name: /keep word credit/ }));
    expect(fake.chain.deleteSelectionKeepCredit).toHaveBeenCalled();
    expect(fake.chain.deleteSelection).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('closes on Escape', () => {
    setup(fakeEditor({ from: 1, to: 10, empty: false }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
