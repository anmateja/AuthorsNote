import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Project } from './Project';
import { actions, getState } from '../lib/store';
import { docWithWords, renderAt, resetStore } from '../../test/helpers';

beforeEach(resetStore);

const openProject = (id: string) =>
  renderAt(
    <Routes>
      <Route path="/projects/:id" element={<Project />} />
      <Route path="*" element={<p>somewhere else</p>} />
    </Routes>,
    `/projects/${id}`,
  );

const stat = (label: string) => within(screen.getByText(label).closest('.stat') as HTMLElement);

describe('Project page', () => {
  it("says so when the project doesn't exist", () => {
    openProject('nope');
    expect(screen.getByText('Project not found')).toBeInTheDocument();
  });

  it('shows the words written in this project only', async () => {
    const p = await actions.createProject('Novel', 'desc');
    await docWithWords('Chapter', 40, p);
    await docWithWords('Elsewhere', 7);
    openProject(p);
    expect(stat('Today').getByText('40')).toBeInTheDocument();
    expect(stat('In the documents now').getByText('1 document')).toBeInTheDocument();
    expect(screen.queryByText('Elsewhere')).not.toBeInTheDocument();
  });

  it('shows its own goal, and links to its metrics', async () => {
    const p = await actions.createProject('Novel', '');
    actions.setProjectGoal(p, new Date().toLocaleDateString('sv').slice(0, 7), 1234);
    openProject(p);
    expect(screen.getByText(/of 1,234 goal/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Metrics' })).toHaveAttribute('href', `/metrics?project=${p}`);
  });

  it('saves edits to the name and description', async () => {
    const p = await actions.createProject('Old', 'old desc');
    openProject(p);
    const name = screen.getByLabelText('Project name');
    await userEvent.clear(name);
    await userEvent.type(name, 'New{Enter}');
    const description = screen.getByLabelText('Project description');
    await userEvent.clear(description);
    await userEvent.type(description, 'new desc');
    await userEvent.tab();
    expect(getState().projects[p]).toMatchObject({ name: 'New', description: 'new desc' });
  });

  it("won't accept an empty name", async () => {
    const p = await actions.createProject('Keep me', '');
    openProject(p);
    const name = screen.getByLabelText('Project name');
    await userEvent.clear(name);
    await userEvent.tab();
    expect(getState().projects[p].name).toBe('Keep me');
    expect(name).toHaveValue('Keep me');
  });

  it('creates a document inside the project', async () => {
    const p = await actions.createProject('Novel', '');
    openProject(p);
    await userEvent.click(screen.getByRole('button', { name: 'New document' }));
    await waitFor(() => expect(Object.values(getState().docs)).toHaveLength(1));
    expect(Object.values(getState().docs)[0].projectId).toBe(p);
  });

  it('can take a document back out', async () => {
    const p = await actions.createProject('Novel', '');
    const d = await docWithWords('Chapter', 3, p);
    openProject(p);
    await userEvent.click(screen.getByRole('button', { name: 'Move Chapter to a project' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Out of this project' }));
    await waitFor(() => expect(getState().docs[d].projectId).toBeNull());
  });

  it("won't export an empty project", async () => {
    const p = await actions.createProject('Novel', '');
    openProject(p);
    expect(screen.getByRole('button', { name: /^Export/ })).toBeDisabled();
  });

  it('only offers a zip where browsers can’t write folders', async () => {
    const p = await actions.createProject('Novel', '');
    await docWithWords('Chapter', 3, p);
    openProject(p);
    expect(screen.queryByRole('radio', { name: 'Folder' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export as .zip…' })).toBeEnabled();
  });

  it('offers a folder where browsers can', async () => {
    vi.stubGlobal('showDirectoryPicker', () => {});
    (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = () => {};
    const p = await actions.createProject('Novel', '');
    openProject(p);
    expect(screen.getByRole('radio', { name: 'Folder' })).toBeInTheDocument();
    delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    vi.unstubAllGlobals();
  });

  it('deletes the project but can keep its documents', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const p = await actions.createProject('Novel', '');
    const d = await docWithWords('Chapter', 3, p);
    openProject(p);
    await userEvent.click(screen.getByRole('button', { name: 'Delete project, keep documents' }));
    await waitFor(() => expect(getState().projects[p]).toBeUndefined());
    expect(getState().docs[d].projectId).toBeNull();
  });

  it('deletes the project and its documents, after confirming', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const p = await actions.createProject('Novel', '');
    const d = await docWithWords('Chapter', 3, p);
    openProject(p);
    await userEvent.click(screen.getByRole('button', { name: 'Delete project and documents' }));
    expect(getState().projects[p]).toBeDefined();
    confirm.mockReturnValue(true);
    await userEvent.click(screen.getByRole('button', { name: 'Delete project and documents' }));
    await waitFor(() => expect(getState().docs[d]).toBeUndefined());
    expect(confirm.mock.calls[0][0]).toContain('1 document');
  });
});
