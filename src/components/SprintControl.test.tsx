import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SprintControl } from './SprintControl';
import { getState } from '../lib/store';
import { getSprint, remainingMs, sprintActions } from '../lib/sprint';
import { resetStore } from '../../test/helpers';

const MIN = 60_000;
beforeEach(async () => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-18T10:00:00')); await resetStore(); });
afterEach(() => { sprintActions.dismiss(); vi.useRealTimers(); });

const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const open = () => fireEvent.click(screen.getByRole('button', { name: /Sprint/ }));
const start = () => fireEvent.click(screen.getByRole('button', { name: /^Start \d+ min sprint$/ }));
const group = () => screen.getByRole('group', { name: 'Word sprint' });

describe('starting', () => {
  it('is a Sprint button that opens the lengths to choose from', () => {
    render(<SprintControl placement="up" />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    open();
    const dialog = screen.getByRole('dialog', { name: 'Start a sprint' });
    for (const m of [10, 15, 20, 30, 45, 60]) expect(dialog).toHaveTextContent(`${m} min`);
    expect(screen.getByRole('button', { name: /^Sprint/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('starts at the length last used, 15 minutes at first', () => {
    render(<SprintControl placement="up" />);
    open();
    expect(screen.getByRole('button', { name: '15 min' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Minutes')).toHaveValue(15);
    start();
    expect(remainingMs(getSprint())).toBe(15 * MIN);
  });

  it('starts a preset length', () => {
    render(<SprintControl placement="up" />);
    open();
    fireEvent.click(screen.getByRole('button', { name: '30 min' }));
    expect(screen.getByRole('button', { name: 'Start 30 min sprint' })).toBeInTheDocument();
    start();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('30:00');
  });

  it('starts a custom length', () => {
    render(<SprintControl placement="up" />);
    open();
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '7' } });
    for (const b of screen.getAllByRole('button', { name: /^\d+ min$/ })) expect(b).toHaveAttribute('aria-pressed', 'false');
    start();
    expect(remainingMs(getSprint())).toBe(7 * MIN);
  });

  it('starts with Enter in the minutes box', () => {
    render(<SprintControl placement="up" />);
    open();
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '12' } });
    fireEvent.keyDown(screen.getByLabelText('Minutes'), { key: 'Enter' });
    expect(remainingMs(getSprint())).toBe(12 * MIN);
  });

  it('corrects a length that is blank or out of range', () => {
    render(<SprintControl placement="up" />);
    open();
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '500' } });
    expect(screen.getByRole('button', { name: 'Start 180 min sprint' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Start 15 min sprint' })).toBeInTheDocument();
  });

  it('remembers the length for next time', () => {
    const first = render(<SprintControl placement="up" />);
    open();
    fireEvent.click(screen.getByRole('button', { name: '45 min' }));
    start();
    expect(getState().settings.sprintMinutes).toBe(45);
    act(() => sprintActions.dismiss());
    first.unmount();
    render(<SprintControl placement="up" />);
    open();
    expect(screen.getByLabelText('Minutes')).toHaveValue(45);
  });

  it('closes with Esc, or by clicking elsewhere, without starting', () => {
    render(<SprintControl placement="up" />);
    open();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    open();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(getSprint().phase).toBe('idle');
  });
});

describe('while it runs', () => {
  beforeEach(() => { sprintActions.start(10); });

  it('shows the time left, counting down, and the words written', () => {
    render(<SprintControl placement="up" />);
    expect(screen.getByRole('timer')).toHaveTextContent('10:00');
    expect(group()).toHaveTextContent('0 words');
    advance(65_000);
    expect(screen.getByRole('timer')).toHaveTextContent('8:55');
    act(() => sprintActions.record(1));
    expect(group()).toHaveTextContent('1 word');
    expect(group()).not.toHaveTextContent('1 words');
    act(() => sprintActions.record(1233));
    expect(group()).toHaveTextContent('1,234 words');
  });

  it('pauses and resumes', () => {
    render(<SprintControl placement="up" />);
    advance(60_000);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByRole('timer')).toHaveAttribute('aria-label', 'Time left, paused');
    advance(5 * MIN);
    expect(screen.getByRole('timer')).toHaveTextContent('9:00');
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    advance(30_000);
    expect(screen.getByRole('timer')).toHaveTextContent('8:30');
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  });

  it("pause and end don't take the cursor out of the page", () => {
    render(<SprintControl placement="up" />);
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Pause' }))).toBe(false);
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'End' }))).toBe(false);
  });

  it('can be ended early to see the result', () => {
    render(<SprintControl placement="up" />);
    act(() => sprintActions.record(150));
    advance(5 * MIN);
    fireEvent.click(screen.getByRole('button', { name: 'End' }));
    const result = screen.getByRole('status');
    expect(result).toHaveTextContent('Sprint ended');
    expect(result).toHaveTextContent('150 words in 5:00');
    expect(result).toHaveTextContent('30 words/min');
  });
});

describe('when it finishes', () => {
  it('says time is up, with the words and the pace', () => {
    render(<SprintControl placement="up" />);
    act(() => sprintActions.start(10));
    act(() => sprintActions.record(412));
    advance(10 * MIN);
    const result = screen.getByRole('status');
    expect(result).toHaveTextContent("Time's up!");
    expect(result).toHaveTextContent('412 words in 10:00');
    expect(result).toHaveTextContent('41 words/min');
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });

  it('leaves the pace out for a sprint shorter than a minute, and says "word" for one', () => {
    render(<SprintControl placement="up" />);
    act(() => sprintActions.start(1));
    act(() => sprintActions.record(1));
    advance(20_000);
    fireEvent.click(screen.getByRole('button', { name: 'End' }));
    expect(screen.getByRole('status')).toHaveTextContent(/^Sprint ended 1 word in 0:20$/);
  });

  it('shows no words below zero', () => {
    render(<SprintControl placement="up" />);
    act(() => sprintActions.start(10));
    act(() => sprintActions.record(-30));
    advance(10 * MIN);
    expect(screen.getByRole('status')).toHaveTextContent('0 words in 10:00');
  });

  it('starts the same length again', () => {
    render(<SprintControl placement="up" />);
    act(() => sprintActions.start(20));
    act(() => sprintActions.record(50));
    advance(20 * MIN);
    fireEvent.click(screen.getByRole('button', { name: 'Again' }));
    expect(screen.getByRole('timer')).toHaveTextContent('20:00');
    expect(getSprint().words).toBe(0);
  });

  it('closes, back to the Sprint button', () => {
    render(<SprintControl placement="up" />);
    act(() => sprintActions.start(10));
    advance(10 * MIN);
    fireEvent.click(screen.getByRole('button', { name: 'Close sprint result' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Sprint/ })).toBeInTheDocument();
  });
});
