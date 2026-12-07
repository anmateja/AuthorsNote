import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserSetting } from './BrowserSetting';
import { actions, getState } from '../lib/store';
import { resetStore } from '../../test/helpers';

const persisted = vi.fn(async () => false);
const persist = vi.fn(async () => false);

beforeEach(async () => {
  await resetStore();
  actions.setStorageWarningHidden(false);
  persisted.mockResolvedValue(false);
  persist.mockResolvedValue(false);
  Object.defineProperty(navigator, 'storage', { value: { persisted, persist }, configurable: true });
});
afterEach(() => {
  Object.defineProperty(navigator, 'storage', { value: undefined, configurable: true });
});

describe('keeping the writer\'s work', () => {
  it('says when the browser has agreed, with nothing to retry', async () => {
    persisted.mockResolvedValue(true);
    render(<BrowserSetting />);
    expect(await screen.findByText("Your browser has agreed to keep AuthorsNote's data.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('explains the risk when it hasn\'t, and advises after another refusal', async () => {
    render(<BrowserSetting />);
    expect(screen.getByText(/could delete your documents and versions/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/bookmarking this site and trying again/)).toBeInTheDocument();
  });

  it('closes any warning once the browser agrees', async () => {
    persist.mockResolvedValue(true);
    const dismiss = vi.spyOn(actions, 'dismissStorageWarning');
    render(<BrowserSetting />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText("Your browser has agreed to keep AuthorsNote's data.")).toBeInTheDocument();
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(dismiss).toHaveBeenCalledWith();
  });

  it('turns the warning off and back on', () => {
    render(<BrowserSetting />);
    const box = screen.getByRole('checkbox', { name: "Warn me if my browser hasn't agreed" });
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(getState().settings.storageWarningHidden).toBe(true);
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    expect(getState().settings.storageWarningHidden).toBe(false);
  });
});

describe('supported browsers', () => {
  it('lists the minimum versions and the browsers that can delete work, then closes', () => {
    render(<BrowserSetting />);
    fireEvent.click(screen.getByRole('button', { name: 'View browsers' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Supported browsers' }));
    for (const browser of ['Chrome 111', 'Edge 111', 'Firefox 121', 'Safari 16.4']) {
      expect(dialog.getByText(browser)).toBeInTheDocument();
    }
    expect(dialog.getByText(/Fireproof this site/)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
