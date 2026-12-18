import { afterEach, describe, expect, it } from 'vitest';
import { failStorageWrites } from '../../test/faults';
import { freshStore } from '../../test/freshStore';
import { serializeDoc } from './desktop';

const paragraph = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
let store: Awaited<ReturnType<typeof freshStore>>;
let problems: typeof import('./store/problems');
const messages = () => store.getState().problems.map((p) => p.message);

/** A fresh store, and the problems module that goes with it (modules are reloaded each time). */
async function start() {
  store = await freshStore();
  problems = await import('./store/problems');
}
const tick = () => new Promise((r) => setTimeout(r, 10));

describe('the list of problems', () => {
  it('keeps one problem per source and key, and a repeat replaces its message', async () => {
    await start();
    problems.reportProblem('save', 'a', 'first');
    problems.reportProblem('save', 'b', 'other document');
    problems.reportProblem('save', 'a', 'second');
    expect(store.getState().problems.map((p) => [p.id, p.message])).toEqual([['save:a', 'second'], ['save:b', 'other document']]);
  });

  it('resolves only its own, and ignores one that was never reported', async () => {
    await start();
    problems.reportProblem('save', 'a', 'a failed');
    problems.reportProblem('save', 'b', 'b failed');
    problems.reportProblem('project', 'p', 'project failed');
    problems.resolveProblem('save', 'a');
    problems.resolveProblem('save', 'nothing');
    expect(store.getState().problems.map((p) => p.id)).toEqual(['save:b', 'project:p']);
    problems.removeProblem('project:p');
    expect(store.getState().problems.map((p) => p.id)).toEqual(['save:b']);
  });

  it("can't be closed by the writer when it clears itself", async () => {
    await start();
    expect(problems.canDismiss({ id: 'save:a', source: 'save', message: '' })).toBe(false);
    expect(problems.canDismiss({ id: 'browser-storage', source: 'browser-storage', message: '' })).toBe(false);
    expect(problems.canDismiss({ id: 'file:a', source: 'file', message: '' })).toBe(true);
    expect(problems.canDismiss({ id: 'history:a', source: 'history', message: '' })).toBe(true);
  });
});

describe('a browser document that cannot be stored', () => {
  it('is mentioned once however often it is tried, and goes when a save works', async () => {
    await start();
    const id = await store.actions.createDoc();
    const writes = failStorageWrites();
    store.actions.saveContent(id, paragraph('a'), 1, 0);
    store.actions.saveContent(id, paragraph('ab'), 1, 0);
    expect(messages().filter((m) => m.includes('Browser storage is full'))).toHaveLength(1);
    writes.mockRestore();
    store.actions.saveContent(id, paragraph('abc'), 1, 0);
    expect(store.getState().problems).toEqual([]);
  });
});

describe('desktop documents that fail to save', () => {
  const A = 'C:\\Docs\\A.an';
  const B = 'C:\\Docs\\B.an';
  const text = (title: string) => serializeDoc({ title, content: paragraph('x'), wordCount: 1, createdAt: 1, updatedAt: 1 });

  afterEach(() => { delete (window as unknown as { desktop?: unknown }).desktop; });

  function fakeDesktop() {
    const files = new Map([[A, text('A')], [B, text('B')]]);
    const failing = new Set<string>();
    const api = {
      readDoc: async (path: string) => ({ text: files.get(path)!, revision: files.get(path)! }),
      writeDoc: async (path: string, data: string) => {
        if (failing.has(path)) throw new Error('disk full');
        files.set(path, data);
        return { revision: data };
      },
      exists: async () => true,
      takePendingOpens: async () => [],
      readProject: async () => null,
      defaultDocsDir: async () => 'C:\\Docs',
      setTheme: () => {},
      onMenu: () => () => {},
      onOpenPath: () => () => {},
      onPrepareClose: () => () => {},
    };
    return { api, failing };
  }

  it('each keep their own problem, and a save that works clears only its own', async () => {
    const fake = fakeDesktop();
    (window as unknown as { desktop: unknown }).desktop = fake.api;
    await start();
    const [a, b] = await store.actions.openPaths([A, B]);
    fake.failing.add(A).add(B);
    store.actions.saveContent(a, paragraph('one'), 1, 0);
    store.actions.saveContent(b, paragraph('two'), 1, 0);
    await tick();
    expect(messages()).toHaveLength(2);
    expect(messages().join('\n')).toMatch(/"A".*disk full[\s\S]*"B".*disk full/);

    fake.failing.delete(A);
    store.actions.saveContent(a, paragraph('one again'), 1, 0);
    await tick();
    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toContain('"B"');

    fake.failing.delete(B);
    store.actions.saveContent(b, paragraph('two again'), 1, 0);
    await tick();
    expect(store.getState().problems).toEqual([]);
  });

  it('are forgotten with the document', async () => {
    const fake = fakeDesktop();
    (window as unknown as { desktop: unknown }).desktop = fake.api;
    await start();
    const [a] = await store.actions.openPaths([A]);
    fake.failing.add(A);
    store.actions.saveContent(a, paragraph('one'), 1, 0);
    await tick();
    expect(messages()).toHaveLength(1);
    await store.actions.removeFromList(a);
    expect(store.getState().problems).toEqual([]);
  });
});
