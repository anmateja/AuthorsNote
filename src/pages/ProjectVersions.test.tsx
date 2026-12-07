import 'fake-indexeddb/auto';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Project } from './Project';
import { Write } from './Write';
import { actions, getState } from '../lib/store';
import { todayKey } from '../lib/dates';
import { paragraph, renderAt, resetStore } from '../../test/helpers';

beforeEach(resetStore);
afterEach(() => { vi.restoreAllMocks(); });

const textOf = (id: string) => JSON.stringify(getState().docs[id].content);
const today = () => getState().daily[todayKey()] ?? 0;

async function projectWith(...docs: [string, string][]) {
  const projectId = await actions.createProject('Novel', '');
  const ids: string[] = [];
  for (const [title, text] of docs) ids.push(await actions.createDoc(title, paragraph(text), text.split(' ').length, projectId));
  return { projectId, ids };
}

/** Changes a document the way the editor saves it, crediting the words written. */
function edit(id: string, text: string) {
  const words = text.split(' ').length;
  actions.saveContent(id, paragraph(text), words, words - getState().docs[id].wordCount);
}

const openPage = (projectId: string) => renderAt(
  <Routes>
    <Route path="/projects/:id" element={<Project />} />
    <Route path="/write/:id" element={<Write />} />
  </Routes>,
  `/projects/${projectId}`,
);

const versionList = () => within(screen.getByRole('list', { name: 'Project versions' }));
const toRestore = (label: string) => fireEvent.click(versionList().getByRole('button', { name: `Restore ${label}` }));

async function saveFromPage(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Save project version…' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Save project version' }));
  fireEvent.change(dialog.getByLabelText('Name'), { target: { value: name } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save project version' }));
  await screen.findByText(new RegExp(`as "${name}"`));
}

const restoreDialog = async (label: string) => {
  toRestore(label);
  const dialog = await screen.findByRole('dialog', { name: `Restore "${label}"` });
  await waitFor(() => expect(within(dialog).queryByText('Checking your documents…')).toBeNull());
  return within(dialog);
};

describe('saving a project version', () => {
  it('gives every document a saved version, and lists the project version with its totals', async () => {
    const { projectId, ids } = await projectWith(['One', 'first chapter text'], ['Two', 'second chapter']);
    openPage(projectId);
    await saveFromPage('Draft 1');
    await screen.findByRole('list', { name: 'Project versions' });
    expect(versionList().getByText('Draft 1')).toBeInTheDocument();
    expect(versionList().getByText(/2 documents · 5 words/)).toBeInTheDocument();
    for (const id of ids) {
      expect((await actions.listVersions(id)).map((v) => [v.kind, v.name])).toEqual([['saved', 'Draft 1']]);
    }
  });

  it("doesn't save a document again if a saved version already says the same", async () => {
    const { projectId, ids: [same, changed] } = await projectWith(['Same', 'never changes'], ['Changed', 'will change']);
    const first = await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    edit(changed, 'has now changed a lot');
    const second = await actions.saveProjectVersion(projectId, { name: 'Draft 2', note: '' });
    expect(await actions.listVersions(same)).toHaveLength(1);
    expect(await actions.listVersions(changed)).toHaveLength(2);
    const sameId = getState().docs[same].historyId;
    expect(second.entries.find((e) => e.historyId === sameId)!.versionId).toBe(first.entries.find((e) => e.historyId === sameId)!.versionId);
  });

  it('saves a new version rather than pointing at a recovery point, which could be thinned away', async () => {
    const { projectId, ids: [id] } = await projectWith(['One', 'some words here']);
    await actions.saveVersion(id, { name: 'A point', kind: 'recovery' });
    const version = await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    const listed = await actions.listVersions(id);
    expect(listed.find((v) => v.id === version.entries[0].versionId)!.kind).toBe('saved');
  });

  it("can't be saved for an empty project, and says why", async () => {
    const { projectId } = await projectWith();
    openPage(projectId);
    expect(await screen.findByText(/Add a document first/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save project version…' })).toBeDisabled();
  });

  it("doesn't change today's word count", async () => {
    const { projectId, ids: [id] } = await projectWith(['One', 'some words']);
    edit(id, 'some more words here');
    const before = today();
    await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    expect(today()).toBe(before);
  });

  it('adds nothing to the list if a document fails, and says which', async () => {
    const { projectId, ids: [id] } = await projectWith(['One', 'some words']);
    const real = actions.saveVersion;
    vi.spyOn(actions, 'saveVersion').mockImplementation(async (...args) => {
      if (args[0] === id) throw new Error('no room');
      return real(...args);
    });
    await expect(actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' })).rejects.toThrow('"One" couldn\'t be saved. no room');
    expect(await actions.listProjectVersions(projectId)).toEqual([]);
  });
});

describe('words typed just before leaving the editor', () => {
  it('are in the project version', async () => {
    const { projectId, ids: [id] } = await projectWith(['One', 'some words']);
    const view = renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${id}`);
    await waitFor(() => expect(document.querySelector('.ProseMirror')).toBeTruthy());
    await act(async () => {});
    const editor = (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
    await act(async () => { editor.commands.insertContentAt(editor.state.doc.content.size - 1, ' typed last'); });
    view.unmount();
    const version = await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    const { content } = await actions.readVersion(id, version.entries[0].versionId);
    expect(JSON.stringify(content)).toContain('typed last');
  });
});

describe('the restore preview', () => {
  it('says what would change and changes nothing', async () => {
    const { projectId, ids: [changed, same] } = await projectWith(['Changed', 'old text here'], ['Same', 'stays put']);
    await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    edit(changed, 'much newer text is here now');
    const text = textOf(changed);
    const added = await actions.createDoc('Added', paragraph('since then'), 2, projectId);
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    const dialog = await restoreDialog('Draft 1');

    expect(within(dialog.getByRole('group', { name: 'Will change' })).getByRole('checkbox', { name: /Changed.*6 → 3 words/ })).toBeChecked();
    expect(dialog.getByRole('heading', { name: 'Already the same' }).parentElement).toHaveTextContent('Same');
    expect(dialog.getByRole('heading', { name: /Not in this version/ }).parentElement).toHaveTextContent('Added');
    expect(dialog.getByRole('button', { name: 'Restore 1 document' })).toBeEnabled();

    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(textOf(changed)).toBe(text);
    expect(getState().docs[added]).toBeTruthy();
    expect((await actions.listVersions(same))).toHaveLength(1);
    expect(await actions.listProjectVersions(projectId)).toHaveLength(1);
  });

  it('says so when nothing would change, and offers nothing to restore', async () => {
    const { projectId } = await projectWith(['One', 'some words']);
    await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    const dialog = await restoreDialog('Draft 1');
    expect(dialog.getByText('Your documents already match this version.')).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: /^Restore / })).toBeNull();
  });

  it('closes on Escape', async () => {
    const { projectId } = await projectWith(['One', 'some words']);
    await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    await restoreDialog('Draft 1');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('restoring', () => {
  async function changedProject() {
    const made = await projectWith(['One', 'the first old text'], ['Two', 'the second old text']);
    await actions.saveProjectVersion(made.projectId, { name: 'Draft 1', note: '' });
    edit(made.ids[0], 'the first text after a long rewrite');
    edit(made.ids[1], 'the second text after a long rewrite');
    return made;
  }

  it("puts the text and word counts back, leaving today's count and each document's log alone", async () => {
    const { projectId, ids: [one, two] } = await changedProject();
    const counted = today();
    const log = JSON.stringify(getState().docLog);
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    const dialog = await restoreDialog('Draft 1');
    fireEvent.click(dialog.getByRole('button', { name: 'Restore 2 documents' }));
    await screen.findByText(/Restored 2 documents from "Draft 1". Today's word count hasn't changed./);

    expect(textOf(one)).toContain('the first old text');
    expect(textOf(two)).toContain('the second old text');
    expect(getState().docs[one].wordCount).toBe(4);
    expect(today()).toBe(counted);
    expect(JSON.stringify(getState().docLog)).toBe(log);
  });

  it('leaves out a document the writer unticks', async () => {
    const { projectId, ids: [one, two] } = await changedProject();
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    const dialog = await restoreDialog('Draft 1');
    fireEvent.click(dialog.getByRole('checkbox', { name: /Two/ }));
    fireEvent.click(dialog.getByRole('button', { name: 'Restore 1 document' }));
    await screen.findByText(/Restored 1 document from/);
    expect(textOf(one)).toContain('the first old text');
    expect(textOf(two)).toContain('after a long rewrite');
    expect(await actions.listVersions(two)).toHaveLength(1);
  });

  it("can't start with everything unticked", async () => {
    const { projectId } = await changedProject();
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    const dialog = await restoreDialog('Draft 1');
    fireEvent.click(dialog.getByRole('checkbox', { name: /One/ }));
    fireEvent.click(dialog.getByRole('checkbox', { name: /Two/ }));
    expect(dialog.getByRole('button', { name: 'Restore 0 documents' })).toBeDisabled();
  });

  it('can be undone in one step, word counts and all', async () => {
    const { projectId, ids: [one, two] } = await changedProject();
    const counted = today();
    const [textOne, textTwo] = [textOf(one), textOf(two)];
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    const dialog = await restoreDialog('Draft 1');
    fireEvent.click(dialog.getByRole('button', { name: 'Restore 2 documents' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo this restore' }));
    await screen.findByText(/Put 2 documents back as they were/);

    expect(textOf(one)).toBe(textOne);
    expect(textOf(two)).toBe(textTwo);
    expect(getState().docs[one].wordCount).toBe(7);
    expect(today()).toBe(counted);
  });

  it('keeps what was there as a version, even without the undo button', async () => {
    const { projectId, ids: [one] } = await changedProject();
    const version = (await actions.listProjectVersions(projectId))[0];
    await actions.restoreProjectVersion(projectId, version.id, [getState().docs[one].historyId!]);
    const [latest] = await actions.listProjectVersions(projectId);
    expect(latest.name).toBe('Before restoring "Draft 1"');
    expect(latest.beforeRestore).toBe(true);
    const saved = (await actions.listVersions(one)).find((v) => v.name === 'Before restoring "Draft 1"')!;
    expect(JSON.stringify((await actions.readVersion(one, saved.id)).content)).toContain('after a long rewrite');
  });

  it('changes nothing if what is there now cannot be kept first', async () => {
    const { projectId, ids: [one, two] } = await changedProject();
    const [textOne, textTwo] = [textOf(one), textOf(two)];
    const version = (await actions.listProjectVersions(projectId))[0];
    vi.spyOn(actions, 'saveVersion').mockRejectedValue(new Error('no room'));
    await expect(actions.restoreProjectVersion(projectId, version.id, version.entries.map((e) => e.historyId))).rejects.toThrow('no room');
    expect(textOf(one)).toBe(textOne);
    expect(textOf(two)).toBe(textTwo);
  });

  it('earns only the words typed afterwards, when the document is next opened', async () => {
    const { projectId, ids: [one] } = await changedProject();
    const version = (await actions.listProjectVersions(projectId))[0];
    await actions.restoreProjectVersion(projectId, version.id, [getState().docs[one].historyId!]);
    const counted = today();
    renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${one}`);
    await waitFor(() => expect(document.querySelector('.ProseMirror')).toBeTruthy());
    await act(async () => {});
    const editor = (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
    expect(editor.getText()).toContain('the first old text');
    await act(async () => { editor.commands.insertContentAt(editor.state.doc.content.size - 1, ' two more'); });
    await waitFor(() => expect(today()).toBe(counted + 2));
    expect(getState().docs[one].wordCount).toBe(6);
  });

  it('restores a document that has left the project where it now is', async () => {
    const { projectId, ids: [one] } = await changedProject();
    await actions.moveDocToProject(one, null);
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    const dialog = await restoreDialog('Draft 1');
    expect(dialog.getByRole('checkbox', { name: /One.*Now outside this project/ })).toBeChecked();
    fireEvent.click(dialog.getByRole('button', { name: 'Restore 2 documents' }));
    await screen.findByText(/Restored 2 documents/);
    expect(textOf(one)).toContain('the first old text');
    expect(getState().docs[one].projectId ?? null).toBeNull();
  });

  it('follows a renamed document', async () => {
    const { projectId, ids: [one] } = await changedProject();
    actions.renameDoc(one, 'A new title');
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    const dialog = await restoreDialog('Draft 1');
    expect(dialog.getByRole('checkbox', { name: /A new title/ })).toBeChecked();
    fireEvent.click(dialog.getByRole('button', { name: 'Restore 2 documents' }));
    await screen.findByText(/Restored 2 documents/);
    expect(getState().docs[one].title).toBe('A new title');
    expect(textOf(one)).toContain('the first old text');
  });

  it("leaves an unusable version out and says why, without stopping the others", async () => {
    const { projectId, ids: [one, two] } = await changedProject();
    const version = (await actions.listProjectVersions(projectId))[0];
    const historyId = getState().docs[one].historyId;
    await actions.deleteVersion(one, version.entries.find((e) => e.historyId === historyId)!.versionId);
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    const dialog = await restoreDialog('Draft 1');
    expect(dialog.getByRole('heading', { name: "Can't be restored" }).parentElement).toHaveTextContent(/One.*The version it used has been deleted/);
    fireEvent.click(dialog.getByRole('button', { name: 'Restore 1 document' }));
    await screen.findByText(/Restored 1 document/);
    expect(textOf(one)).toContain('after a long rewrite');
    expect(textOf(two)).toContain('the second old text');
  });

  it("won't put text into a document that the editor couldn't show", async () => {
    const { projectId, ids: [one] } = await projectWith(['One', 'good text']);
    await actions.saveVersion(one, { name: 'Bad', content: { type: 'doc', content: [{ type: 'nonsense' }] } });
    const version = await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    expect(version.entries[0].versionId).toBeTruthy();
    const bad = (await actions.listVersions(one)).find((v) => v.name === 'Bad')!;
    const historyId = getState().docs[one].historyId!;
    const pointing = { ...version, entries: [{ historyId, versionId: bad.id, title: 'One', wordCount: 2 }] };
    await actions.updateProjectVersion(projectId, pointing, { name: 'Draft 1', note: '' });
    edit(one, 'much later text');
    const plan = await actions.previewProjectRestore(projectId, version.id);
    expect(plan).toEqual([expect.objectContaining({ kind: 'lost', reason: "This version can't be read." })]);
  });
});

describe('deleting a document that a project version includes', () => {
  async function withDeletedChapter() {
    const made = await projectWith(['Stays', 'this one stays'], ['Cut', 'this chapter gets cut later']);
    await actions.saveProjectVersion(made.projectId, { name: 'Draft 1', note: '' });
    await actions.deleteDoc(made.ids[1]);
    return made;
  }

  it('can bring it back as a document, with no word credit', async () => {
    const { projectId } = await withDeletedChapter();
    const counted = today();
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    const dialog = await restoreDialog('Draft 1');
    expect(dialog.getByRole('checkbox', { name: /Cut.*Deleted since. Comes back as a new document, 5 words/ })).toBeChecked();
    fireEvent.click(dialog.getByRole('button', { name: 'Restore 1 document' }));
    await screen.findByText(/Restored 1 document/);

    const back = Object.values(getState().docs).find((d) => d.title === 'Cut')!;
    expect(back.projectId).toBe(projectId);
    expect(back.wordCount).toBe(5);
    expect(JSON.stringify(back.content)).toContain('this chapter gets cut later');
    expect(today()).toBe(counted);
  });

  it('still finds its way there once brought back, and can be restored again', async () => {
    const { projectId } = await withDeletedChapter();
    const [version] = await actions.listProjectVersions(projectId);
    const historyId = version.entries.find((e) => e.title === 'Cut')!.historyId;
    await actions.restoreProjectVersion(projectId, version.id, [historyId]);
    const back = Object.values(getState().docs).find((d) => d.title === 'Cut')!;
    expect(await actions.previewProjectRestore(projectId, version.id)).toContainEqual(expect.objectContaining({ kind: 'same', docId: back.id }));
    edit(back.id, 'it was changed after coming back');
    const plan = await actions.previewProjectRestore(projectId, version.id);
    expect(plan).toContainEqual(expect.objectContaining({ kind: 'change', docId: back.id, to: 5 }));
  });

  it("keeps it for another project's version when a whole project goes", async () => {
    const first = await projectWith(['Moved', 'moved between the projects']);
    await actions.saveProjectVersion(first.projectId, { name: 'Draft 1', note: '' });
    const other = await actions.createProject('Other', '');
    await actions.moveDocToProject(first.ids[0], other);
    await actions.deleteProject(other, { keepDocs: false });
    const [version] = await actions.listProjectVersions(first.projectId);
    expect(await actions.previewProjectRestore(first.projectId, version.id))
      .toEqual([expect.objectContaining({ kind: 'bringBack', title: 'Moved' })]);
  });

  it('lets the copy go with the last project version that needed it', async () => {
    const { projectId } = await withDeletedChapter();
    const [version] = await actions.listProjectVersions(projectId);
    const second = await actions.saveProjectVersion(projectId, { name: 'Draft 2', note: '' });
    await actions.updateProjectVersion(projectId, { ...second, entries: version.entries }, { name: 'Draft 2', note: '' });
    await actions.deleteProjectVersion(projectId, version.id);
    expect(await actions.previewProjectRestore(projectId, second.id)).toContainEqual(expect.objectContaining({ kind: 'bringBack' }));
    await actions.deleteProjectVersion(projectId, second.id);
    const again = await actions.saveProjectVersion(projectId, { name: 'Draft 3', note: '' });
    await actions.updateProjectVersion(projectId, { ...again, entries: version.entries }, { name: 'Draft 3', note: '' });
    expect(await actions.previewProjectRestore(projectId, again.id)).toContainEqual(expect.objectContaining({ kind: 'lost', title: 'Cut' }));
  });
});

describe('managing project versions', () => {
  it('renames one without touching the versions it points at', async () => {
    const { projectId, ids: [id] } = await projectWith(['One', 'some words']);
    await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    fireEvent.click(versionList().getByRole('button', { name: 'Rename Draft 1' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Rename project version' }));
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Finished' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await screen.findByText('Finished');
    expect((await actions.listVersions(id))[0].name).toBe('Draft 1');
  });

  it('deletes one after asking, leaving the documents and their versions', async () => {
    const { projectId, ids: [id] } = await projectWith(['One', 'some words']);
    await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    const asked = vi.spyOn(window, 'confirm').mockReturnValue(true);
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    fireEvent.click(versionList().getByRole('button', { name: 'Delete Draft 1' }));
    await screen.findByText('No project versions yet.');
    expect(asked).toHaveBeenCalledOnce();
    expect(await actions.listVersions(id)).toHaveLength(1);
  });

  it('keeps it when the writer says no', async () => {
    const { projectId } = await projectWith(['One', 'some words']);
    await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    openPage(projectId);
    await screen.findByRole('list', { name: 'Project versions' });
    fireEvent.click(versionList().getByRole('button', { name: 'Delete Draft 1' }));
    expect(await actions.listProjectVersions(projectId)).toHaveLength(1);
  });

  it("names the project versions using a document's version, for the warning before deleting it", async () => {
    const { projectId, ids: [id] } = await projectWith(['One', 'some words']);
    const version = await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    expect(await actions.projectVersionsUsing(version.entries[0].versionId)).toEqual(['Draft 1']);
    const other = await actions.saveVersion(id, { name: 'Unused' });
    expect(await actions.projectVersionsUsing(other!.id)).toEqual([]);
  });

  it('warns about that in the Versions panel', async () => {
    const { projectId, ids: [id] } = await projectWith(['One', 'some words']);
    await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    const asked = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${id}`);
    await waitFor(() => expect(document.querySelector('.ProseMirror')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Versions/ }));
    const panel = within(await screen.findByRole('complementary', { name: 'Versions' }));
    fireEvent.click(await panel.findByRole('button', { name: 'Delete Draft 1' }));
    await waitFor(() => expect(asked).toHaveBeenCalledOnce());
    expect(asked.mock.calls[0][0]).toMatch(/The project version "Draft 1" uses it, so restoring that couldn't include this document/);
    expect((await actions.listVersions(id)).filter((v) => v.kind === 'saved')).toHaveLength(1);
  });

  it('removes them with the project', async () => {
    const { projectId } = await projectWith(['One', 'some words']);
    await actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    await actions.deleteProject(projectId, { keepDocs: true });
    const left = await new Promise<{ projectId: string; deletedAt?: number }[]>((resolve, reject) => {
      const open = indexedDB.open('authorsnote-versions');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const request = open.result.transaction('projectVersions').objectStore('projectVersions').getAll();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => { open.result.close(); resolve(request.result); };
      };
    });
    expect(left.filter((v) => v.projectId === projectId && v.deletedAt === undefined)).toEqual([]);
  });
});
