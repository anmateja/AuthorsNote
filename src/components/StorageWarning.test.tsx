import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageWarning } from './StorageWarning';
import { paragraph, resetStore } from '../../test/helpers';
import { actions } from '../lib/store';

beforeEach(resetStore);

const close = () => fireEvent.click(screen.getByRole('button', { name: 'Close' }));
const tryAgain = () => fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

describe('the warning that the browser could delete the writer\'s work', () => {
  it('says what the risk is and what to do', () => {
    render(<StorageWarning />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Export anything you can't lose");
  });

  it('is amber until a document reaches 3,000 words, then red', async () => {
    const id = await actions.createDoc('Chapter', paragraph('words'), 2999);
    render(<StorageWarning />);
    const warning = screen.getByRole('alert');
    expect(warning).not.toHaveClass('serious');
    expect(warning).toHaveTextContent('Your browser might not keep your work');

    act(() => actions.saveContent(id, paragraph('words'), 3000, 0));
    expect(warning).toHaveClass('serious');
    expect(warning).toHaveTextContent('Your browser could delete your work');
  });

  it("doesn't add documents together", async () => {
    await actions.createDoc('One', paragraph('words'), 2000);
    await actions.createDoc('Two', paragraph('words'), 2000);
    render(<StorageWarning />);
    expect(screen.getByRole('alert')).not.toHaveClass('serious');
  });

  it('closes for now, unless the box is ticked', () => {
    const dismiss = vi.spyOn(actions, 'dismissStorageWarning');
    render(<StorageWarning />);
    close();
    expect(dismiss).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByRole('checkbox', { name: "Don't show this again" }));
    close();
    expect(dismiss).toHaveBeenLastCalledWith(true);
  });

  it('stays, with advice, when trying again is refused', async () => {
    vi.spyOn(actions, 'retryPersistentStorage').mockResolvedValue(false);
    render(<StorageWarning />);
    tryAgain();
    expect(await screen.findByText(/It still hasn't agreed/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('says so when trying again works, and never hides future warnings', async () => {
    vi.spyOn(actions, 'retryPersistentStorage').mockResolvedValue(true);
    const dismiss = vi.spyOn(actions, 'dismissStorageWarning');
    render(<StorageWarning />);
    fireEvent.click(screen.getByRole('checkbox', { name: "Don't show this again" }));
    tryAgain();
    expect(await screen.findByText('Your work is safer now')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    close();
    expect(dismiss).toHaveBeenLastCalledWith(false);
  });
});
