import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Settings } from './Settings';
import { actions, getState } from '../lib/store';
import { renderAt, resetStore } from '../../test/helpers';

beforeEach(resetStore);

const dataFile = (data: object) =>
  new File([JSON.stringify({ format: 'nanowriter-data', version: 1, daily: {}, goals: {}, ...data })], 'backup.json');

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
    await waitFor(() => expect(alert).toHaveBeenCalledWith(expect.stringContaining("isn't a NaNo Writer data file")));
  });
});
