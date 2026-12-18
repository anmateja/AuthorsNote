// @vitest-environment node
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertDocPath, assertProjectDir, carryHistory, cleanName, copyHistoryDir, countWords, createDocFile, createProjectDir,
  deleteKeptCopy, deleteVersionSnapshot, dissolveProjectDir, historyDir, moveDocFile, PROJECT_HISTORY_DIR, readHistoryIndex, readKeptCopy, readProjectDir,
  readProjectHistoryIndex, setAsideProjectHistory, writeKeptCopy, writeProjectHistoryIndex,
  readDocChecked, readVersionSnapshot, renameDocFile, renameProjectDir, renameWithRetry, setAsideHistory, writeAtomic, writeDocChecked, writeExportFolder,
  writeHistoryIndex, writeVersionSnapshot,
} from '../../electron/files.mjs';

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-files-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const read = (f) => fs.readFileSync(f, 'utf8');
const list = (d = dir) => fs.readdirSync(d).sort();

describe('saving two new documents at the same time', () => {
  it('gives each its own file, so neither overwrites the other', async () => {
    const [a, b] = await Promise.all([
      createDocFile(dir, 'Untitled document', 'first'),
      createDocFile(dir, 'Untitled document', 'second'),
    ]);
    expect(a).not.toBe(b);
    expect(list()).toEqual(['Untitled document (2).an', 'Untitled document.an']);
    expect([read(a), read(b)].sort()).toEqual(['first', 'second']);
  });

  it('still holds for many at once', async () => {
    const paths = await Promise.all(
      Array.from({ length: 12 }, (_, i) => createDocFile(dir, 'Untitled document', `doc ${i}`)),
    );
    expect(new Set(paths).size).toBe(12);
    expect(paths.map(read).sort()).toEqual(Array.from({ length: 12 }, (_, i) => `doc ${i}`).sort());
  });

  it('holds when a rename to the same name happens at the same time', async () => {
    const existing = await createDocFile(dir, 'Other', 'renamed one');
    const [created, renamed] = await Promise.all([
      createDocFile(dir, 'Chapter', 'new one'),
      renameDocFile(existing, 'Chapter'),
    ]);
    expect(created).not.toBe(renamed);
    expect([read(created), read(renamed)].sort()).toEqual(['new one', 'renamed one']);
  });

  it('holds when a move brings in a file with the same name', async () => {
    const other = path.join(dir, 'other');
    fs.mkdirSync(other);
    const incoming = await createDocFile(other, 'Chapter', 'moved in');
    const [created, moved] = await Promise.all([createDocFile(dir, 'Chapter', 'new one'), moveDocFile(incoming, dir)]);
    expect(created).not.toBe(moved);
    expect([read(created), read(moved)].sort()).toEqual(['moved in', 'new one']);
  });

  it('gives two projects with the same name separate folders', async () => {
    const [a, b] = await Promise.all([createProjectDir(dir, 'Novel', 'one'), createProjectDir(dir, 'Novel', 'two')]);
    expect(a).not.toBe(b);
    expect([read(path.join(a, 'project.json')), read(path.join(b, 'project.json'))].sort()).toEqual(['one', 'two']);
  });
});

describe('createDocFile', () => {
  it('never overwrites a file that already exists', async () => {
    fs.writeFileSync(path.join(dir, 'Chapter.an'), 'precious');
    const file = await createDocFile(dir, 'Chapter', 'new');
    expect(path.basename(file)).toBe('Chapter (2).an');
    expect(read(path.join(dir, 'Chapter.an'))).toBe('precious');
  });

  it('creates the folder if needed', async () => {
    const file = await createDocFile(path.join(dir, 'a', 'b'), 'Chapter', 'x');
    expect(fs.existsSync(file)).toBe(true);
  });

  it('leaves no temporary files behind', async () => {
    await createDocFile(dir, 'Chapter', 'x');
    expect(list()).toEqual(['Chapter.an']);
  });
});

describe('writeAtomic', () => {
  it('keeps the last of several overlapping saves to one file', async () => {
    const file = path.join(dir, 'a.an');
    await Promise.all([1, 2, 3, 4, 5].map((n) => writeAtomic(file, `version ${n}`)));
    expect(read(file)).toBe('version 5');
    expect(list()).toEqual(['a.an']);
  });

  it('has the text on the disk before the new file takes the document\'s name', async () => {
    const file = path.join(dir, 'a.an');
    const order = [];
    const realOpen = fsp.open.bind(fsp);
    const spy = vi.spyOn(fsp, 'open').mockImplementation(async (...args) => {
      const handle = await realOpen(...args);
      const sync = handle.sync.bind(handle);
      handle.sync = async () => { order.push('sync'); return sync(); };
      return handle;
    });
    const rename = vi.spyOn(fsp, 'rename').mockImplementation(async (...args) => {
      order.push('rename');
      return fs.renameSync(...args);
    });
    try {
      await writeAtomic(file, 'text');
    } finally {
      spy.mockRestore();
      rename.mockRestore();
    }
    expect(order).toEqual(['sync', 'rename']);
    expect(read(file)).toBe('text');
  });

  it('leaves no temp file behind when the write fails', async () => {
    const file = path.join(dir, 'a.an');
    const rename = vi.spyOn(fsp, 'rename').mockRejectedValue(Object.assign(new Error('nope'), { code: 'ENOSPC' }));
    try {
      await expect(writeAtomic(file, 'text')).rejects.toThrow('nope');
    } finally {
      rename.mockRestore();
    }
    expect(list()).toEqual([]);
  });
});

describe('saving a document that something else may have changed', () => {
  const file = () => path.join(dir, 'Chapter.an');

  it('just saves when the file is as the app last read or wrote it', async () => {
    fs.writeFileSync(file(), 'first');
    const { revision } = await readDocChecked(file());
    const saved = await writeDocChecked(file(), 'second', revision);
    expect(saved.keptCopy).toBeUndefined();
    expect(read(file())).toBe('second');
    // The revision it gives back is the one for the next save.
    const next = await writeDocChecked(file(), 'third', saved.revision);
    expect(next.keptCopy).toBeUndefined();
    expect(list()).toEqual(['Chapter.an']);
  });

  it('keeps what something else wrote in a copy beside the document, then saves', async () => {
    fs.writeFileSync(file(), 'first');
    const { revision } = await readDocChecked(file());
    fs.writeFileSync(file(), 'written elsewhere');
    const saved = await writeDocChecked(file(), 'second', revision);
    expect(read(file())).toBe('second');
    expect(saved.keptCopy).toMatch(/Chapter \(outside changes, \d{4}-\d\d-\d\d \d{4}\)\.an$/);
    expect(read(saved.keptCopy)).toBe('written elsewhere');
    expect(path.dirname(saved.keptCopy)).toBe(dir);
  });

  it('does not mind a file whose time changed but whose text did not', async () => {
    fs.writeFileSync(file(), 'first');
    const { revision } = await readDocChecked(file());
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(file(), later, later);
    const saved = await writeDocChecked(file(), 'second', revision);
    expect(saved.keptCopy).toBeUndefined();
    expect(list()).toEqual(['Chapter.an']);
  });

  it('does not keep a copy of a file that already says what is being saved', async () => {
    fs.writeFileSync(file(), 'first');
    const { revision } = await readDocChecked(file());
    fs.writeFileSync(file(), 'same');
    expect((await writeDocChecked(file(), 'same', revision)).keptCopy).toBeUndefined();
    expect(list()).toEqual(['Chapter.an']);
  });

  it('numbers the copy when there is already one from the same minute', async () => {
    fs.writeFileSync(file(), 'first');
    const { revision } = await readDocChecked(file());
    fs.writeFileSync(file(), 'elsewhere 1');
    const one = await writeDocChecked(file(), 'second', revision);
    fs.writeFileSync(file(), 'elsewhere 2');
    const two = await writeDocChecked(file(), 'third', one.revision);
    expect(two.keptCopy).not.toBe(one.keptCopy);
    expect(read(one.keptCopy)).toBe('elsewhere 1');
    expect(read(two.keptCopy)).toBe('elsewhere 2');
  });

  it('saves a file that has been deleted, and a document with no revision yet', async () => {
    fs.writeFileSync(file(), 'first');
    const { revision } = await readDocChecked(file());
    fs.rmSync(file());
    expect((await writeDocChecked(file(), 'again', revision)).keptCopy).toBeUndefined();
    fs.writeFileSync(file(), 'whatever');
    expect((await writeDocChecked(file(), 'fresh', undefined)).keptCopy).toBeUndefined();
    expect(list()).toEqual(['Chapter.an']);
  });

});

describe('documents from before the rename, which end in .nwd', () => {
  it('are accepted wherever a document path is, in any capitals', () => {
    expect(() => assertDocPath(path.join(dir, 'Old.nwd'))).not.toThrow();
    expect(() => assertDocPath(path.join(dir, 'Old.NWD'))).not.toThrow();
    expect(() => assertDocPath(path.join(dir, 'Old.txt'))).toThrow('Not an AuthorsNote document path');
  });

  it('keep their extension when renamed or moved, and take their history with them', async () => {
    const file = path.join(dir, 'Old.nwd');
    fs.writeFileSync(file, 'text');
    await writeHistoryIndex(file, '{}');
    const renamed = await renameDocFile(file, 'Newer');
    expect(path.basename(renamed)).toBe('Newer.nwd');
    expect(fs.existsSync(historyDir(renamed))).toBe(true);
    const elsewhere = path.join(dir, 'sub');
    const moved = await moveDocFile(renamed, elsewhere);
    expect(path.basename(moved)).toBe('Newer.nwd');
    expect(fs.existsSync(historyDir(moved))).toBe(true);
  });

  it('are listed in a project beside the newer ones', async () => {
    const project = await createProjectDir(dir, 'Novel', '{}');
    fs.writeFileSync(path.join(project, 'Old.nwd'), 'a');
    fs.writeFileSync(path.join(project, 'New.an'), 'b');
    fs.writeFileSync(path.join(project, 'notes.txt'), 'c');
    const { docs } = await readProjectDir(project);
    expect(docs.map((f) => path.basename(f)).sort()).toEqual(['New.an', 'Old.nwd']);
  });

  it('are not made any more: a new document ends in .an', async () => {
    expect(path.extname(await createDocFile(dir, 'Fresh', 'x'))).toBe('.an');
  });
});

describe('renameDocFile', () => {
  it('renames to match the title', async () => {
    const file = await createDocFile(dir, 'Old', 'text');
    const renamed = await renameDocFile(file, 'New');
    expect(list()).toEqual(['New.an']);
    expect(read(renamed)).toBe('text');
  });

  it("won't overwrite another document", async () => {
    await createDocFile(dir, 'Taken', 'keep me');
    const file = await createDocFile(dir, 'Other', 'text');
    const renamed = await renameDocFile(file, 'Taken');
    expect(path.basename(renamed)).toBe('Taken (2).an');
    expect(read(path.join(dir, 'Taken.an'))).toBe('keep me');
  });

  it('leaves the path alone when the title is unchanged', async () => {
    const file = await createDocFile(dir, 'Same', 'text');
    expect(await renameDocFile(file, 'Same')).toBe(file);
  });

  it('can change only the capitalisation of a name', async () => {
    const file = await createDocFile(dir, 'chapter', 'text');
    const renamed = await renameDocFile(file, 'Chapter');
    expect(path.basename(renamed)).toBe('Chapter.an');
    expect(list()).toEqual(['Chapter.an']);
  });

  it('waits for a save in progress, so the new file has the latest text', async () => {
    const file = await createDocFile(dir, 'Old', 'first');
    const save = writeAtomic(file, 'latest');
    const renamed = await renameDocFile(file, 'New');
    await save;
    expect(read(renamed)).toBe('latest');
    expect(list()).toEqual(['New.an']);
  });
});

describe('moveDocFile', () => {
  it('moves a file into a folder', async () => {
    const file = await createDocFile(dir, 'Chapter', 'text');
    const moved = await moveDocFile(file, path.join(dir, 'project'));
    expect(moved).toBe(path.join(dir, 'project', 'Chapter.an'));
    expect(fs.existsSync(file)).toBe(false);
    expect(read(moved)).toBe('text');
  });

  it("won't overwrite a file already there", async () => {
    const project = path.join(dir, 'project');
    await createDocFile(project, 'Chapter', 'already here');
    const moved = await moveDocFile(await createDocFile(dir, 'Chapter', 'incoming'), project);
    expect(path.basename(moved)).toBe('Chapter (2).an');
    expect(read(path.join(project, 'Chapter.an'))).toBe('already here');
  });

  it('does nothing when already in that folder', async () => {
    const file = await createDocFile(dir, 'Chapter', 'text');
    expect(await moveDocFile(file, dir)).toBe(file);
  });
});

describe('projects', () => {
  it('reads project.json and only the .an files', async () => {
    const project = await createProjectDir(dir, 'Novel', '{"name":"Novel"}');
    await createDocFile(project, 'Chapter', 'text');
    fs.writeFileSync(path.join(project, 'notes.txt'), 'ignored');
    const found = await readProjectDir(project);
    expect(found.data).toBe('{"name":"Novel"}');
    expect(found.docs.map((p) => path.basename(p))).toEqual(['Chapter.an']);
  });

  it('reads an ordinary folder as not a project', async () => {
    expect(await readProjectDir(dir)).toBeNull();
    expect(await readProjectDir(path.join(dir, 'missing'))).toBeNull();
  });

  it('renames the folder and keeps what is inside', async () => {
    const project = await createProjectDir(dir, 'Old', 'data');
    await createDocFile(project, 'Chapter', 'text');
    const renamed = await renameProjectDir(project, 'New');
    expect(path.basename(renamed)).toBe('New');
    expect(list(renamed)).toEqual(['Chapter.an', 'project.json']);
  });

  it("won't rename into an existing folder", async () => {
    await createProjectDir(dir, 'Taken', 'a');
    const project = await createProjectDir(dir, 'Other', 'b');
    expect(path.basename(await renameProjectDir(project, 'Taken'))).toBe('Taken (2)');
  });

  it('dissolving removes project.json and an empty folder', async () => {
    const project = await createProjectDir(dir, 'Novel', 'x');
    await dissolveProjectDir(project);
    expect(fs.existsSync(project)).toBe(false);
  });

  it('dissolving leaves other files where they are', async () => {
    const project = await createProjectDir(dir, 'Novel', 'x');
    fs.writeFileSync(path.join(project, 'notes.txt'), 'mine');
    await dissolveProjectDir(project);
    expect(list(project)).toEqual(['notes.txt']);
  });

  it('refuses to act on a folder that is not a project', async () => {
    await expect(renameProjectDir(dir, 'New')).rejects.toThrow('Not an AuthorsNote project folder');
    await expect(dissolveProjectDir(dir)).rejects.toThrow('Not an AuthorsNote project folder');
    expect(() => assertProjectDir('relative/path')).toThrow();
  });
});

describe('writeExportFolder', () => {
  it('writes the files into a new folder named after the project', async () => {
    const out = await writeExportFolder(dir, 'Novel', [{ name: 'a.txt', bytes: Buffer.from('hello') }]);
    expect(read(path.join(out, 'a.txt'))).toBe('hello');
  });

  it('never reuses an existing folder', async () => {
    await writeExportFolder(dir, 'Novel', []);
    expect(path.basename(await writeExportFolder(dir, 'Novel', []))).toBe('Novel (2)');
  });

  it("can't be tricked into writing outside the folder", async () => {
    const out = await writeExportFolder(dir, 'Novel', [{ name: '../../escape.txt', bytes: Buffer.from('x') }]);
    expect(list(out)).toEqual(['escape.txt']);
  });
});

describe('renameWithRetry', () => {
  const locked = (code) => Object.assign(new Error(code), { code });

  it('retries while Windows has the file locked', async () => {
    const rename = vi.fn()
      .mockRejectedValueOnce(locked('EPERM'))
      .mockRejectedValueOnce(locked('EBUSY'))
      .mockResolvedValue(undefined);
    await renameWithRetry('a', 'b', rename);
    expect(rename).toHaveBeenCalledTimes(3);
  });

  it('gives up on other errors straight away', async () => {
    const rename = vi.fn().mockRejectedValue(locked('ENOENT'));
    await expect(renameWithRetry('a', 'b', rename)).rejects.toThrow('ENOENT');
    expect(rename).toHaveBeenCalledTimes(1);
  });
});

describe('small helpers', () => {
  it('cleanName removes characters Windows forbids', () => {
    expect(cleanName('Act 1: The "Start"?')).toBe('Act 1  The  Start');
    expect(cleanName('trailing dots...')).toBe('trailing dots');
    expect(cleanName('   ')).toBe('Untitled document');
    expect(cleanName('a'.repeat(300))).toHaveLength(120);
  });

  it('assertDocPath accepts only absolute .an paths', () => {
    expect(() => assertDocPath(path.join(dir, 'a.an'))).not.toThrow();
    expect(() => assertDocPath(path.join(dir, 'a.exe'))).toThrow();
    expect(() => assertDocPath('a.an')).toThrow();
    expect(() => assertDocPath(null)).toThrow();
  });

  it('countWords matches the app counter', () => {
    expect(countWords("Don't stop, well-known words")).toBe(4);
    expect(countWords('')).toBe(0);
  });
});

describe("a project's versions folder", () => {
  it('sits inside the project, and a scan for documents ignores it', async () => {
    const project = await createProjectDir(dir, 'Novel', 'x');
    expect(await readProjectHistoryIndex(project)).toBeNull();
    await writeProjectHistoryIndex(project, 'records');
    await writeKeptCopy(project, 'v1', new Uint8Array([1, 2]));
    expect(await readProjectHistoryIndex(project)).toBe('records');
    expect(Array.from(await readKeptCopy(project, 'v1'))).toEqual([1, 2]);
    expect(list(path.join(project, PROJECT_HISTORY_DIR))).toEqual(['index.json', 'v1.json.gz']);
    expect((await readProjectDir(project)).docs).toEqual([]);
  });

  it('gives null for a copy that is not there, and deleting one twice is fine', async () => {
    const project = await createProjectDir(dir, 'Novel', 'x');
    expect(await readKeptCopy(project, 'v1')).toBeNull();
    await writeKeptCopy(project, 'v1', new Uint8Array([1]));
    await deleteKeptCopy(project, 'v1');
    await deleteKeptCopy(project, 'v1');
    expect(await readKeptCopy(project, 'v1')).toBeNull();
  });

  it('goes with the project when it is renamed', async () => {
    const project = await createProjectDir(dir, 'Novel', 'x');
    await writeProjectHistoryIndex(project, 'records');
    const renamed = await renameProjectDir(project, 'Saga');
    expect(await readProjectHistoryIndex(renamed)).toBe('records');
  });

  it('moves aside without being overwritten', async () => {
    const project = await createProjectDir(dir, 'Novel', 'x');
    await writeProjectHistoryIndex(project, 'damaged');
    await setAsideProjectHistory(project);
    expect(await readProjectHistoryIndex(project)).toBeNull();
    const aside = list(project).find((f) => f.startsWith(`${PROJECT_HISTORY_DIR}.old-`));
    expect(fs.readFileSync(path.join(project, aside, 'index.json'), 'utf8')).toBe('damaged');
  });

  it('only acts on a real project, and a real version ID', async () => {
    await expect(readProjectHistoryIndex(dir)).rejects.toThrow('Not an AuthorsNote project folder');
    await expect(writeKeptCopy(dir, 'v1', new Uint8Array())).rejects.toThrow('Not an AuthorsNote project folder');
    const project = await createProjectDir(dir, 'Novel', 'x');
    await expect(writeKeptCopy(project, '../../evil', new Uint8Array())).rejects.toThrow('Not a version ID');
    await expect(readKeptCopy(project, '..\\evil')).rejects.toThrow('Not a version ID');
  });
});

describe('a document\'s history folder', () => {
  const makeDocWithHistory = async (name = 'Chapter 1') => {
    const file = await createDocFile(dir, name, 'doc');
    await writeHistoryIndex(file, 'index');
    await writeVersionSnapshot(file, 'v1', new Uint8Array([1, 2, 3]));
    return file;
  };

  it('sits beside the document, and reads back what was written', async () => {
    const file = await makeDocWithHistory();
    expect(list()).toEqual(['Chapter 1.an', 'Chapter 1.an.history']);
    expect(list(historyDir(file))).toEqual(['index.json', 'v1.json.gz']);
    expect(await readHistoryIndex(file)).toBe('index');
    expect([...await readVersionSnapshot(file, 'v1')]).toEqual([1, 2, 3]);
  });

  it('is simply absent for a document with no versions', async () => {
    const file = await createDocFile(dir, 'Plain', 'doc');
    expect(await readHistoryIndex(file)).toBeNull();
    await expect(deleteVersionSnapshot(file, 'v1')).resolves.toBeUndefined();
  });

  it('refuses paths that aren\'t documents, and IDs that could leave the folder', async () => {
    const file = await makeDocWithHistory();
    for (const bad of ['../../evil', '..\\evil', 'a/b', 'A', '', 'x'.repeat(65), null]) {
      await expect(readVersionSnapshot(file, bad)).rejects.toThrow('Not a version ID');
      await expect(writeVersionSnapshot(file, bad, new Uint8Array())).rejects.toThrow('Not a version ID');
      await expect(deleteVersionSnapshot(file, bad)).rejects.toThrow('Not a version ID');
    }
    await expect(readHistoryIndex(path.join(dir, 'notes.txt'))).rejects.toThrow('Not an AuthorsNote document');
    await expect(writeHistoryIndex('relative.an', 'x')).rejects.toThrow('Not an AuthorsNote document');
    await expect(setAsideHistory(path.join(dir, 'notes.txt'))).rejects.toThrow('Not an AuthorsNote document');
    await expect(copyHistoryDir(file, path.join(dir, 'notes.txt'))).rejects.toThrow('Not an AuthorsNote document');
  });

  it('follows a renamed document', async () => {
    const file = await makeDocWithHistory();
    const renamed = await renameDocFile(file, 'The End');
    expect(list()).toEqual(['The End.an', 'The End.an.history']);
    expect(await readHistoryIndex(renamed)).toBe('index');
  });

  it('follows a change of capitals only', async () => {
    const file = await makeDocWithHistory('chapter');
    const renamed = await renameDocFile(file, 'CHAPTER');
    expect(list()).toEqual(['CHAPTER.an', 'CHAPTER.an.history']);
    expect(await readHistoryIndex(renamed)).toBe('index');
  });

  it('follows a document moved to another folder', async () => {
    const file = await makeDocWithHistory();
    const dest = path.join(dir, 'Novel');
    const moved = await moveDocFile(file, dest);
    expect(list(dest)).toEqual(['Chapter 1.an', 'Chapter 1.an.history']);
    expect(list()).toEqual(['Novel']);
    expect(await readHistoryIndex(moved)).toBe('index');
  });

  it('is left alone by a move to the same folder', async () => {
    const file = await makeDocWithHistory();
    await moveDocFile(file, dir);
    expect(list()).toEqual(['Chapter 1.an', 'Chapter 1.an.history']);
  });

  it('never overwrites a folder left at the new name by some earlier file', async () => {
    const file = await makeDocWithHistory();
    const orphanOwner = path.join(dir, 'The End.an');
    await writeHistoryIndex(orphanOwner, 'someone else');
    const renamed = await renameDocFile(file, 'The End');
    expect(await readHistoryIndex(renamed)).toBe('index');
    const asideName = list().find((f) => f.startsWith('The End.an.history.old-'));
    expect(fs.readFileSync(path.join(dir, asideName, 'index.json'), 'utf8')).toBe('someone else');
  });

  it('copies across drives, which a rename can\'t do', async () => {
    const file = await makeDocWithHistory();
    const target = path.join(dir, 'Other.an');
    const refuse = async () => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); };
    await carryHistory(file, target, refuse);
    expect(await readHistoryIndex(target)).toBe('index');
    expect(fs.existsSync(historyDir(file))).toBe(false);
  });

  it('staying behind doesn\'t fail the document\'s move, and nothing is lost', async () => {
    const file = await makeDocWithHistory();
    const target = path.join(dir, 'Other.an');
    const refuse = async () => { throw Object.assign(new Error('denied'), { code: 'ENOTEMPTY' }); };
    await expect(carryHistory(file, target, refuse)).resolves.toBeUndefined();
    expect(await readHistoryIndex(file)).toBe('index');
    expect(fs.existsSync(historyDir(target))).toBe(false);
  });

  it('is copied for Save As, and the original keeps its own', async () => {
    const file = await makeDocWithHistory();
    const copy = path.join(dir, 'Copy.an');
    await copyHistoryDir(file, copy);
    await writeHistoryIndex(copy, 'changed');
    expect(await readHistoryIndex(file)).toBe('index');
    expect([...await readVersionSnapshot(copy, 'v1')]).toEqual([1, 2, 3]);
  });

  it('isn\'t copied onto itself', async () => {
    const file = await makeDocWithHistory();
    await copyHistoryDir(file, file);
    expect(list()).toEqual(['Chapter 1.an', 'Chapter 1.an.history']);
  });

  it('isn\'t mistaken for a document in a project folder', async () => {
    const project = await createProjectDir(dir, 'Novel', '{}');
    const file = await createDocFile(project, 'Chapter 1', 'doc');
    await writeHistoryIndex(file, 'index');
    expect((await readProjectDir(project)).docs).toEqual([file]);
  });

  it('goes with its project folder when that\'s renamed', async () => {
    const project = await createProjectDir(dir, 'Novel', '{}');
    const file = await createDocFile(project, 'Chapter 1', 'doc');
    await writeHistoryIndex(file, 'index');
    const renamed = await renameProjectDir(project, 'Saga');
    expect(await readHistoryIndex(path.join(renamed, 'Chapter 1.an'))).toBe('index');
  });
});
