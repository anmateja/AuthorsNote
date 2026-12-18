import { beforeEach, describe, expect, it, vi } from 'vitest';
import { todayKey } from './dates';
import { freshStore } from '../../test/freshStore';

let store: typeof import('./store');
const paragraph = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

/** A fresh copy of the store, as when the app starts, reading what's in localStorage. */
async function startApp() {
  store = await freshStore();
}

const today = () => store.getState().daily[todayKey()] ?? 0;

beforeEach(startApp);

describe('starting the store', () => {
  it('reads nothing and changes nothing until initStore is called', async () => {
    const id = await store.actions.createDoc('Chapter');
    store.actions.setTheme('dark');
    delete document.documentElement.dataset.theme;
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    vi.resetModules();
    const fresh = await import('./store');
    expect(getItem).not.toHaveBeenCalled();
    expect(fresh.getState().docs).toEqual({});
    expect(document.documentElement.dataset.theme).toBeUndefined();

    fresh.initStore();
    expect(fresh.getState().docs[id].title).toBe('Chapter');
    expect(document.documentElement.dataset.theme).toBe('dark');
    getItem.mockRestore();
    delete document.documentElement.dataset.theme;
  });

  it('starts only once, however often initStore is called', async () => {
    const listen = vi.spyOn(window, 'addEventListener');
    vi.resetModules();
    const fresh = await import('./store');
    fresh.initStore();
    fresh.initStore();
    expect(listen.mock.calls.filter(([type]) => type === 'storage')).toHaveLength(1);
    listen.mockRestore();
  });
});

describe('documents (browser)', () => {
  it('creates a document and remembers it across restarts', async () => {
    const id = await store.actions.createDoc('Chapter');
    await startApp();
    expect(store.getState().docs[id].title).toBe('Chapter');
  });

  it('two documents created together are separate', async () => {
    const [a, b] = await Promise.all([store.actions.createDoc(), store.actions.createDoc()]);
    expect(a).not.toBe(b);
    store.actions.saveContent(a, paragraph('first'), 1, 1);
    store.actions.saveContent(b, paragraph('second'), 1, 1);
    await startApp();
    expect(JSON.stringify(store.getState().docs[a].content)).toContain('first');
    expect(JSON.stringify(store.getState().docs[b].content)).toContain('second');
  });

  it('remembers the last document opened', async () => {
    const id = await store.actions.createDoc();
    expect(store.getState().settings.lastEditedId).toBe(id);
  });

  it('deleting keeps the daily count', async () => {
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 5, 5);
    await store.actions.deleteDoc(id);
    expect(store.getState().docs[id]).toBeUndefined();
    expect(today()).toBe(5);
  });

  it('clears the last-edited document when it is deleted', async () => {
    const id = await store.actions.createDoc();
    await store.actions.deleteDoc(id);
    expect(store.getState().settings.lastEditedId).toBeNull();
  });

  it('rebaseline changes the count without crediting words', async () => {
    const id = await store.actions.createDoc();
    store.actions.rebaseline(id, 100);
    expect(store.getState().docs[id].wordCount).toBe(100);
    expect(today()).toBe(0);
  });
});

describe("today's count", () => {
  it('adds up saves', async () => {
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 3, 3);
    store.actions.saveContent(id, paragraph('x'), 5, 2);
    expect(today()).toBe(5);
  });

  it('survives a restart', async () => {
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 3, 3);
    await startApp();
    expect(today()).toBe(3);
  });

  it('never goes below zero', async () => {
    const id = await store.actions.createDoc();
    store.actions.saveContent(id, paragraph('x'), 3, 3);
    store.actions.saveContent(id, paragraph(''), 0, -10);
    expect(today()).toBe(0);
  });

  it('importing credits the whole document to today', async () => {
    await store.actions.importDoc('Imported', paragraph('x'), 250);
    expect(today()).toBe(250);
  });
});

describe('settings', () => {
  it('saves goals per month, defaulting to 50,000', () => {
    const { settings } = store.getState();
    expect(store.goalFor(settings, '2026-11')).toBe(50000);
    store.actions.setGoal('2026-11', 1000.4);
    expect(store.goalFor(store.getState().settings, '2026-11')).toBe(1000);
    expect(store.goalFor(store.getState().settings, '2026-12')).toBe(50000);
  });

  it("goals can't be negative", () => {
    store.actions.setGoal('2026-11', -5);
    expect(store.goalFor(store.getState().settings, '2026-11')).toBe(0);
  });

  it('applies the theme to the page and remembers it', async () => {
    store.actions.setTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    delete document.documentElement.dataset.theme;
    await startApp();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('leaves the theme to the system until one is chosen', () => {
    expect(store.getState().settings.theme).toBeNull();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  describe('custom formats', () => {
    const format = {
      id: 'f1', name: 'AO3 style', indentIn: 0, lineSpacing: 1.5, spaceBetweenPt: 12,
      blankLine: false, flushAfterBreaks: false, font: null, fontSizePt: null,
    };

    it('start with none', () => {
      expect(store.getState().settings.customFormats).toEqual([]);
    });

    it('are saved, and remembered across restarts', async () => {
      store.actions.saveCustomFormat(format);
      store.actions.saveCustomFormat({ ...format, id: 'f2', name: 'Second' });
      await startApp();
      expect(store.getState().settings.customFormats.map((f) => f.name)).toEqual(['AO3 style', 'Second']);
    });

    it('saving one with the same id replaces it, in place', () => {
      store.actions.saveCustomFormat(format);
      store.actions.saveCustomFormat({ ...format, id: 'f2', name: 'Second' });
      store.actions.saveCustomFormat({ ...format, name: 'Renamed', indentIn: 0.3 });
      expect(store.getState().settings.customFormats).toMatchObject([{ id: 'f1', name: 'Renamed', indentIn: 0.3 }, { id: 'f2' }]);
    });

    it('are cleaned up when saved', () => {
      expect(store.actions.saveCustomFormat({ ...format, name: '  Spaced  ', indentIn: 5 })).toMatchObject({ name: 'Spaced', indentIn: 1.5 });
      expect(() => store.actions.saveCustomFormat({ ...format, name: '' })).toThrow('needs a name');
    });

    it('can be deleted', async () => {
      store.actions.saveCustomFormat(format);
      store.actions.deleteCustomFormat('f1');
      await startApp();
      expect(store.getState().settings.customFormats).toEqual([]);
    });

    it('damaged ones in storage are dropped, and the rest kept', async () => {
      localStorage.setItem('authorsnote:settings', JSON.stringify({ customFormats: [format, { id: 'bad' }, 'junk'] }));
      await startApp();
      expect(store.getState().settings.customFormats).toEqual([format]);
      localStorage.setItem('authorsnote:settings', JSON.stringify({ customFormats: 'not a list' }));
      await startApp();
      expect(store.getState().settings.customFormats).toEqual([]);
    });

    it('settings saved before custom formats existed still load', async () => {
      localStorage.setItem('authorsnote:settings', JSON.stringify({ weekStartsOn: 1, theme: null }));
      await startApp();
      expect(store.getState().settings).toMatchObject({ weekStartsOn: 1, customFormats: [] });
    });
  });

  it('remembers typewriter mode, which starts off', async () => {
    expect(store.getState().settings.typewriterMode).toBe(false);
    store.actions.setTypewriterMode(true);
    await startApp();
    expect(store.getState().settings.typewriterMode).toBe(true);
    store.actions.setTypewriterMode(false);
    await startApp();
    expect(store.getState().settings.typewriterMode).toBe(false);
    localStorage.setItem('authorsnote:settings', JSON.stringify({ typewriterMode: 'yes' }));
    await startApp();
    expect(store.getState().settings.typewriterMode).toBe(false); // only a real true counts
  });

  it('remembers the sprint length, within limits, starting at 15 minutes', async () => {
    expect(store.getState().settings.sprintMinutes).toBe(15);
    store.actions.setSprintMinutes(25);
    await startApp();
    expect(store.getState().settings.sprintMinutes).toBe(25);
    store.actions.setSprintMinutes(0);
    expect(store.getState().settings.sprintMinutes).toBe(1);
    store.actions.setSprintMinutes(9999);
    expect(store.getState().settings.sprintMinutes).toBe(180);
    localStorage.setItem('authorsnote:settings', JSON.stringify({ sprintMinutes: 'long' }));
    await startApp();
    expect(store.getState().settings.sprintMinutes).toBe(15);
  });

  it('remembers which side a side by side document opens on', async () => {
    expect(store.getState().settings.splitSide).toBe('right');
    store.actions.setSplitSide('left');
    await startApp();
    expect(store.getState().settings.splitSide).toBe('left');
    localStorage.setItem('authorsnote:settings', JSON.stringify({ splitSide: 'middle' }));
    await startApp();
    expect(store.getState().settings.splitSide).toBe('right');
  });

  it('remembers the side by side widths, within limits', async () => {
    expect(store.getState().settings.splitRatio).toBe(0.5);
    store.actions.setSplitRatio(0.35);
    await startApp();
    expect(store.getState().settings.splitRatio).toBe(0.35);
    store.actions.setSplitRatio(0.01);
    expect(store.getState().settings.splitRatio).toBe(0.2);
    store.actions.setSplitRatio(5);
    expect(store.getState().settings.splitRatio).toBe(0.8);
    localStorage.setItem('authorsnote:settings', JSON.stringify({ splitRatio: 'wide' }));
    await startApp();
    expect(store.getState().settings.splitRatio).toBe(0.5);
  });

  it("remembers \"Don't show this again\" on the text message tip", async () => {
    expect(store.getState().settings.chatTipHidden).toBe(false);
    store.actions.setChatTipHidden(true);
    await startApp();
    expect(store.getState().settings.chatTipHidden).toBe(true);
  });

  it('applyMetrics replaces counts and goals', () => {
    store.actions.applyMetrics({ '2026-11-01': 7 }, { '2026-11': 9 });
    expect(store.getState().daily).toEqual({ '2026-11-01': 7 });
    expect(store.getState().settings.goals).toEqual({ '2026-11': 9 });
  });

  it('shows an error when storage is full, rather than failing silently', async () => {
    const id = await store.actions.createDoc();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    store.actions.saveContent(id, paragraph('x'), 1, 1);
    expect(store.getState().problems.map((p) => p.message).join('\n')).toContain('Browser storage is full');
  });
});

describe('projects (browser)', () => {
  it('creates one and remembers it across restarts', async () => {
    const id = await store.actions.createProject('Novel', 'A long one');
    await startApp();
    expect(store.getState().projects[id]).toMatchObject({ name: 'Novel', description: 'A long one', status: 'ready' });
  });

  it('a document made in a project belongs to it', async () => {
    const p = await store.actions.createProject('Novel', '');
    const d = await store.actions.createDoc(undefined, undefined, undefined, p);
    expect(store.getState().docs[d].projectId).toBe(p);
  });

  it('counts words per project', async () => {
    const a = await store.actions.createProject('A', '');
    const b = await store.actions.createProject('B', '');
    const inA = await store.actions.createDoc(undefined, undefined, undefined, a);
    const inB = await store.actions.createDoc(undefined, undefined, undefined, b);
    store.actions.saveContent(inA, paragraph('x'), 10, 10);
    store.actions.saveContent(inB, paragraph('x'), 3, 3);
    const { docLog } = store.getState();
    expect(store.projectDaily(docLog, a)[todayKey()]).toBe(10);
    expect(store.projectDaily(docLog, b)[todayKey()]).toBe(3);
    expect(today()).toBe(13);
  });

  it("moving a document brings its words", async () => {
    const p = await store.actions.createProject('Novel', '');
    const d = await store.actions.createDoc();
    store.actions.saveContent(d, paragraph('x'), 6, 6);
    await store.actions.moveDocToProject(d, p);
    expect(store.projectDaily(store.getState().docLog, p)[todayKey()]).toBe(6);
    await store.actions.moveDocToProject(d, null);
    expect(store.projectDaily(store.getState().docLog, p)[todayKey()]).toBeUndefined();
  });

  it("a deleted document's words still count towards its project", async () => {
    const p = await store.actions.createProject('Novel', '');
    const d = await store.actions.createDoc(undefined, undefined, undefined, p);
    store.actions.saveContent(d, paragraph('x'), 6, 6);
    await store.actions.deleteDoc(d);
    expect(store.projectDaily(store.getState().docLog, p)[todayKey()]).toBe(6);
  });

  it('counts imports towards the project', async () => {
    const p = await store.actions.createProject('Novel', '');
    await store.actions.importDoc('Imported', paragraph('x'), 40, p);
    expect(store.projectDaily(store.getState().docLog, p)[todayKey()]).toBe(40);
  });

  it("a project's day never shows below zero", () => {
    const log = { d: { projectId: 'p', days: { '2026-11-01': -5 } } };
    expect(store.projectDaily(log, 'p')['2026-11-01']).toBe(0);
  });

  it('adds up several documents, and ignores other projects', () => {
    const log = {
      a: { projectId: 'p', days: { '2026-11-01': 5 } },
      b: { projectId: 'p', days: { '2026-11-01': 2, '2026-11-02': 1 } },
      c: { projectId: 'q', days: { '2026-11-01': 100 } },
    };
    expect(store.projectDaily(log, 'p')).toEqual({ '2026-11-01': 7, '2026-11-02': 1 });
  });

  it('goals are per project, defaulting to 50,000', async () => {
    const p = await store.actions.createProject('Novel', '');
    store.actions.setProjectGoal(p, '2026-11', 2000);
    const project = store.getState().projects[p];
    expect(store.projectGoalFor(project, '2026-11')).toBe(2000);
    expect(store.projectGoalFor(project, '2026-12')).toBe(50000);
    expect(store.goalFor(store.getState().settings, '2026-11')).toBe(50000);
  });

  it('deleting a project can keep its documents', async () => {
    const p = await store.actions.createProject('Novel', '');
    const d = await store.actions.createDoc(undefined, undefined, undefined, p);
    await store.actions.deleteProject(p, { keepDocs: true });
    expect(store.getState().projects[p]).toBeUndefined();
    expect(store.getState().docs[d].projectId).toBeNull();
  });

  it('deleting a project can remove its documents, keeping daily counts', async () => {
    const p = await store.actions.createProject('Novel', '');
    const d = await store.actions.createDoc(undefined, undefined, undefined, p);
    store.actions.saveContent(d, paragraph('x'), 4, 4);
    await store.actions.deleteProject(p, { keepDocs: false });
    expect(store.getState().docs[d]).toBeUndefined();
    expect(today()).toBe(4);
  });
});
