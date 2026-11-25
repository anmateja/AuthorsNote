// Desktop: Remove from list keeps the file (with the latest text); Delete sends it to the Recycle Bin.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createRequire } from 'node:module';
const APP = process.argv[2] ?? process.cwd();
const bin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-remove-'));
const results = [];
const check = (n, ok, d = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? `  (${d})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const app = await electron.launch({ executablePath: bin, args: [APP, `--user-data-dir=${path.join(root, 'p')}`], cwd: APP });
try {
  await app.evaluate(({ app: a, dialog, shell }, d) => {
    a.setPath('documents', d);
    globalThis.__next = {};
    dialog.showOpenDialog = async () => ({ canceled: !globalThis.__next.open, filePaths: globalThis.__next.open ?? [] });
    // Stand-in for the Recycle Bin: move the file into a folder we can inspect.
    shell.trashItem = async (p) => {
      const fs = process.getBuiltinModule('node:fs'); const path = process.getBuiltinModule('node:path');
      const bin = path.join(d, '..', 'RecycleBin'); fs.mkdirSync(bin, { recursive: true });
      fs.renameSync(p, path.join(bin, path.basename(p)));
    };
  }, path.join(root, 'Documents'));
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  const dir = path.join(root, 'Documents', 'AuthorsNote');
  const rows = () => page.locator('.doc-list li').allInnerTexts();
  const today = async () => (await page.locator('.stat').first().innerText()).split('\n')[1];
  const dialogs = [];
  page.on('dialog', async (d) => { dialogs.push(d.message()); await d.accept(); });

  // Two documents, typed into.
  for (const [title, text] of [['Keep me', 'This file must survive.'], ['Bin me', 'This one goes to the bin.']]) {
    await page.getByRole('button', { name: 'New', exact: true }).click();
    await page.locator('.title-input').fill(title);
    await page.locator('.title-input').press('Enter');
    await page.locator('.ProseMirror').click();
    await page.keyboard.type(text);
    await page.getByRole('link', { name: 'Home' }).click(); // leave right away: the last save is still pending
    await page.waitForSelector('.doc-list');
  }
  const keepFile = path.join(dir, 'Keep me.nwd');
  const binFile = path.join(dir, 'Bin me.nwd');
  const todayBefore = await today();

  // Remove from list.
  await page.getByRole('button', { name: 'Remove Keep me from list' }).click();
  await wait(600);
  check('confirmation names the file and says it stays', dialogs.at(-1)?.includes('The file stays at:') && dialogs.at(-1).includes(keepFile), dialogs.at(-1)?.replace(/\n+/g, ' / '));
  check('document leaves the list', !(await rows()).some((r) => r.includes('Keep me')));
  check('its file is still there', fs.existsSync(keepFile));
  check('…with the latest text (pending save finished first)', fs.existsSync(keepFile) && fs.readFileSync(keepFile, 'utf8').includes('must survive'));
  check("today's count is unchanged", (await today()) === todayBefore, `${todayBefore} → ${await today()}`);

  // Open it again: back in the list, no extra words.
  await app.evaluate((_e, p) => { globalThis.__next = { open: [p] }; }, keepFile);
  await page.getByText('Open document', { exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.ProseMirror')?.textContent?.includes('must survive'));
  await page.getByRole('link', { name: 'Home' }).click();
  await page.waitForSelector('.doc-list');
  check('reopening brings it back without adding words', (await rows()).some((r) => r.includes('Keep me')) && (await today()) === todayBefore);

  // Delete: file goes to the Recycle Bin.
  await page.getByRole('button', { name: 'Delete Bin me' }).click();
  await wait(600);
  check('delete confirmation points to Remove from list', dialogs.at(-1)?.includes('Recycle Bin') && dialogs.at(-1).includes('use Remove from list instead'));
  check('deleted file is moved to the Recycle Bin', !fs.existsSync(binFile) && fs.existsSync(path.join(root, 'Documents', '..', 'RecycleBin', 'Bin me.nwd')));
  check('deleted document leaves the list', !(await rows()).some((r) => r.includes('Bin me')));

  // Missing file: only Remove from list is offered.
  fs.rmSync(keepFile);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].reload());
  await page.waitForSelector('.doc-list');
  await wait(500);
  const row = page.locator('.doc-list li', { hasText: 'Keep me' });
  check('missing file: Remove from list, no Delete', (await row.getByRole('button', { name: /Remove .* from list/ }).count()) === 1 && (await row.getByRole('button', { name: /^Delete / }).count()) === 0);
} catch (e) {
  check('test run completed', false, e.stack?.split('\n').slice(0, 3).join(' / '));
} finally {
  console.log(results.join('\n'));
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
}
