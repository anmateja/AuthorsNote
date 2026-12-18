import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Settings } from './Settings';
import { actions, getState } from '../lib/store';
import { renderAt, resetStore } from '../../test/helpers';

beforeEach(resetStore);

describe('version history', () => {
  it('shows the space used, and has nothing to clear with no recovery points', async () => {
    vi.spyOn(actions, 'versionHistoryUsage').mockResolvedValue({ saved: 2, recovery: 0, bytes: 2048 });
    renderAt(<Settings />);
    expect(await screen.findByText('2 KB: 2 saved versions and 0 recovery points.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear recovery points' })).toBeDisabled();
  });

  it('clears recovery points only after asking, then shows the new total', async () => {
    const usage = vi.spyOn(actions, 'versionHistoryUsage').mockResolvedValue({ saved: 1, recovery: 3, bytes: 4096 });
    const clear = vi.spyOn(actions, 'clearRecoveryPoints').mockResolvedValue();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderAt(<Settings />);
    await screen.findByText('4 KB: 1 saved version and 3 recovery points.');
    fireEvent.click(screen.getByRole('button', { name: 'Clear recovery points' }));
    expect(confirm.mock.calls[0][0]).toContain('3 recovery points');
    expect(clear).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    usage.mockResolvedValue({ saved: 1, recovery: 0, bytes: 1024 });
    fireEvent.click(screen.getByRole('button', { name: 'Clear recovery points' }));
    expect(await screen.findByText('1 KB: 1 saved version and 0 recovery points.')).toBeInTheDocument();
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('says so when versions are unavailable', async () => {
    vi.spyOn(actions, 'versionHistoryUsage').mockRejectedValue(new Error('No storage here.'));
    renderAt(<Settings />);
    expect(await screen.findByText(/isn't available: No storage here/)).toBeInTheDocument();
  });
});

const dataFile = (data: object) =>
  new File([JSON.stringify({ format: 'authorsnote-data', version: 1, daily: {}, goals: {}, ...data })], 'backup.json');

function importFile(file: File) {
  const input = document.querySelector('input[type=file]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

describe('theme', () => {
  it('switches between Light and Dark', async () => {
    renderAt(<Settings />);
    await userEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(getState().settings.theme).toBe('dark');
    await userEvent.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
  });
});

describe('custom formats', () => {
  const format = {
    id: 'f1', name: 'AO3 style', indentIn: 0, lineSpacing: 1.5, spaceBetweenPt: 12,
    blankLine: false, flushAfterBreaks: false, font: 'Georgia, serif', fontSizePt: 14,
  };

  it('lists them, with a summary', () => {
    actions.saveCustomFormat(format);
    renderAt(<Settings />);
    expect(screen.getByText('AO3 style')).toBeInTheDocument();
    expect(screen.getByText('Georgia 14 pt, no indents, 1.5 spacing, 12 pt between paragraphs')).toBeInTheDocument();
  });

  it('makes a new one', async () => {
    renderAt(<Settings />);
    await userEvent.click(screen.getByRole('button', { name: 'New custom format' }));
    await userEvent.type(screen.getByLabelText('Name'), 'Mine');
    await userEvent.selectOptions(screen.getByLabelText('Line spacing'), 'Double');
    await userEvent.click(screen.getByLabelText('No indent after a heading or scene break'));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(getState().settings.customFormats).toMatchObject([{ name: 'Mine', lineSpacing: 2, flushAfterBreaks: true, indentIn: 0.5 }]);
    expect(screen.getByText('Mine')).toBeInTheDocument();
  });

  it('edits one, keeping its place and id', async () => {
    actions.saveCustomFormat(format);
    renderAt(<Settings />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit AO3 style' }));
    expect(screen.getByRole('dialog', { name: 'Edit AO3 style' })).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('AO3 style');
    expect(screen.getByLabelText('Font')).toHaveValue('Georgia, serif');
    await userEvent.clear(screen.getByLabelText('Name'));
    await userEvent.type(screen.getByLabelText('Name'), 'Posting');
    await userEvent.click(screen.getByLabelText('Keep a blank line between paragraphs'));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(getState().settings.customFormats).toEqual([{ ...format, name: 'Posting', blankLine: true }]);
  });

  it('cancelling an edit keeps the old version', async () => {
    actions.saveCustomFormat(format);
    renderAt(<Settings />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit AO3 style' }));
    await userEvent.clear(screen.getByLabelText('Name'));
    await userEvent.type(screen.getByLabelText('Name'), 'Changed');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(getState().settings.customFormats).toEqual([format]);
  });

  it('deletes one after asking', async () => {
    actions.saveCustomFormat(format);
    renderAt(<Settings />);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await userEvent.click(screen.getByRole('button', { name: 'Delete AO3 style' }));
    expect(getState().settings.customFormats).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Delete AO3 style' }));
    expect(confirm).toHaveBeenLastCalledWith('Delete the custom format "AO3 style"? Documents using it keep their layout.');
    expect(getState().settings.customFormats).toEqual([]);
    expect(screen.queryByText('AO3 style')).not.toBeInTheDocument();
    confirm.mockRestore();
  });
});

describe('third-party licences', () => {
  it('shows the page the build writes, in a dialog', async () => {
    renderAt(<Settings />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'View licences' }));
    const dialog = screen.getByRole('dialog', { name: 'Third-party licences' });
    expect(dialog.querySelector('iframe')).toHaveAttribute('src', '/third-party-licences.html');
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
  });

  it('tells the page which theme the app is showing', async () => {
    renderAt(<Settings />);
    await userEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    await userEvent.click(screen.getByRole('button', { name: 'View licences' }));
    expect(screen.getByTitle('Third-party licences')).toHaveAttribute('src', '/third-party-licences.html?theme=dark');
    delete document.documentElement.dataset.theme;
  });

  it('closes with the button or Esc', async () => {
    renderAt(<Settings />);
    await userEvent.click(screen.getByRole('button', { name: 'View licences' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'View licences' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('week start', () => {
  it('saves the choice', async () => {
    renderAt(<Settings />);
    await userEvent.selectOptions(screen.getByLabelText('Week starts on'), 'Monday');
    expect(getState().settings.weekStartsOn).toBe(1);
    actions.setWeekStartsOn(0);
  });
});

describe('importing word counts', () => {
  it('shows a summary, then merges keeping the larger number', async () => {
    actions.applyMetrics({ '2026-11-01': 100, '2026-11-02': 900 }, {});
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderAt(<Settings />);
    importFile(dataFile({ daily: { '2026-11-01': 500, '2026-11-02': 300, '2026-11-03': 50 } }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0][0]).toContain('1 day will be added');
    expect(confirm.mock.calls[0][0]).toContain('Total words: 1,000 → 1,450');
    expect(getState().daily).toEqual({ '2026-11-01': 500, '2026-11-02': 900, '2026-11-03': 50 });
    expect(await screen.findByRole('status')).toHaveTextContent('2 days updated, total now 1,450 words');
  });

  it('changes nothing if you decline', async () => {
    actions.applyMetrics({ '2026-11-01': 100 }, {});
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderAt(<Settings />);
    importFile(dataFile({ daily: { '2026-11-01': 500 } }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(getState().daily).toEqual({ '2026-11-01': 100 });
  });

  it('says so when there is nothing new', async () => {
    actions.applyMetrics({ '2026-11-01': 100 }, {});
    const confirm = vi.spyOn(window, 'confirm');
    renderAt(<Settings />);
    importFile(dataFile({ daily: { '2026-11-01': 100 } }));
    expect(await screen.findByRole('status')).toHaveTextContent('Nothing to import');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('explains a wrong file', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    renderAt(<Settings />);
    importFile(new File(['{"hello":1}'], 'other.json'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith(expect.stringContaining("isn't an AuthorsNote data file")));
  });
});
