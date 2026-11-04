import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { Metrics } from './Metrics';
import { actions, getState, goalFor, projectGoalFor } from '../lib/store';
import { addDays, toDayKey, todayKey, toMonthKey } from '../lib/dates';
import { docWithWords, renderAt, resetStore } from '../../test/helpers';

beforeEach(resetStore);

const card = (label: string) => within(screen.getByText(label).closest('.metric') as HTMLElement);
const month = toMonthKey(new Date());

describe('Metrics', () => {
  it('totals the month and works out what is left', async () => {
    actions.applyMetrics({ [todayKey()]: 1000 }, { [month]: 5000 });
    renderAt(<Metrics />);
    expect(card('Words left to goal').getByText('4,000')).toBeInTheDocument();
    expect(screen.getByText('20% complete')).toBeInTheDocument();
  });

  it('says when the goal is reached', () => {
    actions.applyMetrics({ [todayKey()]: 600 }, { [month]: 500 });
    renderAt(<Metrics />);
    expect(screen.getByText('Goal reached. Well done!')).toBeInTheDocument();
  });

  it('counts the streak of days in a row', () => {
    const now = new Date();
    actions.applyMetrics(
      { [todayKey()]: 1, [toDayKey(addDays(now, -1))]: 1, [toDayKey(addDays(now, -3))]: 1 },
      {},
    );
    renderAt(<Metrics />);
    expect(screen.getByText('2 days')).toBeInTheDocument();
  });

  it('saves a new monthly goal', () => {
    renderAt(<Metrics />);
    fireEvent.change(screen.getByLabelText(/^Goal for/), { target: { value: '1234' } });
    expect(goalFor(getState().settings, month)).toBe(1234);
  });

  it('switches between month and week', async () => {
    renderAt(<Metrics />);
    await userEvent.click(screen.getByRole('button', { name: 'Week' }));
    await userEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(within(screen.getByRole('table').querySelector('tbody')!).getAllByRole('row')).toHaveLength(7);
    await userEvent.click(screen.getByRole('button', { name: 'Month' }));
    expect(within(screen.getByRole('table').querySelector('tbody')!).getAllByRole('row').length).toBeGreaterThanOrEqual(28);
  });
});

describe('filtering by project', () => {
  async function twoProjects() {
    const a = await actions.createProject('Alpha', '');
    const b = await actions.createProject('Beta', '');
    await docWithWords('In A', 30, a);
    await docWithWords('In B', 12, b);
    return { a, b };
  }

  it('has no filter until there are projects', () => {
    renderAt(<Metrics />);
    expect(screen.queryByLabelText('Show')).not.toBeInTheDocument();
  });

  it('shows all writing by default', async () => {
    await twoProjects();
    renderAt(<Metrics />);
    expect(card('Total words since').getByText('42')).toBeInTheDocument();
  });

  it('narrows every figure to the chosen project', async () => {
    await twoProjects();
    renderAt(<Metrics />);
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'Beta');
    expect(card('Total words since').getByText('12')).toBeInTheDocument();
    expect(card('Words left to goal').getByText('49,988')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'All writing');
    expect(card('Total words since').getByText('42')).toBeInTheDocument();
  });

  it('can start filtered, from a link on a project page', async () => {
    const { a } = await twoProjects();
    renderAt(<Metrics />, `/metrics?project=${a}`);
    expect(screen.getByLabelText('Show')).toHaveValue(a);
    expect(card('Total words since').getByText('30')).toBeInTheDocument();
  });

  it('sets a goal for the project, leaving the overall goal alone', async () => {
    const { a } = await twoProjects();
    renderAt(<Metrics />, `/metrics?project=${a}`);
    fireEvent.change(screen.getByLabelText(/^Goal for/), { target: { value: '100' } });
    expect(projectGoalFor(getState().projects[a], month)).toBe(100);
    expect(goalFor(getState().settings, month)).toBe(50000);
  });

  it('falls back to all writing for an unknown project', async () => {
    await twoProjects();
    renderAt(<Metrics />, '/metrics?project=gone');
    expect(card('Total words since').getByText('42')).toBeInTheDocument();
  });
});
