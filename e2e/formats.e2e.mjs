// Tests document formats in the real desktop app: the Format menu, the layout
// the editor shows, undo, saving to the document's file, and reopening.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nanowriter-formats-'));
const docs = path.join(root, 'Documents');
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ')})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const app = await electron.launch({ executablePath: electronBin, args: [APP, `--user-data-dir=${path.join(root, 'profile')}`], cwd: APP });
try {
  await app.evaluate(({ app: a }, dir) => a.setPath('documents', dir), docs);
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  await page.getByText('New document', { exact: true }).click();
  await page.waitForSelector('.ProseMirror');

  const prose = page.locator('.ProseMirror');
  const paragraphs = prose.locator(':scope > p');
  const statusBar = () => page.locator('.status-bar').innerText();
  const formatButton = page.getByRole('button', { name: /^Document format/ });
  const style = (i, prop) => paragraphs.nth(i).evaluate((el, p) => getComputedStyle(el)[p], prop);
  const docFile = () => {
    const files = fs.readdirSync(docs, { recursive: true }).filter((f) => f.endsWith('.nwd'));
    return files.length === 1 ? fs.readFileSync(path.join(docs, files[0]), 'utf8') : '';
  };
  const choose = async (label) => {
    await formatButton.click();
    await page.getByRole('menuitemradio', { name: new RegExp(`^${label}`) }).click();
  };

  // Three paragraphs, with a blank line after the first, typed for real.
  await prose.click();
  await page.keyboard.type('One');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Two two');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Three');
  await wait(800);
  const today = (await statusBar()).match(/([\d,]+) written today/)?.[1];

  check('starts with no format', (await formatButton.innerText()).trim() === 'Format', await formatButton.innerText());
  await formatButton.click();
  const items = await page.getByRole('menuitemradio').allInnerTexts();
  check('the menu lists the three formats', ['Fanfic format', 'Manuscript format', 'Book format'].every((l, i) => items[i]?.startsWith(l)), items.join(' | '));
  await page.keyboard.press('Escape');
  check('Esc closes the menu', (await page.getByRole('menuitemradio').count()) === 0);

  await choose('Manuscript format');
  check('manuscript removes the blank line', (await paragraphs.count()) === 3, String(await paragraphs.count()));
  check('the button shows the format', (await formatButton.innerText()).trim() === 'Manuscript format');
  check('the editor shows the format', (await prose.getAttribute('data-format')) === 'manuscript');
  check('paragraphs are indented half an inch', (await style(0, 'textIndent')) === '48px' && (await style(2, 'textIndent')) === '48px', await style(0, 'textIndent'));
  check('lines are double-spaced', (await style(1, 'lineHeight')) === `${parseFloat(await style(1, 'fontSize')) * 2}px`, await style(1, 'lineHeight'));
  check('no gap between paragraphs', (await style(1, 'marginTop')) === '0px', await style(1, 'marginTop'));
  check('says what it did', (await page.locator('.notice').innerText()).includes('Changed to manuscript format: removed 1 blank line'));
  check('word count is unchanged', (await statusBar()).includes('4 words in document'), await statusBar());
  check("today's count is unchanged", (await statusBar()).includes(`${today} written today`), await statusBar());

  await wait(1200);
  check('the format is saved in the file', docFile().includes('"format":"manuscript"'));

  await prose.click();
  await page.keyboard.press('Control+z');
  check('Ctrl+Z undoes the format and the tidying', (await prose.getAttribute('data-format')) === null && (await paragraphs.count()) === 4);
  check('the button shows no format again', (await formatButton.innerText()).trim() === 'Format');

  await choose('Book format');
  check('book: no indent on the first paragraph', (await style(0, 'textIndent')) === '0px', await style(0, 'textIndent'));
  check('book: small indents after that', (await style(1, 'textIndent')) === '24px', await style(1, 'textIndent'));
  check('book: one and a half spacing', (await style(1, 'lineHeight')) === `${parseFloat(await style(1, 'fontSize')) * 1.5}px`, await style(1, 'lineHeight'));

  await choose('Fanfic format');
  check('fanfic puts blank lines back', (await paragraphs.count()) === 5, String(await paragraphs.count()));
  check('fanfic has no indents', (await style(0, 'textIndent')) === '0px');

  await choose('Book format');
  await wait(1200);
  check('the file has the latest format', docFile().includes('"format":"book"'));

  // Leave and come back: the format comes back with the document.
  await page.locator('.brand').click();
  await page.waitForSelector('.doc-list');
  await page.locator('.doc-list li .doc-link').first().click();
  await page.waitForSelector('.ProseMirror');
  check('reopening keeps the format', (await prose.getAttribute('data-format')) === 'book');
  check('reopening shows it on the button', (await formatButton.innerText()).trim() === 'Book format');
  check('reopening keeps the text', (await prose.innerText()).replace(/\s+/g, ' ').trim() === 'One Two two Three', await prose.innerText());
} catch (e) {
  results.push(`FAIL  threw: ${e.message}`);
} finally {
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(results.join('\n'));
