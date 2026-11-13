// Tests custom formats in the real desktop app: making one from the Format menu
// with real typing, the layout it gives, the copy saved in the document's file,
// a restart, and editing and deleting it in Settings.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nanowriter-customformats-'));
const docs = path.join(root, 'Documents');
const results = [];
const check = (name, ok, detail = '') =>
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ')})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const app = await electron.launch({ executablePath: electronBin, args: [APP, `--user-data-dir=${path.join(root, 'profile')}`], cwd: APP });
  await app.evaluate(({ app: a }, dir) => a.setPath('documents', dir), docs);
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  return { app, page };
}

const docFile = () => {
  const files = fs.readdirSync(docs, { recursive: true }).filter((f) => f.endsWith('.nwd'));
  return files.length === 1 ? JSON.parse(fs.readFileSync(path.join(docs, files[0]), 'utf8')) : null;
};
const savedFormat = () => {
  const doc = docFile();
  const content = doc?.content ?? doc;
  return content?.attrs?.customFormat ?? null;
};

let app;
let page;
try {
  ({ app, page } = await launch());
  await page.getByText('New document', { exact: true }).click();
  await page.waitForSelector('.ProseMirror');

  const prose = () => page.locator('.ProseMirror');
  const para = (i) => prose().locator(':scope > p').nth(i);
  const style = (i, prop) => para(i).evaluate((el, p) => getComputedStyle(el)[p], prop);
  const formatButton = () => page.getByRole('button', { name: /^Document format/ });

  await prose().click();
  await page.keyboard.type('One');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Two two');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Three');
  await wait(800);

  // Make a format, typing into the form as a writer would.
  await formatButton().click();
  await page.getByRole('menuitem', { name: 'Create custom format…' }).click();
  const dialog = page.getByRole('dialog', { name: 'New custom format' });
  check('the form opens', await dialog.isVisible());
  check('typing goes to the name', await dialog.getByLabel('Name').evaluate((el) => el === document.activeElement));
  await page.keyboard.type('Posting');
  await dialog.getByLabel('Font').selectOption({ label: 'Georgia' });
  await dialog.getByLabel('Size').selectOption({ label: '14 pt' });
  await dialog.getByLabel('First-line indent (inches)').fill('0.3');
  await dialog.getByLabel('Line spacing').selectOption({ label: 'Double' });
  await dialog.getByLabel('Space between paragraphs (points)').fill('12');
  const preview = dialog.locator('.format-preview p').nth(1);
  check('the preview shows the indent', (await preview.evaluate((el) => getComputedStyle(el).textIndent)) === '28.8px');
  check('the preview shows the font', (await preview.evaluate((el) => getComputedStyle(el).fontFamily)).startsWith('Georgia'));
  await dialog.getByRole('button', { name: 'Save and use' }).click();
  check('the form closes', (await page.getByRole('dialog').count()) === 0);

  check('the button shows its name', (await formatButton().innerText()).trim() === 'Posting');
  check('blank lines are removed', (await prose().locator(':scope > p').count()) === 3);
  check('the font is Georgia', (await style(0, 'fontFamily')).startsWith('Georgia'), await style(0, 'fontFamily'));
  check('the size is 14pt', Math.abs(parseFloat(await style(0, 'fontSize')) - 18.67) < 0.1, await style(0, 'fontSize'));
  check('paragraphs are indented 0.3 inch', (await style(1, 'textIndent')) === '28.8px', await style(1, 'textIndent'));
  check('12pt between paragraphs', (await style(1, 'marginTop')) === '16px', await style(1, 'marginTop'));
  check('double-spaced', Math.abs(parseFloat(await style(1, 'lineHeight')) - 2 * parseFloat(await style(1, 'fontSize'))) < 0.1, await style(1, 'lineHeight'));

  await wait(1200);
  check('the file holds a copy of the format', savedFormat()?.name === 'Posting' && savedFormat()?.indentIn === 0.3);

  // Restart: the saved format and the document's layout both come back.
  await app.close();
  ({ app, page } = await launch());
  await page.locator('.doc-list li .doc-link').first().click();
  await page.waitForSelector('.ProseMirror');
  check('after a restart, the document keeps its format', (await formatButton().innerText()).trim() === 'Posting');
  check('after a restart, the layout is the same', (await style(1, 'textIndent')) === '28.8px');
  await formatButton().click();
  check('after a restart, the format is in the menu', (await page.getByRole('menuitemradio', { name: /^Posting/ }).getAttribute('aria-checked')) === 'true');
  await page.keyboard.press('Escape');

  // Edit it in Settings: the document keeps its copy until the format is chosen again.
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Edit Posting' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit Posting' });
  await edit.getByLabel('First-line indent (inches)').fill('0.5');
  await edit.getByLabel('No indent after a heading or scene break').check();
  await edit.getByRole('button', { name: 'Save' }).click();
  check('Settings shows the edit', (await page.locator('.custom-format-list').innerText()).includes('0.5" indents'));
  await page.goBack();
  await page.waitForSelector('.ProseMirror');
  check('the document keeps the old version', (await style(1, 'textIndent')) === '28.8px', await style(1, 'textIndent'));
  await formatButton().click();
  await page.getByRole('menuitemradio', { name: /^Posting/ }).click();
  check('choosing it again brings the document up to date', (await style(1, 'textIndent')) === '48px', await style(1, 'textIndent'));
  check('with no indent on the first paragraph', (await style(0, 'textIndent')) === '0px', await style(0, 'textIndent'));

  // Delete it: the document still keeps its layout.
  await page.getByRole('link', { name: 'Settings' }).click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Delete Posting' }).click();
  check('Settings no longer lists it', (await page.locator('.custom-format-list').count()) === 0);
  await page.goBack();
  await page.waitForSelector('.ProseMirror');
  check('the document keeps its layout after the format is deleted', (await style(1, 'textIndent')) === '48px');
  check('and still shows its name', (await formatButton().innerText()).trim() === 'Posting');
  await formatButton().click();
  check('the menu no longer offers it', (await page.getByRole('menuitemradio', { name: /^Posting/ }).count()) === 0);
} catch (e) {
  results.push(`FAIL  threw: ${e.message}`);
} finally {
  await app?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(results.join('\n'));
