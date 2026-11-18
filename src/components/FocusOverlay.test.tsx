import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FocusBanner, FocusControls } from './FocusOverlay';
import { BANNER_MS, focusHelpText } from '../lib/focusMode';

afterEach(() => { vi.useRealTimers(); });

describe('the banner', () => {
  it('says how to leave focus mode', () => {
    render(<FocusBanner />);
    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent('Focus mode');
    expect(banner).toHaveTextContent('Press Esc, or use the × in the corner, to leave focus mode.');
  });

  it('closes with its button', () => {
    render(<FocusBanner />);
    fireEvent.click(screen.getByRole('button', { name: 'Close this message' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('goes by itself after a while, and not before', () => {
    vi.useFakeTimers();
    render(<FocusBanner />);
    act(() => { vi.advanceTimersByTime(BANNER_MS - 1); });
    expect(screen.getByRole('status')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('starts its time again each time focus mode starts', () => {
    vi.useFakeTimers();
    const first = render(<FocusBanner />);
    act(() => { vi.advanceTimersByTime(BANNER_MS); });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    first.unmount();
    render(<FocusBanner />);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
});

describe('the corner controls', () => {
  const setup = (typewriter = false) => {
    const onTypewriter = vi.fn();
    const onExit = vi.fn();
    render(<FocusControls typewriter={typewriter} onTypewriter={onTypewriter} onExit={onExit} />);
    return { onTypewriter, onExit };
  };

  it('switch typewriter mode on and off', () => {
    const off = setup(false);
    const chip = screen.getByRole('button', { name: 'Typewriter: off' });
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(chip);
    expect(off.onTypewriter).toHaveBeenCalledWith(true);
  });

  it('show that typewriter mode is on, and switch it off', () => {
    const on = setup(true);
    const chip = screen.getByRole('button', { name: 'Typewriter: on' });
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(chip);
    expect(on.onTypewriter).toHaveBeenCalledWith(false);
  });

  it("don't take the cursor out of the page when pressed", () => {
    setup();
    const notPrevented = fireEvent.mouseDown(screen.getByRole('button', { name: 'Typewriter: off' }));
    expect(notPrevented).toBe(false); // preventDefault was called, so the page keeps the cursor
  });

  it('leave focus mode with the × button', () => {
    const { onExit } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Leave focus mode' }));
    expect(onExit).toHaveBeenCalledOnce();
  });

  it('have an info icon that says what the banner says', () => {
    setup();
    const info = screen.getByRole('button', { name: 'How to leave focus mode' });
    const tooltip = screen.getByRole('tooltip');
    expect(info).toHaveAttribute('aria-describedby', tooltip.id);
    expect(tooltip).toHaveTextContent(focusHelpText());

    render(<FocusBanner />);
    expect(screen.getByRole('status').querySelector('p')!.textContent).toBe(tooltip.textContent);
  });
});
