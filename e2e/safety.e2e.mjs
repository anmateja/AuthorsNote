// Tests what protects a writer's work and computer in the real desktop app: a save that
// can't reach the disk stops the window closing, and the window stays on the app's own page.
import { _electron as electron } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const APP = process.argv[2] ?? process.cwd();
const require = createRequire(path.join(APP, 'package.json'));
const electronBin = require('electron');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nanowriter-safety-'));
const profile = path.join(root, 'profile');
const documents = path.join(root, 'Documents');
fs.mkdirSync(documents, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const launched = [];

async function launch() {
  const app = await electron.launch({
    executablePath: electronBin,
    args: [APP, `--user-data-dir=${profile}`],
    cwd: APP,
  });
  launched.push(app.process());
  await app.evaluate(({ app: a, dialog }, { documents: dir }) => {
    a.setPath('documents', dir);
    globalThis.__prompts = [];
    globalThis.__answer = 1; // Keep it open
    dialog.showMessageBox = async (_win, options) => {
      globalThis.__prompts.push(options);
      return { response: globalThis.__answer, checkboxChecked: false };
    };
  }, { documents });
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  return { app, page };
}

const closeWindow = (app) => app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.close(); });
const prompts = (app) => app.evaluate(() => globalThis.__prompts.map((p) => ({ message: p.message, detail: p.detail, buttons: p.buttons })));
const closes = (app) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(false), 15_000);
  app.process().once('exit', () => { clearTimeout(timer); resolve(true); });
});

try {
  // ---------- a save that can't reach the disk ----------
  const { app, page } = await launch();
  await page.getByRole('button', { name: 'New' }).first().click();
  await page.waitForSelector('.ProseMirror');
  await page.locator('.title-input').fill('Chapter');
  await page.locator('.title-input').blur();
  await page.click('.ProseMirror');
  await page.keyboard.type('the words that matter');
  const file = path.join(documents, 'AuthorsNote', 'Chapter.nwd');
  for (let i = 0; i < 50 && !(fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('that matter')); i++) await wait(100);
  check('the document saves normally at first', fs.readFileSync(file, 'utf8').includes('that matter'));

  // A folder in the file's place: writing fails however many times it's tried.
  fs.rmSync(file);
  fs.mkdirSync(file);
  await page.click('.ProseMirror');
  await page.keyboard.type(' and more');
  const said = await page.getByText('Not saved').waitFor({ timeout: 10_000 }).then(() => true, () => false);
  check('the page says it is not saved', said);

  const exitedEarly = closes(app);
  await closeWindow(app);
  const prompted = await Promise.race([
    (async () => { for (;;) { if ((await prompts(app).catch(() => [])).length) return true; await wait(200); } })(),
    exitedEarly.then(() => false),
  ]);
  check('closing asks first, instead of losing the words', prompted);
  if (!prompted) throw new Error('the window closed without asking');

  const [prompt] = await prompts(app);
  check('it names the document', `${prompt.message} ${prompt.detail}`.includes('Chapter'));
  check('it offers to try again, stay, or close anyway',
    prompt.buttons.length === 3 && /try again/i.test(prompt.buttons[0]) && /close anyway/i.test(prompt.buttons[2]), prompt.buttons.join(', '));
  await wait(500);
  check('keeping it open keeps it open', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 1));

  // The problem clears, and closing again writes the words and closes.
  fs.rmdirSync(file);
  const exited = closes(app);
  await closeWindow(app);
  check('once the save can work, closing again closes', await exited);
  check('and the words reached the disk', fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('and more'));

  // ---------- closing anyway ----------
  const second = await launch();
  await second.page.locator('.doc-list').getByText('Chapter').click();
  await second.page.waitForSelector('.ProseMirror');
  fs.rmSync(file);
  fs.mkdirSync(file);
  await second.page.click('.ProseMirror');
  await second.page.keyboard.type(' lost');
  await second.page.getByText('Not saved').waitFor({ timeout: 10_000 });
  await second.app.evaluate(() => { globalThis.__answer = 2; });
  const closedAnyway = closes(second.app);
  await closeWindow(second.app);
  check('the writer can choose to close anyway', await closedAnyway);
  fs.rmdirSync(file);

  // ---------- the window stays on the app's own page ----------
  // Last, as the test driver goes on waiting for a navigation that was refused.
  const third = await launch();
  const appUrl = third.page.url().split('#')[0];
  const evil = path.join(root, 'evil.html');
  fs.writeFileSync(evil, '<!doctype html><title>Not the app</title><p>Not the app</p>');
  await third.page.evaluate((url) => { window.location.href = url; }, pathToFileURL(evil).href);
  await wait(1000);
  const shown = await third.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getURL());
  check("a local page can't take over the window", shown.split('#')[0] === appUrl, shown);
} catch (e) {
  results.push(`FAIL  crashed: ${e.message}`);
}

// The whole tree, as Electron's helper processes outlive its main one on Windows.
for (const child of launched) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
console.log(results.join('\n'));
await wait(500);
try {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
} catch { /* only a temporary folder */ }
process.exit(0);
