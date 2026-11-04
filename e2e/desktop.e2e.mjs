// End-to-end test of the packaged-mode desktop app (dist/ + electron/), using
// throwaway profile and documents folders. Native dialogs are stubbed.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const require = createRequire(path.join(APP, 'package.json'));
const electronBin = require('electron');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nanowriter-e2e-'));
const profile = path.join(root, 'profile');
const documents = path.join(root, 'Documents');
const otherDir = path.join(root, 'Novels');
fs.mkdirSync(documents, { recursive: true });
fs.mkdirSync(otherDir, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const textOf = (doc) => JSON.stringify(doc.content);

async function launch(extraArgs = []) {
  const app = await electron.launch({
    executablePath: electronBin,
    args: [APP, `--user-data-dir=${profile}`, ...extraArgs],
    cwd: APP,
  });
  // Point "Documents" at the temp folder and stub the dialogs and Recycle Bin.
  await app.evaluate(({ app: a, dialog }, { documents }) => {
    a.setPath('documents', documents);
    globalThis.__next = {};
    dialog.showSaveDialog = async () => ({ canceled: !globalThis.__next.save, filePath: globalThis.__next.save });
    dialog.showOpenDialog = async () => ({ canceled: !globalThis.__next.open, filePaths: globalThis.__next.open ?? [] });
  }, { documents });
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  return { app, page };
}
const nextDialog = (app, answer) => app.evaluate((_e, a) => { globalThis.__next = a; }, answer);

try {
  // ---------- first run ----------
  let { app, page } = await launch();
  check('profile is isolated', (await app.evaluate(({ app: a }) => a.getPath('userData'))) === profile);

  // New document → file in Documents\NaNo Writer
  await page.getByText('New document', { exact: true }).click();
  await page.waitForSelector('.ProseMirror');
  const defaultDir = path.join(documents, 'NaNo Writer');
  const untitled = path.join(defaultDir, 'Untitled document.nwd');
  check('new document saved in default folder', fs.existsSync(untitled), untitled);

  // Type → saved to file, counted for today
  await page.locator('.ProseMirror').click();
  await page.keyboard.type('The rain fell on the old house all night long.');
  await wait(1200);
  const saved = readJson(untitled);
  check('typing is saved to the file', textOf(saved).includes('old house') && saved.wordCount === 10, `wordCount ${saved.wordCount}`);
  check('status bar counts today', (await page.locator('.status-bar').innerText()).includes('10 written today'));
  check('header names the file', (await page.locator('.save-state').innerText()).includes('Untitled document.nwd'));

  // Rename title → file renamed
  await page.locator('.title-input').fill('My Novel');
  await page.locator('.title-input').press('Enter');
  await wait(800);
  const novel = path.join(defaultDir, 'My Novel.nwd');
  check('renaming the title renames the file', fs.existsSync(novel) && !fs.existsSync(untitled));
  check('renamed file keeps the text', textOf(readJson(novel)).includes('old house') && readJson(novel).title === 'My Novel');

  // Save As → new location becomes the document's file
  const saveAsPath = path.join(otherDir, 'Draft 2.nwd');
  await nextDialog(app, { save: saveAsPath });
  await page.getByRole('button', { name: 'Save as…' }).click();
  await wait(800);
  check('Save As writes the chosen file', fs.existsSync(saveAsPath) && textOf(readJson(saveAsPath)).includes('old house'));
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Morning came.');
  await wait(1200);
  check('later edits go to the Save As file', textOf(readJson(saveAsPath)).includes('Morning came'));
  check('original file is left as it was', !textOf(readJson(novel)).includes('Morning came'));

  // Export via the Save dialog's "Save as type"
  const exportPath = path.join(otherDir, 'Draft 2.docx');
  await nextDialog(app, { save: exportPath });
  await page.getByRole('button', { name: 'Export…' }).click();
  await wait(2500);
  const exported = fs.existsSync(exportPath) ? fs.readFileSync(exportPath) : null;
  check('export writes a .docx where chosen', !!exported && exported.subarray(0, 2).toString() === 'PK', exportPath);

  // Settings: change default folder → next new document goes there
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.waitForSelector('.path-box');
  check('settings shows the default folder', (await page.locator('.path-box').innerText()).includes(defaultDir));
  await nextDialog(app, { open: [otherDir] });
  await page.getByRole('button', { name: 'Change…' }).click();
  await page.waitForFunction((dir) => document.querySelector('.path-box')?.textContent?.includes(dir), otherDir);
  check('settings shows the chosen folder', true);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.waitForSelector('.ProseMirror');
  check('new document uses the chosen folder', fs.existsSync(path.join(otherDir, 'Untitled document.nwd')));

  // Open an existing .nwd that isn't in the list yet
  const outside = path.join(root, 'Outside.nwd');
  fs.writeFileSync(outside, JSON.stringify({
    format: 'nanowriter', version: 1, title: 'Outside', wordCount: 3, createdAt: 1, updatedAt: 1,
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Found in Explorer' }] }] },
  }));
  await nextDialog(app, { open: [outside] });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu', 'open'));
  await page.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent?.includes('Found in Explorer'));
  const todayAfterOpen = await page.locator('.status-bar').innerText();
  check('File › Open opens a .nwd without crediting words', /(^|\D)12 written today/.test(todayAfterOpen), todayAfterOpen.replace(/\n/g, ' | '));

  await app.close();

  // ---------- second run: remembers where documents are ----------
  fs.rmSync(path.join(otherDir, 'Untitled document.nwd')); // simulate a file deleted in Explorer
  ({ app, page } = await launch());
  await page.waitForSelector('.doc-list');
  await wait(500);
  const list = await page.locator('.doc-list').innerText();
  check('restart lists documents with their folders', list.includes('My Novel') && list.includes(otherDir) && list.includes(root));
  check('deleted file is flagged', list.includes('File not found'));
  await page.getByText('My Novel').first().click();
  await page.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent?.includes('Morning came'));
  check('reopening loads the text from its file', true);
  await app.close();

  // ---------- "Open with" / double-click: path on the command line ----------
  ({ app, page } = await launch([outside]));
  await page.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent?.includes('Found in Explorer'), null, { timeout: 8000 });
  check('a .nwd passed on the command line opens', true);
  await app.close();
} catch (e) {
  check('test run completed', false, e.stack?.split('\n').slice(0, 3).join(' / '));
} finally {
  console.log(results.join('\n'));
  fs.rmSync(root, { recursive: true, force: true });
}
