// The real app: two new documents created at the same moment must not share a file.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const bin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-newdocs-'));
const results = [];
const check = (n, ok, d = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? `  (${d})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const app = await electron.launch({ executablePath: bin, args: [APP, `--user-data-dir=${path.join(root, 'p')}`], cwd: APP });
try {
  await app.evaluate(({ app: a }, d) => a.setPath('documents', d), path.join(root, 'Documents'));
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  const folder = path.join(root, 'Documents', 'AuthorsNote');

  // Windows dialogs are titled with the app's name; the saved data folder must not move with it.
  check('the app is named AuthorsNote (for dialog titles)', (await app.evaluate(({ app: a }) => a.getName())) === 'AuthorsNote');
  check('the data folder is still the one given', (await app.evaluate(({ app: a }) => a.getPath('userData'))) === path.join(root, 'p'));
  check('the window has the AuthorsNote title', (await page.title()) === 'AuthorsNote', await page.title());

  // A Documents\NaNo Writer folder from before the rename keeps being used, until there's a new one.
  fs.mkdirSync(path.join(root, 'Documents', 'NaNo Writer'), { recursive: true });
  check('an existing NaNo Writer folder is still the default', (await page.evaluate(() => window.desktop.defaultDocsDir())) === path.join(root, 'Documents', 'NaNo Writer'));
  fs.rmdirSync(path.join(root, 'Documents', 'NaNo Writer'));
  check('otherwise the default is Documents\\AuthorsNote', (await page.evaluate(() => window.desktop.defaultDocsDir())) === folder);

  await page.getByRole('button', { name: 'New', exact: true }).dblclick();
  await page.waitForSelector('.ProseMirror');
  await wait(600);
  const docFiles = () => fs.readdirSync(folder).filter((f) => f.endsWith('.an'));
  const files = docFiles().sort();
  check('a double-click on New makes two separate files', files.join() === 'Untitled document (2).an,Untitled document.an', files.join());

  // Write different text in each, through the Home list.
  await page.locator('.brand').click();
  await page.waitForSelector('.doc-list');
  const rows = page.locator('.doc-list li .doc-link');
  check('both are listed', (await rows.count()) === 2);
  for (const [i, text] of [[0, 'text for the first'], [1, 'text for the second']]) {
    await page.locator('.doc-list li .doc-link').nth(i).click();
    await page.waitForSelector('.ProseMirror');
    await page.locator('.ProseMirror').click();
    await page.keyboard.type(text);
    await page.locator('.brand').click();
    await page.waitForSelector('.doc-list');
  }
  // Saves reach the disk a moment after the page asks, and how long that takes depends on the machine.
  const savedTexts = () => docFiles().map((f) => JSON.stringify(JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')).content));
  const keepsOwnText = () => savedTexts().some((s) => s.includes('text for the first')) && savedTexts().some((s) => s.includes('text for the second'));
  for (let waited = 0; waited < 8000 && !keepsOwnText(); waited += 200) await wait(200);
  check('each file keeps its own text', keepsOwnText(), docFiles().map((f) => f + ': ' + savedTexts()[docFiles().indexOf(f)].slice(0, 120)).join(' ; '));
} catch (e) {
  check('test run completed', false, e.stack?.split('\n').slice(0, 3).join(' / '));
} finally {
  console.log(results.join('\n'));
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
}
