// The real store (src/lib/store.ts) running on the real file code (electron/files.mjs),
// connected the way the desktop app connects them, but without launching Electron.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertDocPath, createDocFile, createProjectDir, dissolveProjectDir, moveDocFile, readProjectDir, renameDocFile,
  renameProjectDir, writeAtomic, writeProjectFile,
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
    setTheme: async () => {},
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
