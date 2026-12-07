// Tests find and replace in the real desktop app, with real key presses,
// and checks that a replacement reaches the document's file on disk.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nanowriter-find-'));
const docs = path.join(root, 'Documents');
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const app = await electron.launch({ executablePath: electronBin, args: [APP, `--user-data-dir=${path.join(root, 'profile')}`], cwd: APP });
try {
  await app.evaluate(({ app: a }, dir) => a.setPath('documents', dir), docs);
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  await page.getByText('New document', { exact: true }).click();
  await page.waitForSelector('.ProseMirror');

  const prose = page.locator('.ProseMirror');
  const statusBar = () => page.locator('.status-bar').innerText();
  const counter = () => page.locator('.find-count').innerText();
  const docFiles = () => fs.readdirSync(docs, { recursive: true }).filter((f) => f.endsWith('.nwd'));

  await prose.click();
  await page.keyboard.type('Maya met Al. Also Maya left.');
  await wait(800);
  const before = await statusBar();
  const today = before.match(/([\d,]+) written today/)?.[1];

  await page.keyboard.press('Control+f');
  check('Ctrl+F opens the bar in the app', await page.getByLabel('Find', { exact: true }).isVisible());
  check('typing goes to the Find box', await page.getByLabel('Find', { exact: true }).evaluate((el) => el === document.activeElement));

  await page.keyboard.type('maya');
  check('counts matches', (await counter()).endsWith('of 2'), await counter());
  check('highlights matches', (await page.locator('.find-match').count()) === 2);
  check('highlights one current match', (await page.locator('.find-current').count()) === 1);

  const first = await counter();
  await page.keyboard.press('Enter');
  check('Enter moves to another match', (await counter()) !== first);

  await page.getByLabel('Replace with').fill('Mary Jane');
  await page.getByRole('button', { name: 'Replace all' }).click();
  await wait(1200);
  check('Replace all renames', (await prose.innerText()).trim() === 'Mary Jane met Al. Also Mary Jane left.', await prose.innerText());
  check('says what it did', (await page.locator('.notice').innerText()).includes('Replaced 2 matches'));
  check('word count goes up', (await statusBar()).includes('8 words in document'), await statusBar());
  check("today's count stays the same", (await statusBar()).includes(`${today} written today`), await statusBar());

  const files = docFiles();
  const onDisk = fs.readFileSync(path.join(docs, files[0]), 'utf8');
  check('saved to the file', files.length === 1 && onDisk.includes('Mary Jane') && !onDisk.includes('Maya'));

  await page.getByLabel('Find', { exact: true }).press('Escape');
  check('Esc closes the bar', (await page.locator('.find-bar').count()) === 0);
  check('highlights are gone', (await page.locator('.find-match').count()) === 0);
  await prose.click();
  await page.keyboard.press('Control+z');
  await wait(1200);
  check('Ctrl+Z undoes all of it', (await prose.innerText()).trim() === 'Maya met Al. Also Maya left.', await prose.innerText());
  check('undo reaches the file', fs.readFileSync(path.join(docs, files[0]), 'utf8').includes('Maya'));
  check("undo leaves today's count alone", (await statusBar()).includes(`${today} written today`), await statusBar());

  // With text selected, the selected words fill the box. Typing straight away must still
  // replace them whole. Losing the race was rare, so this needs many tries to catch it.
  const lost = [];
  for (let round = 0; round < 40; round++) {
    await prose.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+f');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Find');
    await page.keyboard.type('flood');
    const typed = await page.getByLabel('Find', { exact: true }).inputValue();
    if (typed !== 'flood') lost.push(typed);
    await page.keyboard.press('Escape');
  }
  check('typing straight after Ctrl+F keeps every letter', lost.length === 0, lost.join(', '));
} catch (e) {
  results.push(`FAIL  threw: ${e.message}`);
} finally {
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(results.join('\n'));
