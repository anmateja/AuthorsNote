import { afterEach, describe, expect, it } from 'vitest';
import { freshStore } from '../../test/freshStore';
import { todayKey } from './dates';
import { serializeDoc } from './desktop';

const paragraph = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const textOf = (doc?: { content: { content?: { content?: { text?: string }[] }[] } }) => doc?.content.content?.[0]?.content?.[0]?.text;
const PATH = 'C:\\Docs\\Chapter.an';

/** A desktop whose files are in memory, and whose writes can be held up to see what happens meanwhile. */
function fakeDesktop(initial: string) {
  const files = new Map([[PATH, initial]]);
  let release: () => void = () => {};
  let hold: Promise<void> | null = null;
  let failWrites = false;
  let releaseRead: () => void = () => {};
  let readHold: Promise<void> | null = null;
  const reads: string[] = [];
  const api = {
    readDoc: async (path: string) => {
      reads.push(path);
      const text = files.get(path) ?? '';
      if (readHold) await readHold; // The file is read, but the answer is slow to arrive.
      return { text, revision: text };
    },
    // The revision is the text itself, which is all a fake needs to tell whether the file changed.
    writeDoc: async (path: string, data: string, expected?: string | null) => {
      if (hold) await hold;
      if (failWrites) throw new Error('disk full');
      const current = files.get(path);
      let keptCopy: string | undefined;
      if (expected && current !== undefined && current !== expected && current !== data) {
        keptCopy = path.replace('.an', ' (outside changes).an');
        files.set(keptCopy, current);
      }
      files.set(path, data);
      return { revision: data, keptCopy };
    },
    exists: async (path: string) => files.has(path),
    takePendingOpens: async () => [],
    readProject: async () => null,
    defaultDocsDir: async () => 'C:\\Docs',
    setTheme: () => {},
    onMenu: () => () => {},
    onOpenPath: () => () => {},
    onPrepareClose: () => () => {},
  };
  return {
    api, files, reads,
    /** Writes wait until `releaseWrites` is called. */
    holdWrites() { hold = new Promise((r) => { release = r; }); },
    releaseWrites() { release(); hold = null; },
    failWritesNow(fail: boolean) { failWrites = fail; },
    holdReads() { readHold = new Promise((r) => { releaseRead = r; }); },
    releaseReads() { releaseRead(); readHold = null; },
  };
}

async function startDesktopApp(fake: ReturnType<typeof fakeDesktop>) {
  (window as unknown as { desktop: unknown }).desktop = fake.api;
  return freshStore();
}

afterEach(() => { delete (window as unknown as { desktop?: unknown }).desktop; });

const saved = (text: string) => serializeDoc({
  title: 'Chapter', content: paragraph(text), wordCount: 1, createdAt: 1, updatedAt: 1,
});

describe('reading a document file while a save is on its way', () => {
  it('waits for the save, so the old text from the file does not replace the newer text', async () => {
    const fake = fakeDesktop(saved('old'));
    const store = await startDesktopApp(fake);
    const [id] = await store.actions.openPaths([PATH]);

    // The writer types, and the save starts, but hasn't reached the file.
    fake.holdWrites();
    store.actions.saveContent(id, paragraph('new'), 1, 0);
    await new Promise((r) => setTimeout(r, 0));
    expect(textOf(JSON.parse(fake.files.get(PATH)!))).toBe('old');

    // The same file is opened again, such as by double-clicking it in Explorer.
    const reopened = store.actions.openPaths([PATH]);
    await new Promise((r) => setTimeout(r, 0));
    fake.releaseWrites();
    await reopened;

    expect(textOf(store.getState().docs[id])).toBe('new');
    expect(textOf(JSON.parse(fake.files.get(PATH)!))).toBe('new');
  });

  it('is the same when the file is picked again after it moved', async () => {
    const fake = fakeDesktop(saved('old'));
    const store = await startDesktopApp(fake);
    const [id] = await store.actions.openPaths([PATH]);
    fake.holdWrites();
    store.actions.saveContent(id, paragraph('new'), 1, 0);
    await new Promise((r) => setTimeout(r, 0));
    const reread = store.actions.reopenDoc(id);
    await new Promise((r) => setTimeout(r, 0));
    fake.releaseWrites();
    await reread;
    expect(textOf(store.getState().docs[id])).toBe('new');
  });

  it('keeps what the writer types while the file is being read', async () => {
    const fake = fakeDesktop(saved('old'));
    const store = await startDesktopApp(fake);
    const [id] = await store.actions.openPaths([PATH]);
    fake.holdReads();
    const reopened = store.actions.openPaths([PATH]);
    await new Promise((r) => setTimeout(r, 0));
    store.actions.saveContent(id, paragraph('typed meanwhile'), 2, 0);
    fake.releaseReads();
    await reopened;
    await new Promise((r) => setTimeout(r, 10));
    expect(textOf(store.getState().docs[id])).toBe('typed meanwhile');
    expect(textOf(JSON.parse(fake.files.get(PATH)!))).toBe('typed meanwhile');
  });
});

describe('a file that something else changed while it was open', () => {
  it('keeps what was in it before replacing it with the writer\'s text, and says so', async () => {
    const fake = fakeDesktop(saved('old'));
    const store = await startDesktopApp(fake);
    const [id] = await store.actions.openPaths([PATH]);
    const outside = saved('changed elsewhere');
    fake.files.set(PATH, outside);

    store.actions.saveContent(id, paragraph('typed here'), 2, 0);
    await new Promise((r) => setTimeout(r, 10));

    expect(textOf(JSON.parse(fake.files.get(PATH)!))).toBe('typed here');
    expect(fake.files.get('C:\\Docs\\Chapter (outside changes).an')).toBe(outside);
    expect(store.getState().fileNotices).toHaveLength(1);
    expect(store.getState().fileNotices[0]).toContain('Chapter (outside changes).an');
  });

  it('is not mentioned again when later saves have nothing to keep', async () => {
    const fake = fakeDesktop(saved('old'));
    const store = await startDesktopApp(fake);
    const [id] = await store.actions.openPaths([PATH]);
    fake.files.set(PATH, saved('changed elsewhere'));
    store.actions.saveContent(id, paragraph('first'), 1, 0);
    await new Promise((r) => setTimeout(r, 10));
    store.actions.saveContent(id, paragraph('second'), 1, 0);
    await new Promise((r) => setTimeout(r, 10));
    expect(store.getState().fileNotices).toHaveLength(1);
    expect(textOf(JSON.parse(fake.files.get(PATH)!))).toBe('second');
  });

  it('is not a conflict when the writer\'s own saves are all that changed it', async () => {
    const fake = fakeDesktop(saved('old'));
    const store = await startDesktopApp(fake);
    const [id] = await store.actions.openPaths([PATH]);
    for (const text of ['one', 'two', 'three']) {
      store.actions.saveContent(id, paragraph(text), 1, 0);
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(store.getState().fileNotices).toEqual([]);
    expect([...fake.files.keys()]).toEqual([PATH]);
  });
});

describe('words credited for text that is still being saved', () => {
  const today = (store: Awaited<ReturnType<typeof freshStore>>) => store.getState().daily[todayKey()] ?? 0;
  /** What storage holds, which is what a restart would show. */
  const stored = () => (JSON.parse(localStorage.getItem('authorsnote:daily') ?? '{}') as Record<string, number>)[todayKey()] ?? 0;
  const storedForDoc = (id: string) => (JSON.parse(localStorage.getItem('authorsnote:doclog') ?? '{}') as Record<string, { days: Record<string, number> }>)[id]?.days[todayKey()] ?? 0;

  it('show at once, and are written to storage when the file is saved', async () => {
    const fake = fakeDesktop(saved('old'));
    const store = await startDesktopApp(fake);
    const [id] = await store.actions.openPaths([PATH]);
    fake.holdWrites();
    store.actions.saveContent(id, paragraph('one two three'), 3, 3);
    await new Promise((r) => setTimeout(r, 0));
    expect(today(store)).toBe(3);
    expect(store.getState().docLog[id].days[todayKey()]).toBe(3);
    expect(stored()).toBe(0);
    fake.releaseWrites();
    await new Promise((r) => setTimeout(r, 10));
    expect(today(store)).toBe(3);
    expect(stored()).toBe(3);
    expect(storedForDoc(id)).toBe(3);
  });

  it('stay out of storage while saving fails, and are written once a save works', async () => {
    const fake = fakeDesktop(saved('old'));
    const store = await startDesktopApp(fake);
    const [id] = await store.actions.openPaths([PATH]);
    fake.failWritesNow(true);
    store.actions.saveContent(id, paragraph('one two three'), 3, 3);
    await new Promise((r) => setTimeout(r, 10));
    expect(store.getSaveState(id)).toBe('failed');
    expect(stored()).toBe(0);
    expect(today(store)).toBe(3);
    fake.failWritesNow(false);
    expect(await store.saveEverything()).toEqual([]); // Closing tries failed saves again.
    expect(stored()).toBe(3);
    expect(today(store)).toBe(3);
    store.actions.saveContent(id, paragraph('one two three four'), 4, 1);
    await new Promise((r) => setTimeout(r, 10));
    expect(stored()).toBe(4);
    expect(today(store)).toBe(4);
  });

  it('are counted once when several saves are made before the file is written', async () => {
    const fake = fakeDesktop(saved('old'));
    const store = await startDesktopApp(fake);
    const [id] = await store.actions.openPaths([PATH]);
    fake.holdWrites();
    store.actions.saveContent(id, paragraph('one'), 1, 1);
    await new Promise((r) => setTimeout(r, 0));
    store.actions.saveContent(id, paragraph('one two'), 2, 1); // Made while the first is being written.
    expect(today(store)).toBe(2);
    fake.releaseWrites();
    await new Promise((r) => setTimeout(r, 20));
    expect(today(store)).toBe(2);
    expect(stored()).toBe(2);
    expect(textOf(JSON.parse(fake.files.get(PATH)!))).toBe('one two');
  });

  it('never take the day below zero, even before they are stored', async () => {
    const fake = fakeDesktop(saved('old'));
    const store = await startDesktopApp(fake);
    const [id] = await store.actions.openPaths([PATH]);
    fake.holdWrites();
    store.actions.saveContent(id, paragraph('one two'), 2, 2);
    store.actions.saveContent(id, paragraph(''), 0, -5);
    expect(today(store)).toBe(0);
    fake.releaseWrites();
    await new Promise((r) => setTimeout(r, 20));
    expect(today(store)).toBe(0);
    expect(stored()).toBe(0);
  });
});
