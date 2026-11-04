import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Home } from './Home';
import { DOC_DRAG_TYPE } from '../components/DocList';
import { actions, getState } from '../lib/store';
import { docWithWords, renderAt, resetStore } from '../../test/helpers';

beforeEach(resetStore);

/** A stand-in for the data a browser carries along during a drag. */
function dragData() {
  const data: Record<string, string> = {};
  return {
    get types() { return Object.keys(data); },
    setData: (type: string, value: string) => { data[type] = value; },
    getData: (type: string) => data[type] ?? '',
    effectAllowed: '',
    dropEffect: '',
  };
}

describe('Home', () => {
  it("shows today's words and the month's goal", async () => {
    await docWithWords('Chapter', 120);
    renderAt(<Home />);
    expect(within(screen.getByText('Today').closest('.stat') as HTMLElement).getByText('120')).toBeInTheDocument();
    expect(screen.getByText('of 50,000 goal')).toBeInTheDocument();
  });

  it('invites you to start when there are no documents', () => {
    renderAt(<Home />);
    expect(screen.getByText(/No documents yet/)).toBeInTheDocument();
  });

  it('offers to continue the last document', async () => {
    await docWithWords('My chapter', 10);
    renderAt(<Home />);
    expect(screen.getByRole('link', { name: /Continue writing/ })).toHaveAttribute('href', expect.stringContaining('/write/'));
  });

  it('lists only documents outside projects', async () => {
    const p = await actions.createProject('Novel', '');
    await docWithWords('Inside', 1, p);
    await docWithWords('Outside', 1);
    renderAt(<Home />);
    const list = within(screen.getByText('Documents not in a project').closest('section') as HTMLElement);
    expect(list.getByText('Outside')).toBeInTheDocument();
    expect(list.queryByText('Inside')).not.toBeInTheDocument();
  });

  it('deletes a document after confirming, and not otherwise', async () => {
    const id = await docWithWords('Doomed', 1);
    renderAt(<Home />);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await userEvent.click(screen.getByRole('button', { name: 'Delete Doomed' }));
    expect(getState().docs[id]).toBeDefined();
    confirm.mockReturnValue(true);
    await userEvent.click(screen.getByRole('button', { name: 'Delete Doomed' }));
    await waitFor(() => expect(getState().docs[id]).toBeUndefined());
  });
});

describe('creating a project', () => {
  it('needs a name', async () => {
    renderAt(<Home />);
    await userEvent.click(screen.getByRole('button', { name: 'New project' }));
    expect(screen.getByRole('button', { name: 'Create project' })).toBeDisabled();
  });

  it('saves the name and description', async () => {
    renderAt(<Home />);
    await userEvent.click(screen.getByRole('button', { name: 'New project' }));
    await userEvent.type(screen.getByLabelText('Name'), '  My Novel ');
    await userEvent.type(screen.getByLabelText('Description'), 'About a whale');
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));
    await waitFor(() => expect(Object.values(getState().projects)).toHaveLength(1));
    expect(Object.values(getState().projects)[0]).toMatchObject({ name: 'My Novel', description: 'About a whale' });
  });

  it('can be cancelled', async () => {
    renderAt(<Home />);
    await userEvent.click(screen.getByRole('button', { name: 'New project' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
  });
});

describe('moving documents into projects', () => {
  it('dragging a document onto a project card moves it there', async () => {
    const p = await actions.createProject('Novel', '');
    const id = await docWithWords('Chapter', 5);
    renderAt(<Home />);
    const dataTransfer = dragData();
    const card = screen.getByRole('link', { name: /Novel/ });
    fireEvent.dragStart(screen.getByText('Chapter', { selector: '.doc-title' }).closest('li')!, { dataTransfer });
    expect(dataTransfer.getData(DOC_DRAG_TYPE)).toBe(id);
    fireEvent.dragOver(card, { dataTransfer });
    expect(card).toHaveClass('drop-target');
    await act(async () => { fireEvent.drop(card, { dataTransfer }); });
    await waitFor(() => expect(getState().docs[id].projectId).toBe(p));
    expect(card).not.toHaveClass('drop-target');
    expect(card).toHaveTextContent('1 document · 5 words · 5 today');
  });

  it('ignores drags that are not documents', async () => {
    await actions.createProject('Novel', '');
    renderAt(<Home />);
    const card = screen.getByRole('link', { name: /Novel/ });
    fireEvent.dragOver(card, { dataTransfer: dragData() });
    expect(card).not.toHaveClass('drop-target');
  });

  it('the Move menu does the same from the keyboard', async () => {
    const p = await actions.createProject('Novel', '');
    const id = await docWithWords('Chapter', 5);
    renderAt(<Home />);
    await userEvent.click(screen.getByRole('button', { name: 'Move Chapter to a project' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Novel' }));
    await waitFor(() => expect(getState().docs[id].projectId).toBe(p));
  });

  it('hides the Move menu when there is nowhere to move to', async () => {
    await docWithWords('Chapter', 5);
    renderAt(<Home />);
    expect(screen.queryByRole('button', { name: 'Move Chapter to a project' })).not.toBeInTheDocument();
  });
});
