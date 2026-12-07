// Tests composing a new draft in the real desktop app, with the plan's two test drafts:
// choosing from the Versions panel, the Web Worker really running, the composition sitting beside the
// document, a restart midway with thinning, the scene view, and the finished draft with word counts unchanged.
// Pass a folder as the third argument to keep screenshots there.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const SHOTS = process.argv[3];
const require = createRequire(path.join(APP, 'package.json'));
const electronBin = require('electron');
const drafts = JSON.parse(fs.readFileSync(path.join(APP, 'test', 'fixtures', 'longest-night.json'), 'utf8'));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nanowriter-compose-'));
const docs = path.join(root, 'Documents');
const folder = path.join(docs, 'AuthorsNote');
const results = [];
const check = (name, ok, detail = '') =>
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ')})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const app = await electron.launch({ executablePath: electronBin, args: [APP, `--user-data-dir=${path.join(root, 'profile')}`], cwd: APP });
  await app.evaluate(({ app: a }, dir) => a.setPath('documents', dir), docs);
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.waitForSelector('.topbar');
  page.on('dialog', (d) => d.accept());
  return { app, page };
}

/** A real file, as if written earlier, so its text is exactly the draft's. */
function writeDoc(title, content) {
  fs.mkdirSync(folder, { recursive: true });
  const words = content.flatMap((n) => n.content?.[0].text.split(/\s+/) ?? []).length;
  fs.writeFileSync(path.join(folder, `${title}.nwd`), JSON.stringify({
    format: 'nanowriter', version: 1, title, content: { type: 'doc', content }, wordCount: words, createdAt: 1, updatedAt: 1,
  }));
}

let app;
let page;
try {
  ({ app, page } = await launch());
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
  const card = (text) => page.locator('.compose-card').filter({ hasText: text }).first();
  const pick = async (text, choice) => {
    await card(text).getByRole('radio', { name: new RegExp(`^${choice}`) }).check();
    await wait(150);
  };
  const summary = () => page.locator('.compose-summary [role=status]').innerText();
  const todayWords = async () => Number((await page.locator('.status-bar').innerText()).match(/([\d,]+) written today/)?.[1].replace(/,/g, '') ?? -1);
  const matched = () => page.waitForFunction(() => {
    const status = document.querySelector('.compose-summary [role=status]');
    return status && !status.textContent.includes('Matching');
  });

  await app.close();
  writeDoc('Draft one', drafts.draft1);
  writeDoc('Draft two', drafts.draft2);
  ({ app, page } = await launch());
  // The same way a file double-clicked in Explorer arrives.
  for (const title of ['Draft two', 'Draft one']) {
    await app.evaluate(({ BrowserWindow }, file) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', file), path.join(folder, `${title}.nwd`));
    await page.waitForFunction((wanted) => document.querySelector('.title-input')?.value === wanted, title);
    await wait(300);
  }
  const file = path.join(folder, 'Draft one.nwd');
  const sidecar = `${file}.history`;
  const wordsBefore = await todayWords();

  // ---------- starting ----------
  await page.getByRole('button', { name: /Versions/ }).click();
  await page.getByRole('button', { name: 'Compose a new draft…' }).click();
  await page.getByRole('button', { name: 'Start composing' }).waitFor();
  check('it needs another draft first', await page.getByRole('button', { name: 'Start composing' }).isDisabled());
  await page.getByLabel('Other draft').selectOption(await page.locator('#compose-other option', { hasText: 'Draft two' }).getAttribute('value'));
  await shot('compose-setup');
  // Record whether matching really happens in a worker, since one that can't start falls back quietly.
  await page.evaluate(() => {
    window.__workers = [];
    const Real = window.Worker;
    window.Worker = class extends Real {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', () => window.__workers.push('answered'));
        this.addEventListener('error', (e) => window.__workers.push(`failed: ${e.message}`));
      }
    };
  });
  await page.getByRole('button', { name: 'Start composing' }).click();
  await matched();
  check('matching runs in a Web Worker', (await page.evaluate(() => window.__workers)).includes('answered'), await page.evaluate(() => window.__workers.join()));
  check('it says how many differences there are', /^0 of \d+ differences chosen/.test(await summary()), await summary());
  check('the rename is mentioned', await page.getByText(/Tilly became Tamsin in 6 passages/).isVisible());
  check('a merge is found', await card('The Yule log').getByText('Paragraphs joined into one').isVisible());
  check('a split is found', await card('The hound on the step').getByText('One paragraph split in the other draft').isVisible());
  check('a move is found', await card('Marigold thought about').getByText(/^Probably moved/).isVisible());
  await shot('compose-passages');

  const composeFiles = () => (fs.existsSync(sidecar) ? fs.readdirSync(sidecar).filter((f) => f.startsWith('compose-')) : []);
  check('the composition sits beside the document', composeFiles().length === 2, composeFiles().join(', '));

  // ---------- choosing, and the duplicate warning ----------
  await pick('She thought, too', 'Other');
  check('a moved passage kept twice gets a warning', await card('She thought, too').getByText(/kept in both of its places/).isVisible());
  await pick('Marigold thought about', 'Other');
  check('the warning goes once only one is kept', await card('She thought, too').getByText(/kept in both of its places/).count() === 0);
  await pick('The dog stayed', 'Other');
  await pick('"And if I cannot?"', 'Other');
  await pick('"Then we\'ll both find out,"', 'Other');
  await card('"Four,"').focus();
  await page.keyboard.press('2');
  await wait(150);
  check('a number key chooses', await card('"Four,"').getByRole('radio', { name: /^Other/ }).isChecked());
  await page.getByRole('button', { name: 'Scenes' }).click();
  await page.getByLabel(/Scene marker/).fill('~❄~');
  await page.getByLabel(/Scene marker/).press('Enter');
  await page.getByText(/ of 21 differences chosen/).waitFor();
  check('the marker splits the scenes', await page.locator('.compose-scene').count() === 4, await page.locator('.compose-scene').count());
  await shot('compose-scenes');
  await wait(500);

  // ---------- stopping midway ----------
  await app.close();
  // Nothing a composition relies on is a version, so thinning everything takes nothing from it.
  ({ app, page } = await launch());
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Clear recovery points' }).click();
  await page.getByText(/ and 0 recovery points\./).waitFor();
  await page.getByRole('link', { name: 'Write' }).click();
  await page.waitForSelector('.ProseMirror');
  await page.getByRole('button', { name: /Versions/ }).click();
  await page.getByRole('button', { name: 'Continue composing…' }).click();
  await matched();
  check('after a restart, the scene view is back', await page.getByRole('button', { name: 'Scenes' }).getAttribute('aria-pressed') === 'true');
  check('after a restart, so is the marker', await page.getByLabel(/Scene marker/).inputValue() === '~❄~');
  await page.getByRole('button', { name: 'Passages' }).click();
  check('after a restart, the choices are back', await card('The dog stayed').getByRole('radio', { name: /^Other/ }).isChecked());
  check('the marker is saved in the document', JSON.parse(fs.readFileSync(file, 'utf8')).sceneMarker === '~❄~');

  // ---------- finishing ----------
  await page.getByRole('button', { name: 'Finish…' }).click();
  const dialog = page.getByRole('dialog');
  check('finishing says what stays as the base', await dialog.getByText(/not yet chosen, and will stay as the base/).isVisible());
  check('finishing mentions continuity', await dialog.getByText(/Read the result through/).isVisible());
  await shot('compose-finish');
  await dialog.getByRole('button', { name: 'Build the new draft' }).click();
  await page.getByText('Your new draft is ready').waitFor();
  await wait(800);
  const text = await page.locator('.ProseMirror').first().innerText();
  check('the chosen passages are in', text.includes('answered to Cake') && text.includes('And if I cannot?') && text.includes('She thought, too'));
  check('passages not chosen stay as the base', text.includes('The snow came early') && !text.includes('Winter arrived'));
  check('a moved passage appears once', (text.match(/ginger cakes in the shape of hounds/g) ?? []).length === 1);
  check("today's words haven't changed", (await todayWords()) === wordsBefore, `${wordsBefore} / ${await todayWords()}`);
  await shot('compose-result');

  const index = JSON.parse(fs.readFileSync(path.join(sidecar, 'index.json'), 'utf8'));
  const names = index.versions.filter((v) => v.kind === 'saved').map((v) => v.name);
  check('a saved version on each side', names.includes('Before composing') && names.includes('After composing'), names.join(', '));
  check('the composition has gone', composeFiles().length === 0, composeFiles().join(', '));

  await page.keyboard.press('Control+z');
  await wait(300);
  const undone = await page.locator('.ProseMirror').first().innerText();
  check('Ctrl+Z brings the old text back', !undone.includes('answered to Cake') && undone.includes('Tilly named him Sleet'));
  check('undoing leaves the count alone', (await todayWords()) === wordsBefore);
} catch (e) {
  check('the run finished', false, e.message);
} finally {
  await app?.close().catch(() => {});
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* a folder in the temp directory, so it does no harm */ }
}
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
