// Tests the desktop right-click menu with real mouse clicks and the real clipboard.
// The native menu is captured instead of shown; its items are "clicked" by
// calling the same click handlers (or, for Cut/Copy/Paste roles, the same
// webContents commands) that Windows would.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'authorsnote-ctx-'));
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const app = await electron.launch({ executablePath: electronBin, args: [APP, `--user-data-dir=${path.join(root, 'profile')}`], cwd: APP });
try {
  await app.evaluate(({ app: a, Menu }, docs) => {
    a.setPath('documents', docs);
    globalThis.__menus = [];
    Menu.buildFromTemplate = (template) => {
      globalThis.__menus.push(template);
      return { popup() {} };
    };
  }, path.join(root, 'Documents'));
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');

  /** Labels of the menus built since last asked (roles shown as their role name). */
  const takeMenus = () => app.evaluate(() => globalThis.__menus.splice(0).map((t) => t.map((i) => i.role ?? i.label ?? i.type)));
  /** Right-clicks, then returns the menu that was built (or null). */
  const rightClick = async (x, y) => {
    await app.evaluate(() => { globalThis.__menus = []; });
    await page.mouse.click(x, y, { button: 'right' });
    await wait(400);
    return app.evaluate(() => {
      const t = globalThis.__menus.at(-1);
      globalThis.__last = t;
      return t ? t.map((i) => i.role ?? i.label ?? i.type) : null;
    });
  };
  /** Chooses an item from the last menu, as clicking it would. */
  const choose = (name) => app.evaluate(({ BrowserWindow }, n) => {
    const item = globalThis.__last.find((i) => (i.role ?? i.label) === n);
    if (!item) throw new Error(`No menu item ${n}`);
    if (item.role) BrowserWindow.getAllWindows()[0].webContents[item.role]();
    else item.click();
  }, name);
  const wordPoint = (word) => page.evaluate((w) => {
    const ed = document.querySelector('.ProseMirror').editor;
    const i = ed.state.doc.textContent.indexOf(w);
    const c = ed.view.coordsAtPos(i + 1 + Math.floor(w.length / 2));
    return { x: c.left, y: (c.top + c.bottom) / 2 };
  }, word);
  const selectWord = (word) => page.evaluate((w) => {
    const ed = document.querySelector('.ProseMirror').editor;
    const i = ed.state.doc.textContent.indexOf(w);
    ed.commands.setTextSelection({ from: i + 1, to: i + 1 + w.length });
    ed.commands.focus();
  }, word);
  const docText = () => page.evaluate(() => document.querySelector('.ProseMirror').textContent);
  const today = async () => Number((await page.locator('.status-bar').innerText()).match(/([\d,]+) written today/)?.[1]);
  const docWords = async () => Number((await page.locator('.status-bar').innerText()).match(/([\d,]+) words? (?:in document|selected)/)?.[1]);

  check('plain page text: no menu', (await rightClick(300, 20)) === null);

  await page.getByText('New document', { exact: true }).click();
  await page.locator('.ProseMirror').click();
  await page.keyboard.type('The quick brown fox jumps over teh lazy dog. ');
  await wait(1500);

  // 1. Correct word, nothing selected.
  await page.evaluate(() => document.querySelector('.ProseMirror').editor.commands.setTextSelection(1));
  let p = await wordPoint('quick');
  let m = await rightClick(p.x, p.y);
  check('editor, no selection: Cut / Copy / Paste / Select All', JSON.stringify(m) === JSON.stringify(['cut', 'copy', 'paste', 'separator', 'selectAll']), JSON.stringify(m));
  check("the app's own menu doesn't appear on the desktop", (await page.locator('.context-menu').count()) === 0);

  // 2. Misspelled word: suggestions first, then edit commands, every time.
  p = await wordPoint('teh');
  // The spell checker depends on the machine, and on GitHub's it sometimes never flags anything, however
  // long it's given. That's no fault of the app's, so there it's noted and these checks are skipped. If the
  // word is flagged but the menu is wrong, that is the app's fault, so that fails everywhere.
  for (let tries = 0; tries < 40; tries++) {
    m = await rightClick(p.x, p.y);
    if (m?.includes('Add to dictionary')) break;
    await wait(500);
  }
  if (m?.includes('Add to dictionary') || !process.env.CI) {
    check('misspelled word: suggestions + Add to dictionary', m?.includes('the') && m.includes('Add to dictionary'), JSON.stringify(m));
    check('…then Cut / Copy / Paste', m?.join().includes('cut,copy,paste'));
    m = await rightClick(p.x, p.y);
    check('second right-click on it still shows suggestions', m?.includes('the'), JSON.stringify(m));
    // Only if it's there, so that a failure above doesn't stop the checks below from running.
    if (m?.includes('the')) {
      await choose('the');
      await wait(300);
      check('choosing a suggestion fixes the word', (await docText()).includes('over the lazy'), await docText());
    }
  } else {
    results.push('NOTE  the spell checker never flagged a misspelled word on this machine, so the spelling checks were skipped');
  }

  // 3. Selected text in the document: Delete commands appear.
  await selectWord('brown fox');
  p = await wordPoint('brown');
  m = await rightClick(p.x, p.y);
  check('selection: Delete N words + Delete, keep word credit', m?.includes('Delete 2 words') && m.includes('Delete, keep word credit'), JSON.stringify(m));

  // 4. Delete, keep word credit (from the menu) → document shrinks, today doesn't.
  let [t0, w0] = [await today(), await docWords()];
  await choose('Delete, keep word credit');
  await wait(400);
  check('menu "Delete, keep word credit" keeps today', !(await docText()).includes('brown fox') && (await docWords()) === w0 - 2 && (await today()) === t0, `today ${t0}→${await today()}, doc ${w0}→${await docWords()}`);

  // 5. Delete (from the menu) → subtracts.
  await selectWord('quick');
  p = await wordPoint('quick');
  await rightClick(p.x, p.y);
  [t0] = [await today()];
  await choose('Delete 1 word');
  await wait(400);
  check('menu "Delete" subtracts from today', !(await docText()).includes('quick') && (await today()) === t0 - 1, `${t0}→${await today()}`);

  // 6. Cut → clipboard, counts as a deletion.
  await selectWord('jumps');
  p = await wordPoint('jumps');
  await rightClick(p.x, p.y);
  [t0] = [await today()];
  await choose('cut');
  await wait(400);
  const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
  check('Cut removes text and puts it on the clipboard', !(await docText()).includes('jumps') && clip === 'jumps', clip);
  check('Cut counts as a normal deletion', (await today()) === t0 - 1);

  // 7. Paste → replaces the selection, keeps formatting.
  await app.evaluate(({ clipboard, ClipboardItem }) => clipboard.write([new ClipboardItem({ 'text/plain': 'red', 'text/html': '<strong>red</strong>' })]));
  await selectWord('lazy');
  p = await wordPoint('lazy');
  await rightClick(p.x, p.y);
  await choose('paste');
  await wait(400);
  const json = await page.evaluate(() => JSON.stringify(document.querySelector('.ProseMirror').editor.getJSON()));
  check('Paste replaces the selection', /(the|teh) red dog/.test(await docText()), await docText());
  check('Paste keeps formatting', json.includes('"marks":[{"type":"bold"}]') && json.includes('"text":"red"'));

  // 8. Title box: edit commands but no Delete commands.
  await page.locator('.title-input').fill('A title');
  await page.locator('.title-input').selectText();
  const tb = await page.locator('.title-input').boundingBox();
  m = await rightClick(tb.x + 15, tb.y + tb.height / 2);
  check('title box: edit commands, no Delete commands', m?.includes('paste') && !m.some((i) => String(i).startsWith('Delete')), JSON.stringify(m));
  await takeMenus();
} catch (e) {
  check('test run completed', false, e.stack?.split('\n').slice(0, 3).join(' / '));
} finally {
  console.log(results.join('\n'));
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
}
