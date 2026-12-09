// The real store (src/lib/store.ts) running on the real file code (electron/files.mjs),
// connected the way the desktop app connects them, but without launching Electron.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteKeptCopy, readKeptCopy, readProjectHistoryIndex, setAsideProjectHistory, writeKeptCopy, writeProjectHistoryIndex, PROJECT_HISTORY_DIR,
  assertDocPath, copyHistoryDir, createDocFile, createProjectDir, deleteVersionSnapshot, dissolveProjectDir, historyDir,
  moveDocFile, readHistoryIndex, readProjectDir, readVersionSnapshot, renameDocFile, renameProjectDir, setAsideHistory,
  writeAtomic, writeHistoryIndex, writeProjectFile, writeVersionSnapshot,
} from '../../electron/files.mjs';

let dir;
let store;

const onDisk = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const textIn = (file) => JSON.stringify(onDisk(file).content);
const paragraph = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-store-'));
  window.desktop = {
    defaultDocsDir: async () => dir,
    exists: async (p) => fs.existsSync(p),
    readDoc: async (p) => fs.readFileSync(p, 'utf8'),
    writeDoc: async (p, data) => { assertDocPath(p); await writeAtomic(p, data); },
    createDoc: createDocFile,
    renameDoc: renameDocFile,
    moveDoc: moveDocFile,
    createProject: createProjectDir,
    readProject: readProjectDir,
    writeProject: writeProjectFile,
    renameProject: renameProjectDir,
    dissolveProject: dissolveProjectDir,
    historyReadIndex: readHistoryIndex,
    historyWriteIndex: writeHistoryIndex,
    historyReadSnapshot: readVersionSnapshot,
    historyWriteSnapshot: writeVersionSnapshot,
    historyDeleteSnapshot: deleteVersionSnapshot,
    historySetAside: setAsideHistory,
    historyCopy: copyHistoryDir,
    projectHistoryReadIndex: readProjectHistoryIndex,
    projectHistoryWriteIndex: writeProjectHistoryIndex,
    projectHistoryReadCopy: readKeptCopy,
    projectHistoryWriteCopy: writeKeptCopy,
    projectHistoryDeleteCopy: deleteKeptCopy,
    projectHistorySetAside: setAsideProjectHistory,
    setTheme: async () => {},
    setSpellLanguage: vi.fn(async () => {}),
  };
  vi.resetModules();
  store = await import('../../src/lib/store');
});

afterEach(async () => {
  await store.saveEverything();
  delete window.desktop;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('saving two new documents', () => {
  it('created at the same moment (a double-click on New), they get separate files', async () => {
    const [a, b] = await Promise.all([store.actions.createDoc(), store.actions.createDoc()]);
    const docs = store.getState().docs;
    expect(docs[a].filePath).not.toBe(docs[b].filePath);
    expect(fs.readdirSync(dir).sort()).toEqual(['Untitled document (2).nwd', 'Untitled document.nwd']);
  });

  it("saving each keeps its own text, even with the same default name", async () => {
    const [a, b] = await Promise.all([store.actions.createDoc(), store.actions.createDoc()]);
    store.actions.saveContent(a, paragraph('the first document'), 3, 3);
    store.actions.saveContent(b, paragraph('the second document'), 3, 3);
    await store.saveEverything();
    const docs = store.getState().docs;
    expect(textIn(docs[a].filePath)).toContain('the first document');
    expect(textIn(docs[b].filePath)).toContain('the second document');
  });

  it('created one after the other, the second never replaces the first', async () => {
    const a = await store.actions.createDoc();
    store.actions.saveContent(a, paragraph('written first'), 2, 2);
    await store.saveEverything();
    const b = await store.actions.createDoc();
    store.actions.saveContent(b, paragraph('written second'), 2, 2);
    await store.saveEverything();
    const docs = store.getState().docs;
    expect(textIn(docs[a].filePath)).toContain('written first');
    expect(textIn(docs[b].filePath)).toContain('written second');
  });

  it('renaming both to the same title keeps both files', async () => {
    const [a, b] = await Promise.all([store.actions.createDoc(), store.actions.createDoc()]);
    store.actions.saveContent(a, paragraph('from a'), 2, 2);
    store.actions.saveContent(b, paragraph('from b'), 2, 2);
    store.actions.renameDoc(a, 'Chapter');
    store.actions.renameDoc(b, 'Chapter');
    await store.saveEverything();
    const docs = store.getState().docs;
    expect(fs.readdirSync(dir).sort()).toEqual(['Chapter (2).nwd', 'Chapter.nwd']);
    expect(textIn(docs[a].filePath)).toContain('from a');
    expect(textIn(docs[b].filePath)).toContain('from b');
  });

  it('a save straight after a rename goes to the renamed file', async () => {
    const a = await store.actions.createDoc();
    store.actions.renameDoc(a, 'New name');
    store.actions.saveContent(a, paragraph('after the rename'), 3, 3);
    await store.saveEverything();
    expect(fs.readdirSync(dir)).toEqual(['New name.nwd']);
    expect(textIn(path.join(dir, 'New name.nwd'))).toContain('after the rename');
  });
});

describe('projects on disk', () => {
  it('a document made in a project is saved in its folder', async () => {
    const p = await store.actions.createProject('Novel', 'desc');
    const id = await store.actions.createDoc(undefined, undefined, undefined, p);
    expect(path.dirname(store.getState().docs[id].filePath)).toBe(path.join(dir, 'Novel'));
  });

  it('two documents created in a project at once stay separate', async () => {
    const p = await store.actions.createProject('Novel', '');
    const [a, b] = await Promise.all([
      store.actions.createDoc(undefined, undefined, undefined, p),
      store.actions.createDoc(undefined, undefined, undefined, p),
    ]);
    expect(store.getState().docs[a].filePath).not.toBe(store.getState().docs[b].filePath);
  });

  it('moving a document moves its file, and pending text goes with it', async () => {
    const p = await store.actions.createProject('Novel', '');
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('latest words'), 2, 2);
    await store.actions.moveDocToProject(id, p);
    await store.saveEverything();
    const file = store.getState().docs[id].filePath;
    expect(path.dirname(file)).toBe(path.join(dir, 'Novel'));
    expect(textIn(file)).toContain('latest words');
    expect(fs.existsSync(path.join(dir, 'Untitled document.nwd'))).toBe(false);
  });

  it('renaming a project updates its documents, and saves go to the new folder', async () => {
    const p = await store.actions.createProject('Old', '');
    const id = await store.actions.createDoc(undefined, undefined, undefined, p);
    store.actions.updateProject(p, { name: 'New' });
    store.actions.saveContent(id, paragraph('after the rename'), 3, 3);
    await store.saveEverything();
    expect(fs.existsSync(path.join(dir, 'Old'))).toBe(false);
    expect(store.getState().docs[id].filePath).toBe(path.join(dir, 'New', 'Untitled document.nwd'));
    expect(textIn(store.getState().docs[id].filePath)).toContain('after the rename');
  });

  it('deleting a project but keeping its documents moves them out', async () => {
    const p = await store.actions.createProject('Novel', '');
    const id = await store.actions.createDoc(undefined, undefined, undefined, p);
    await store.actions.deleteProject(p, { keepDocs: true });
    expect(store.getState().docs[id].filePath).toBe(path.join(dir, 'Untitled document.nwd'));
    expect(store.getState().docs[id].projectId).toBeNull();
    expect(fs.existsSync(path.join(dir, 'Novel'))).toBe(false);
  });
});

describe('version history', () => {
  const save = async (id, text) => {
    store.actions.saveContent(id, paragraph(text), text.split(' ').length, 0);
    await store.saveEverything();
  };
  const version = (id, name, extra = {}) => store.actions.saveVersion(id, { name, ...extra });
  const names = async (id) => (await store.actions.listVersions(id)).map((v) => v.name);
  const pathOf = (id) => store.getState().docs[id].filePath;

  it('ties the file to its history when the first version is saved', async () => {
    const id = await store.actions.createDoc('Chapter');
    expect(onDisk(pathOf(id)).historyId).toBeUndefined();
    await save(id, 'one two');
    await version(id, 'First');
    await store.saveEverything();

    const historyId = onDisk(pathOf(id)).historyId;
    expect(historyId).toBeTruthy();
    const index = JSON.parse(fs.readFileSync(path.join(historyDir(pathOf(id)), 'index.json'), 'utf8'));
    expect(index).toMatchObject({ format: 'authorsnote-history', schemaVersion: 1, historyId });
    expect(await names(id)).toEqual(['First']);
  });

  it('holds the text as it was, even after later saves', async () => {
    const id = await store.actions.createDoc('Chapter');
    await save(id, 'the first words');
    const first = await version(id, 'First');
    await save(id, 'the second words');
    expect(JSON.stringify((await store.actions.readVersion(id, first.id)).content)).toContain('the first words');
    expect(textIn(pathOf(id))).toContain('the second words');
  });

  it('keeps the old versions when a new one is added', async () => {
    const id = await store.actions.createDoc('Chapter');
    await save(id, 'a');
    await version(id, 'One');
    const before = fs.readdirSync(historyDir(pathOf(id))).filter((f) => f.endsWith('.gz'));
    const stamp = before.map((f) => fs.statSync(path.join(historyDir(pathOf(id)), f)).mtimeMs);
    await save(id, 'b');
    await version(id, 'Two');
    expect(before.map((f) => fs.statSync(path.join(historyDir(pathOf(id)), f)).mtimeMs)).toEqual(stamp);
    expect(await names(id)).toHaveLength(2);
  });

  it('follows the document through renames, project moves and back', async () => {
    const id = await store.actions.createDoc('Chapter');
    await save(id, 'text');
    await version(id, 'Kept');

    store.actions.renameDoc(id, 'Renamed');
    await store.saveEverything();
    expect(path.basename(pathOf(id))).toBe('Renamed.nwd');
    expect(await names(id)).toEqual(['Kept']);

    const projectId = await store.actions.createProject('Novel', '');
    await store.actions.moveDocToProject(id, projectId);
    expect(fs.existsSync(historyDir(pathOf(id)))).toBe(true);
    expect(await names(id)).toEqual(['Kept']);

    store.actions.updateProject(projectId, { name: 'Saga' });
    await store.saveEverything();
    expect(await names(id)).toEqual(['Kept']);

    await store.actions.moveDocToProject(id, null);
    expect(await names(id)).toEqual(['Kept']);
    expect(store.getState().storageError).toBeNull();
  });

  it('stays with the document when the project around it is dissolved', async () => {
    const projectId = await store.actions.createProject('Novel', '');
    const id = await store.actions.createDoc('Chapter', undefined, undefined, projectId);
    await save(id, 'text');
    await version(id, 'Kept');
    await store.actions.deleteProject(projectId, { keepDocs: true });
    expect(await names(id)).toEqual(['Kept']);
    expect(fs.existsSync(path.join(dir, 'Novel'))).toBe(false);
  });

  it('survives a rename racing a save of a version', async () => {
    const id = await store.actions.createDoc('Chapter');
    await save(id, 'text');
    const saving = version(id, 'During a rename');
    store.actions.renameDoc(id, 'Renamed');
    const also = version(id, 'After a rename');
    await Promise.all([saving, also]);
    await store.saveEverything();
    expect(path.basename(pathOf(id))).toBe('Renamed.nwd');
    expect((await names(id)).sort()).toEqual(['After a rename', 'During a rename']);
    expect(fs.readdirSync(dir).sort()).toEqual(['Renamed.nwd', 'Renamed.nwd.history']);
  });

  it('is finished before the window may close', async () => {
    const id = await store.actions.createDoc('Chapter');
    await save(id, 'text');
    void version(id, 'Last moment');
    await store.saveEverything();
    expect(await readHistoryIndex(pathOf(id))).toContain('Last moment');
  });

  it("isn't shown for a new document that reuses the name of one deleted outside the app", async () => {
    const id = await store.actions.createDoc('Chapter');
    await save(id, 'old');
    await version(id, 'Not yours');
    const file = pathOf(id);
    await store.actions.removeFromList(id);
    fs.rmSync(file); // the history folder stays behind

    const again = await store.actions.createDoc('Chapter');
    expect(pathOf(again)).toBe(file);
    expect(await names(again)).toEqual([]);

    await save(again, 'new');
    await version(again, 'Mine');
    expect(await names(again)).toEqual(['Mine']);
    const aside = fs.readdirSync(dir).find((f) => f.includes('.history.old-'));
    expect(fs.readFileSync(path.join(dir, aside, 'index.json'), 'utf8')).toContain('Not yours');
  });

  it('comes back when a document is opened again from its file', async () => {
    const id = await store.actions.createDoc('Chapter');
    await save(id, 'text');
    await version(id, 'Still here');
    await store.saveEverything();
    const file = pathOf(id);
    await store.actions.removeFromList(id);
    const [again] = await store.actions.openPaths([file]);
    expect(await names(again)).toEqual(['Still here']);
  });

  it("leaves the document saving normally when versions can't be written", async () => {
    const id = await store.actions.createDoc('Chapter');
    await save(id, 'first');
    window.desktop.historyWriteSnapshot = async () => { throw new Error('Disk full'); };
    await expect(version(id, 'Fails')).rejects.toThrow('Disk full');
    await save(id, 'still saving');
    expect(textIn(pathOf(id))).toContain('still saving');
    expect(store.getState().storageError).toBeNull();
    expect(await names(id)).toEqual([]);
  });

  it('skips a recovery point that matches the latest version, but never a saved one', async () => {
    const id = await store.actions.createDoc('Chapter');
    await save(id, 'text');
    await version(id, 'Saved');
    expect(await version(id, 'Recovery', { kind: 'recovery' })).toBeNull();
    expect(await version(id, 'Saved again')).not.toBeNull();
    await save(id, 'changed');
    expect(await version(id, 'Recovery', { kind: 'recovery' })).not.toBeNull();
    expect(await names(id)).toHaveLength(3);
  });

  it('warns when the history had to stay behind in a move', async () => {
    const id = await store.actions.createDoc('Chapter');
    await save(id, 'text');
    await version(id, 'Kept');
    await store.saveEverything();
    const oldPath = pathOf(id);
    const left = historyDir(oldPath);
    // A move where the history can't go along: the document moves, and the folder doesn't.
    window.desktop.moveDoc = async (file, dest) => {
      const target = path.join(dest, path.basename(file));
      fs.mkdirSync(dest, { recursive: true });
      fs.renameSync(file, target);
      return target;
    };
    const projectId = await store.actions.createProject('Novel', '');
    await store.actions.moveDocToProject(id, projectId);
    expect(fs.existsSync(pathOf(id))).toBe(true);
    expect(store.getState().storageError).toContain(left);
  });
});

describe('project versions on real files', () => {
  const setUp = async () => {
    const projectId = await store.actions.createProject('Novel', '');
    const docId = await store.actions.createDoc('Chapter', paragraph('the old words'), 3, projectId);
    await store.saveEverything();
    return { projectId, docId, folder: store.getState().projects[projectId].dirPath };
  };

  it('keeps its record in the project folder, and restores the file', async () => {
    const { projectId, docId, folder } = await setUp();
    const version = await store.actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    expect(fs.readdirSync(path.join(folder, PROJECT_HISTORY_DIR))).toEqual(['index.json']);
    store.actions.saveContent(docId, paragraph('the new words go here'), 5, 2);
    await store.saveEverything();
    await store.actions.restoreProjectVersion(projectId, version.id, version.entries.map((e) => e.historyId));
    await store.saveEverything();
    const file = store.getState().docs[docId].filePath;
    expect(textIn(file)).toContain('the old words');
    expect(onDisk(file).wordCount).toBe(3);
  });

  it('still finds them after the project is renamed', async () => {
    const { projectId, docId } = await setUp();
    const version = await store.actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    store.actions.updateProject(projectId, { name: 'Saga' });
    await store.saveEverything();
    expect((await store.actions.listProjectVersions(projectId)).map((v) => v.id)).toEqual([version.id]);
    store.actions.saveContent(docId, paragraph('the new words go here'), 5, 2);
    await store.saveEverything();
    expect(await store.actions.previewProjectRestore(projectId, version.id)).toEqual([expect.objectContaining({ kind: 'change', title: 'Chapter' })]);
  });

  it('copies out a deleted document, then brings it back as a file', async () => {
    const { projectId, docId, folder } = await setUp();
    const version = await store.actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    window.desktop.trashDoc = async (p) => {
      fs.rmSync(p);
      fs.rmSync(`${p}.history`, { recursive: true, force: true });
    };
    await store.actions.deleteDoc(docId);
    expect(fs.existsSync(path.join(folder, 'Chapter.nwd'))).toBe(false);
    expect(fs.existsSync(path.join(folder, PROJECT_HISTORY_DIR, `${version.entries[0].versionId}.json.gz`))).toBe(true);
    await store.actions.restoreProjectVersion(projectId, version.id, version.entries.map((e) => e.historyId));
    await store.saveEverything();
    const file = path.join(folder, 'Chapter.nwd');
    expect(textIn(file)).toContain('the old words');
    expect(onDisk(file).historyId).toBe(version.entries[0].historyId);
  });

  it('goes on deleting the document even if its version cannot be copied', async () => {
    const { projectId, docId } = await setUp();
    await store.actions.saveProjectVersion(projectId, { name: 'Draft 1', note: '' });
    window.desktop.trashDoc = async (p) => { fs.rmSync(p); };
    window.desktop.projectHistoryWriteCopy = async () => { throw new Error('disk full'); };
    await store.actions.deleteDoc(docId);
    expect(store.getState().docs[docId]).toBeUndefined();
    expect(store.getState().storageError).toMatch(/may not be able to bring it back: disk full/);
  });
});

describe('recovery points on real files', () => {
  const paragraphDoc = (id, text) => store.actions.saveContent(id, paragraph(text), text.split(' ').length, 0);
  const pathOf = (id) => store.getState().docs[id].filePath;

  it('makes room when the disk is full, keeping the saved versions', async () => {
    const id = await store.actions.createDoc('Chapter');
    paragraphDoc(id, 'saved text');
    await store.actions.saveVersion(id, { name: 'Saved' });
    paragraphDoc(id, 'first point');
    await store.actions.saveRecoveryPoint(id, 'Old point');
    paragraphDoc(id, 'second point');

    const write = window.desktop.historyWriteSnapshot;
    let refused = false;
    window.desktop.historyWriteSnapshot = async (...args) => {
      if (!refused) {
        refused = true;
        throw new Error('ENOSPC: no space left on device');
      }
      return write(...args);
    };
    await store.actions.saveRecoveryPoint(id, 'New point');
    expect((await store.actions.listVersions(id)).map((v) => v.name)).toEqual(['New point', 'Saved']);
    expect(store.getState().storageError).toBeNull();
    const removed = fs.readdirSync(historyDir(pathOf(id))).filter((f) => f.endsWith('.gz'));
    expect(removed).toHaveLength(2);
  });

  it('keeps what the editor had at that moment, even if the document moves on before it runs', async () => {
    const id = await store.actions.createDoc('Chapter');
    paragraphDoc(id, 'before replacing');
    const saving = store.actions.saveRecoveryPoint(id, 'Before Replace all');
    paragraphDoc(id, 'after replacing');
    const point = await saving;
    expect(JSON.stringify((await store.actions.readVersion(id, point.id)).content)).toContain('before replacing');
  });

  it('counts and clears across documents, wherever they are', async () => {
    const projectId = await store.actions.createProject('Novel', '');
    const a = await store.actions.createDoc('In a project', undefined, undefined, projectId);
    const b = await store.actions.createDoc('Loose');
    paragraphDoc(a, 'one');
    paragraphDoc(b, 'two');
    await store.actions.saveVersion(a, { name: 'Saved' });
    await store.actions.saveRecoveryPoint(b, 'Point');
    expect(await store.actions.versionHistoryUsage()).toMatchObject({ saved: 1, recovery: 1 });
    await store.actions.clearRecoveryPoints();
    expect(await store.actions.versionHistoryUsage()).toMatchObject({ saved: 1, recovery: 0 });
    expect(fs.readdirSync(historyDir(pathOf(b))).filter((f) => f.endsWith('.gz'))).toEqual([]);
  });
});

describe('a file this copy of the app cannot read', () => {
  /** A document in the list, whose file has just been replaced as `file`. Then the app starts. */
  async function restartWith(makeFile) {
    const id = await store.actions.createDoc('Chapter', paragraph('old'));
    await store.saveEverything();
    const { filePath } = store.getState().docs[id];
    const raw = makeFile(onDisk(filePath));
    fs.writeFileSync(filePath, raw);
    vi.resetModules();
    store = await import('../../src/lib/store');
    await vi.waitFor(() => expect(store.getState().docs[id].status).not.toBe('loading'));
    return { id, filePath, raw };
  }

  it('from a newer version is marked unreadable, not missing, and never written to', async () => {
    const { id, filePath, raw } = await restartWith((doc) => JSON.stringify({ ...doc, version: 2 }));
    const doc = store.getState().docs[id];
    expect(doc.status).toBe('missing');
    expect(doc.unreadable).toMatch(/newer/);
    store.actions.setSceneMarker(id, '***');
    await store.saveEverything();
    expect(fs.readFileSync(filePath, 'utf8')).toBe(raw);
  });

  it('that is damaged is marked unreadable, and left as it is', async () => {
    const { id, filePath, raw } = await restartWith(() => '{ "format": "nanowriter", "content": ');
    expect(store.getState().docs[id].unreadable).toBeTruthy();
    expect(fs.readFileSync(filePath, 'utf8')).toBe(raw);
  });

  it('that has gone is still just missing', async () => {
    const id = await store.actions.createDoc('Chapter', paragraph('old'));
    await store.saveEverything();
    fs.rmSync(store.getState().docs[id].filePath);
    vi.resetModules();
    store = await import('../../src/lib/store');
    await vi.waitFor(() => expect(store.getState().docs[id].status).toBe('missing'));
    expect(store.getState().docs[id].unreadable).toBeUndefined();
  });

  it('can be tried again, once it can be read', async () => {
    const { id, filePath } = await restartWith((doc) => JSON.stringify({ ...doc, version: 2 }));
    await expect(store.actions.reopenDoc(id)).rejects.toThrow(/newer/);
    expect(store.getState().docs[id].status).toBe('missing');
    fs.writeFileSync(filePath, JSON.stringify({ ...onDisk(filePath), version: 1 }));
    await store.actions.reopenDoc(id);
    expect(store.getState().docs[id].status).toBe('ready');
    expect(store.getState().docs[id].unreadable).toBeUndefined();
  });

  it("isn't added to the list when it's opened", async () => {
    const file = path.join(dir, 'Future.nwd');
    fs.writeFileSync(file, JSON.stringify({ format: 'nanowriter', version: 2, title: 'Future', content: paragraph('x') }));
    await expect(store.actions.openPaths([file])).rejects.toThrow(/newer/);
    expect(Object.values(store.getState().docs).some((d) => d.title === 'Future')).toBe(false);
  });

  it("a project from a newer version isn't opened", async () => {
    const folder = path.join(dir, 'Future project');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'project.json'), JSON.stringify({ format: 'nanowriter-project', version: 2, id: 'p', name: 'Future' }));
    window.desktop.pickFolder = async () => folder;
    await expect(store.actions.openProjectFolder()).rejects.toThrow(/newer/);
    expect(store.getState().projects.p).toBeUndefined();
  });
});

describe('a save that fails', () => {
  const failWrites = (error = 'disk full') => vi.spyOn(window.desktop, 'writeDoc').mockRejectedValue(new Error(error));

  it('says saving until the file is written, then saved', async () => {
    const id = await store.actions.createDoc('Chapter');
    store.actions.saveContent(id, paragraph('words'), 1, 1);
    expect(store.getSaveState(id)).toBe('saving');
    expect(await store.saveEverything()).toEqual([]);
    expect(store.getSaveState(id)).toBe('saved');
  });

  it('says it failed, and names the document for whoever is closing the app', async () => {
    const id = await store.actions.createDoc('Chapter');
    failWrites();
    store.actions.saveContent(id, paragraph('words'), 1, 1);
    expect(await store.saveEverything()).toEqual(['Chapter']);
    expect(store.getSaveState(id)).toBe('failed');
    expect(store.getState().storageError).toContain('disk full');
  });

  it('is tried again before closing, and that can put it right', async () => {
    const id = await store.actions.createDoc('Chapter');
    const writes = failWrites();
    store.actions.saveContent(id, paragraph('words'), 1, 1);
    await store.saveEverything();
    writes.mockRestore();
    expect(await store.saveEverything()).toEqual([]);
    expect(store.getSaveState(id)).toBe('saved');
    expect(textIn(store.getState().docs[id].filePath)).toContain('words');
  });

  it('leaves other documents saved', async () => {
    const good = await store.actions.createDoc('Good');
    const bad = await store.actions.createDoc('Bad');
    const real = window.desktop.writeDoc;
    vi.spyOn(window.desktop, 'writeDoc').mockImplementation((file, data) => (
      file.includes('Bad') ? Promise.reject(new Error('locked')) : real(file, data)
    ));
    store.actions.saveContent(good, paragraph('fine'), 1, 1);
    store.actions.saveContent(bad, paragraph('stuck'), 1, 1);
    expect(await store.saveEverything()).toEqual(['Bad']);
    expect(store.getSaveState(good)).toBe('saved');
  });

  it('forgets a document that has been removed from the list', async () => {
    const id = await store.actions.createDoc('Chapter');
    const writes = failWrites();
    store.actions.saveContent(id, paragraph('words'), 1, 1);
    await store.saveEverything();
    writes.mockRestore();
    await store.actions.removeFromList(id);
    expect(await store.saveEverything()).toEqual([]);
  });

  it("doesn't restart to install an update", async () => {
    const id = await store.actions.createDoc('Chapter');
    failWrites();
    store.actions.saveContent(id, paragraph('words'), 1, 1);
    window.desktop.installUpdate = vi.fn(async () => {});
    window.desktop.onUpdateStatus = () => () => {};
    window.desktop.getUpdateStatus = async () => ({ state: 'ready', currentVersion: '1', version: '2' });
    const { restartToUpdate } = await import('../../src/lib/updates');
    await expect(restartToUpdate()).rejects.toThrow(/Chapter/);
    expect(window.desktop.installUpdate).not.toHaveBeenCalled();
  });
});

describe('the spelling dictionary', () => {
  it('follows the computer until one is chosen', () => {
    expect(store.getState().settings.spellLanguage).toBeNull();
  });

  it('tells the desktop app, and remembers the choice', async () => {
    store.actions.setSpellLanguage('en-GB');
    expect(window.desktop.setSpellLanguage).toHaveBeenCalledWith('en-GB');
    vi.resetModules();
    store = await import('../../src/lib/store');
    expect(store.getState().settings.spellLanguage).toBe('en-GB');
  });

  it('can go back to following the computer', () => {
    store.actions.setSpellLanguage('en-GB');
    store.actions.setSpellLanguage(null);
    expect(window.desktop.setSpellLanguage).toHaveBeenLastCalledWith(null);
  });

  it('ignores a saved language it has no dictionary for', async () => {
    localStorage.setItem('nanowriter:settings', JSON.stringify({ spellLanguage: 'tlh-KX' }));
    vi.resetModules();
    store = await import('../../src/lib/store');
    expect(store.getState().settings.spellLanguage).toBeNull();
  });
});
