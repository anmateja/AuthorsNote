// Tests two documents side by side in the real desktop app: opening the second
// one, the shared toolbar and status bar following the side in use, dragging
// the divider with the mouse, each side saving to its own file, and closing a side.
// Pass a folder as the third argument to keep screenshots there.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const SHOTS = process.argv[3];
const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nanowriter-split-'));
const docs = path.join(root, 'Documents');
const results = [];
const check = (name, ok, detail = '') =>
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ')})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const app = await electron.launch({ executablePath: electronBin, args: [APP, `--user-data-dir=${path.join(root, 'profile')}`], cwd: APP });
  await app.evaluate(({ app: a }, dir) => a.setPath('documents', dir), docs);
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.waitForSelector('.topbar');
  return { app, page };
}

const fileText = (name) => {
  const file = fs.readdirSync(docs, { recursive: true }).find((f) => path.basename(f) === `${name}.nwd`);
  return file ? fs.readFileSync(path.join(docs, file), 'utf8') : '';
};

let app;
let page;
try {
  ({ app, page } = await launch());
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

  // Two documents, typed and named for real.
  const newDoc = async (title, text) => {
    const before = await page.evaluate(() => location.hash);
    await page.getByRole('button', { name: 'New', exact: true }).click();
    await page.waitForFunction((hash) => location.hash !== hash && location.hash.includes('/write/'), before);
    await page.waitForSelector('.ProseMirror');
    await wait(300); // the new editor takes the cursor a moment after opening
    const input = page.getByLabel('Document title');
    await input.fill(title);
    await input.press('Enter');
    await wait(200); // Enter hands the cursor back to the page
    await page.keyboard.type(text);
    await wait(900);
  };
  await newDoc('Outline', 'Mara gets the message. She ignores it.');
  await newDoc('Draft', 'The rain had not stopped for three days.');

  const panes = page.locator('.pane');
  const left = page.getByRole('region', { name: 'Left document' });
  const right = page.getByRole('region', { name: 'Right document' });
  const statusBar = () => page.locator('.status-bar').innerText();
  const width = async (pane) => (await pane.boundingBox()).width;

  check('one document fills the page', (await panes.count()) === 1 && (await page.getByRole('separator').count()) === 0);
  await page.getByRole('button', { name: /Side by side/ }).click();
  const items = await page.getByRole('menuitem').allInnerTexts();
  check('the menu lists the other document', items.length === 1 && items[0].trim() === 'Outline', items.join('|'));
  await page.getByRole('menuitem', { name: 'Outline' }).click();
  await right.waitFor();
  await wait(300);

  check('both documents show', (await left.locator('.ProseMirror').innerText()).includes('The rain')
    && (await right.locator('.ProseMirror').innerText()).includes('Mara gets'));
  check('there is one toolbar and one status bar', (await page.getByRole('toolbar').count()) === 1 && (await page.locator('.status-bar').count()) === 1);
  const total = (await width(left)) + (await width(right));
  check('the sides start equal', Math.abs((await width(left)) - (await width(right))) < 12, `${await width(left)} / ${await width(right)}`);
  check('the left side is the active one', (await left.getAttribute('class')).includes('active'),
    await page.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className}`));
  check('the status bar shows the left document', (await statusBar()).includes('Draft') && (await statusBar()).includes('8 words in document'), await statusBar());
  await shot('1-side-by-side');

  // Work in the right side: status bar, toolbar and saving follow it.
  const today = Number((await statusBar()).match(/([\d,]+) written today/)[1]);
  await right.locator('.ProseMirror').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Then the flood.');
  check('the status bar follows the side you type in', (await statusBar()).includes('Outline') && (await statusBar()).includes('10 words in document'), await statusBar());
  check("today's count includes it", (await statusBar()).includes(`${today + 3} written today`), await statusBar());
  check('the active side is marked', (await right.getAttribute('class')).includes('active') && !(await left.getAttribute('class')).includes('active'));
  await page.keyboard.press('Control+a');
  await page.getByRole('button', { name: 'Bold (Ctrl+B)' }).click();
  check('the toolbar formats the right side', (await right.locator('.ProseMirror strong').count()) === 1 && (await left.locator('.ProseMirror strong').count()) === 0);
  await page.keyboard.press('Control+f');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Find'); // the find box takes the cursor a moment after opening
  await page.keyboard.type('flood');
  check('Ctrl+F searches the right side', (await page.locator('.find-count').innerText()).endsWith('of 1') && (await right.locator('.find-match').count()) === 1,
    `${await page.locator('.find-count').innerText()} | find=${await page.getByLabel('Find', { exact: true }).inputValue()} | right=${await right.locator('.find-match').count()} left=${await left.locator('.find-match').count()} | ${await right.locator('.ProseMirror').innerText()}`);
  await left.locator('.ProseMirror').click();
  check('going to the other side closes find', (await page.locator('.find-bar').count()) === 0 && (await right.locator('.find-match').count()) === 0);
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Nobody slept.');
  await wait(1200);
  check('the left side saves to its own file', fileText('Draft').includes('Nobody slept') && !fileText('Draft').includes('flood'));
  check('the right side saves to its own file', fileText('Outline').includes('Then the flood') && !fileText('Outline').includes('Nobody'));

  // Drag the divider with the mouse.
  const divider = page.getByRole('separator', { name: 'Resize the two documents' });
  const box = await divider.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x - 150, y, { steps: 5 });
  await page.mouse.move(box.x - 280, y, { steps: 5 });
  await page.mouse.up();
  const share = (await width(left)) / total;
  check('dragging the divider resizes the sides', Math.abs(share - 0.3) < 0.02, share.toFixed(3));
  check('the text was not selected by the drag', (await page.evaluate(() => getSelection().toString())) === '');
  await shot('2-resized');
  await page.mouse.move(40, y);
  await page.mouse.down();
  await page.mouse.up();
  await divider.dblclick();
  check('double-click makes them equal again', Math.abs((await width(left)) / total - 0.5) < 0.02);
  await divider.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  check('the arrow keys resize too', Math.abs((await width(left)) / total - 0.6) < 0.02, ((await width(left)) / total).toFixed(3));

  // The widths and both documents survive a restart.
  const url = await page.evaluate(() => location.hash);
  await app.close();
  ({ app, page } = await launch());
  await page.evaluate((hash) => { location.hash = hash; }, url);
  await page.getByRole('region', { name: 'Right document' }).waitFor();
  await wait(300);
  const l2 = page.getByRole('region', { name: 'Left document' });
  const r2 = page.getByRole('region', { name: 'Right document' });
  const w2 = (await width(l2)) / ((await width(l2)) + (await width(r2)));
  check('after a restart, the widths are remembered', Math.abs(w2 - 0.6) < 0.02, w2.toFixed(3));
  check('and both documents kept their words', (await l2.locator('.ProseMirror').innerText()).includes('Nobody slept')
    && (await r2.locator('.ProseMirror').innerText()).includes('Then the flood'));

  // Close the left side: the right document carries on alone.
  await page.getByRole('button', { name: 'Close Draft' }).click();
  await wait(300);
  check('closing a side leaves the other', (await page.locator('.pane').count()) === 1
    && (await page.locator('.ProseMirror').innerText()).includes('Then the flood'));
  check('with no divider', (await page.getByRole('separator').count()) === 0);
  check('and Side by side is offered again', await page.getByRole('button', { name: /Side by side/ }).isVisible());
  await shot('3-closed');

  // Opening the other document on the left this time.
  const newLeft = page.getByRole('region', { name: 'Left document' });
  const newRight = page.getByRole('region', { name: 'Right document' });
  await page.getByRole('button', { name: /Side by side/ }).click();
  await page.getByRole('menuitemradio', { name: 'Left' }).click();
  await shot('4-side-choice');
  await page.getByRole('menuitem', { name: 'Draft' }).click();
  await newLeft.waitFor();
  await wait(300);
  check('a document can open on the left', (await newLeft.locator('.ProseMirror').innerText()) !== (await newRight.locator('.ProseMirror').innerText())
    && (await newRight.locator('.ProseMirror').innerText()).includes('Then the flood'));
  check('the left one really is on the left', (await newLeft.boundingBox()).x < (await newRight.boundingBox()).x);
  check('the document in use stays the active side', (await newRight.getAttribute('class')).includes('active'));
  await page.keyboard.type(' Still typing.');
  await wait(300);
  check('and keeps the cursor', (await newRight.locator('.ProseMirror').innerText()).includes('Still typing.'));
  await shot('5-opened-left');
} catch (e) {
  results.push(`FAIL  threw: ${e.message}`);
} finally {
  await app?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(results.join('\n'));
