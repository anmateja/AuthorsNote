// Tests version history in the real desktop app: saving from the panel and the menu's
// shortcut, the sidecar folder on disk, previewing, comparing, restoring with word counts unchanged,
// undoing a restore, history following a rename, deleting a version, focus mode, restarting,
// the recovery points saved on closing, after a forced quit, before a large deletion and
// before Replace all, keeping one, and Settings' figures.
// Pass a folder as the third argument to keep screenshots there.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const SHOTS = process.argv[3];
const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nanowriter-versions-'));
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

let app;
let page;
try {
  ({ app, page } = await launch());
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
  const mainText = () => page.locator('.doc-body > .paper-scroll .ProseMirror').innerText();
  const panel = () => page.getByRole('complementary', { name: 'Versions' });
  const todayWords = async () => Number((await page.locator('.status-bar').innerText()).match(/([\d,]+) written today/)[1].replace(/,/g, ''));
  const openDialog = () => page.getByRole('dialog', { name: 'Save version' });
  const saveVersion = async (name) => {
    await panel().getByRole('button', { name: 'Save version…' }).click();
    await openDialog().getByLabel('Name').fill(name);
    await openDialog().getByRole('button', { name: 'Save version' }).click();
    await panel().getByText(name, { exact: true }).first().waitFor();
  };

  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.waitForSelector('.ProseMirror');
  await wait(300);
  await page.getByLabel('Document title').fill('Chapter');
  await page.getByLabel('Document title').press('Enter');
  await wait(300);
  await page.keyboard.type('The first draft of this.');
  await wait(600);

  const file = path.join(folder, 'Chapter.nwd');
  const sidecar = `${file}.history`;
  check('no history folder before the first version', fs.existsSync(file) && !fs.existsSync(sidecar));

  // ---------- saving ----------
  await page.getByRole('button', { name: /Versions/ }).click();
  await panel().waitFor();
  check('an empty list explains what versions are for', await panel().getByText('Save a version to mark a point').isVisible());
  await saveVersion('First draft');
  await wait(300);
  const historyId = JSON.parse(fs.readFileSync(file, 'utf8')).historyId;
  const index = JSON.parse(fs.readFileSync(path.join(sidecar, 'index.json'), 'utf8'));
  check('the history folder sits beside the document', fs.existsSync(sidecar));
  check('the document and its folder share an ID', !!historyId && index.historyId === historyId, `${historyId} / ${index.historyId}`);
  check('the snapshot is a compressed file', fs.readdirSync(sidecar).filter((f) => f.endsWith('.json.gz')).length === 1);
  await shot('versions-panel');

  await page.locator('.doc-body > .paper-scroll .ProseMirror').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Then many more words were written here.');
  await wait(600);

  // Simulated keys don't reach native menu shortcuts, so check the shortcut is on the item, then click that.
  const menuItem = (menu, label) => app.evaluate(({ Menu }, [m, l]) => {
    const parent = Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === m);
    const item = parent.submenu.items.find((i) => i.label.replace('&', '') === l);
    if (!item) return null;
    item.click();
    return { accelerator: item.accelerator ?? null };
  }, [menu, label]);

  const versionsItem = await menuItem('View', 'Versions');
  await wait(200);
  check('View › Versions closes the panel', !!versionsItem && await page.locator('.version-panel').count() === 0);
  await menuItem('View', 'Versions');
  await panel().waitFor();
  check('View › Versions opens it again', await panel().isVisible());

  const saveItem = await menuItem('File', 'Save version…');
  check('File › Save version has its shortcut', saveItem?.accelerator === 'F5', JSON.stringify(saveItem));
  await openDialog().getByLabel('Name').waitFor();
  check('File › Save version opens the save dialog', await openDialog().isVisible());
  await openDialog().getByLabel('Name').fill('First draft');
  check('a repeated name is mentioned', await openDialog().getByText('Another version has this name').isVisible());
  await openDialog().getByLabel('Name').fill('Second draft');
  await openDialog().getByRole('button', { name: 'Save version' }).click();
  await panel().getByText('Second draft').waitFor();
  const newest = panel().locator('.version-entry').first();
  check('an entry shows its words and what changed', /\+7/.test(await newest.innerText()) && /first draft of this/.test(await newest.innerText()), await newest.innerText());

  // The notice floats over the page, and goes by itself.
  const editorTop = async () => (await page.locator('.doc-body').boundingBox()).y;
  const withNotice = await editorTop();
  check('a notice shows over the page', await page.locator('.notice').isVisible());
  await page.locator('.notice').waitFor({ state: 'detached', timeout: 7000 });
  check('and goes by itself, without moving the page', await editorTop() === withNotice, `${withNotice} → ${await editorTop()}`);

  // Text that's in no version yet, which only a recovery point can keep.
  await page.locator('.doc-body > .paper-scroll .ProseMirror').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Unsaved ending.');
  await wait(600);
  const counted = await todayWords();

  // ---------- previewing ----------
  await panel().getByRole('button', { name: 'Preview First draft' }).click();
  await page.locator('.version-preview .ProseMirror').waitFor();
  const previewed = await page.locator('.version-preview .ProseMirror').innerText();
  check('the preview shows the old text', previewed.includes('first draft') && !previewed.includes('many more'), previewed);
  check('the preview is read-only', await page.locator('.version-preview .ProseMirror').getAttribute('contenteditable') === 'false');
  check('the document keeps its text beside it', (await mainText()).includes('many more'));
  const previewBox = await page.locator('.version-preview').boundingBox();
  const mainBox = await page.locator('.doc-body > .paper-scroll').boundingBox();
  const panelBox = await panel().boundingBox();
  // Scrolling the card away lines the draft up with the document, even in a very tall window.
  // Within a pixel: the scroll is set in whole pixels, and text can sit at fractions of one, depending on the display.
  const linedUpWith = ([a, b]) => Math.abs(a - b) <= 1;
  const lineUp = () => page.evaluate(() => {
    const scroller = document.querySelector('.version-preview-scroll');
    document.querySelector('.doc-body > .paper-scroll').scrollTop = 0;
    scroller.scrollTop = document.querySelector('.version-preview-head').offsetHeight;
    const top = (el) => Math.round(el.getBoundingClientRect().top);
    return [top(document.querySelector('.version-preview .ProseMirror')), top(document.querySelector('.doc-body > .paper-scroll .ProseMirror'))];
  });
  const pageWidths = await page.evaluate(() => [...document.querySelectorAll('.doc-body .paper')].map((el) => Math.round(el.getBoundingClientRect().width)));
  check('the draft and the document are the same width, so their lines wrap alike', pageWidths[0] === pageWidths[1], pageWidths.join(' vs '));
  const lined = await lineUp();
  check('scrolling past the card lines the draft up with the document', linedUpWith(lined), lined.join(' vs '));
  await page.setViewportSize({ width: 1500, height: 2400 });
  await wait(100);
  const linedTall = await lineUp();
  check('even in a very tall window', linedUpWith(linedTall), linedTall.join(' vs '));
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.evaluate(() => { document.querySelector('.version-preview-scroll').scrollTop = 0; });
  check('the preview is left of the document, with the list on the right', previewBox.x < mainBox.x && mainBox.x < panelBox.x);
  await shot('versions-preview');
  await wait(600);
  check('previewing changes no counts', await todayWords() === counted);

  // ---------- comparing ----------
  // Record whether the comparison really happens in a worker, since one that can't start falls back quietly.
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
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const compared = page.locator('.version-compare-text');
  await compared.locator('.diff-added').first().waitFor();
  check('comparing runs in a worker', (await page.evaluate(() => window.__workers)).includes('answered'), await page.evaluate(() => window.__workers.join()));
  // This read as empty once on GitHub, with the comparison on screen a moment later. It gets a few
  // seconds, and says what it saw on the way, so that if it happens again there's something to go on.
  const readComparison = () => page.evaluate(() => {
    const box = document.querySelector('.version-compare-text');
    return {
      added: [...document.querySelectorAll('.version-compare-text .diff-added')].map((el) => el.innerText).join(''),
      marks: box?.querySelectorAll('.diff-added').length ?? 'no box',
      text: box?.innerText.slice(0, 80) ?? '',
      busy: document.querySelector('.version-preview')?.innerText.slice(0, 80) ?? 'no preview',
    };
  });
  const startedReading = Date.now();
  const sightings = [];
  let reading = await readComparison();
  while (!reading.added.includes('Unsaved ending') && Date.now() - startedReading < 5000) {
    sightings.push(`${Date.now() - startedReading} ms: ${JSON.stringify(reading)}`);
    await wait(200);
    reading = await readComparison();
  }
  const sawIt = reading.added.includes('Unsaved ending');
  if (sawIt && sightings.length) results.push(`NOTE  the comparison took ${Date.now() - startedReading} ms to read correctly. First saw ${sightings[0]}`);
  check('comparing shows what was added since', sawIt, sawIt ? reading.text : sightings.slice(0, 3).join(' | '));
  check('comparing marks the current change', await compared.locator('.diff-current').count() > 0);
  const cardHeight = await page.evaluate(() => {
    const scroller = document.querySelector('.version-preview-scroll');
    const height = compareCardHeight();
    scroller.scrollTop = height;
    const box = scroller.getBoundingClientRect();
    const nav = document.querySelector('.version-compare-nav').getBoundingClientRect();
    const paper = document.querySelector('.version-preview .paper').getBoundingClientRect();
    scroller.dataset.navVisible = String(nav.bottom <= box.bottom && nav.top >= box.top);
    scroller.dataset.paperAtTop = String(Math.round(paper.top - box.top));
    return height;
    function compareCardHeight() {
      return document.querySelector('.version-preview-head').offsetHeight + document.querySelector('.version-compare-bar').offsetHeight;
    }
  });
  const scrolled = page.locator('.version-preview-scroll');
  check('the comparison card scrolls away with the draft', await scrolled.getAttribute('data-paper-at-top') === '32', `${cardHeight}: ${await scrolled.getAttribute('data-paper-at-top')}`);
  check('while moving between changes stays in reach', await scrolled.getAttribute('data-nav-visible') === 'true');
  await shot('versions-compare-scrolled');
  await page.evaluate(() => { document.querySelector('.version-preview-scroll').scrollTop = 0; });
  const added = compared.locator('.diff-added').first();
  check('added text is underlined, not only coloured', (await added.evaluate((el) => getComputedStyle(el).textDecorationLine)) === 'underline');
  check('added text has a label for screen readers', (await added.evaluate((el) => getComputedStyle(el, '::before').content)).includes('added'));
  check('the labels stay out of the text', !(await compared.innerText()).includes('end added'));
  await shot('versions-compare');
  const picker = page.getByRole('combobox', { name: 'Compare with' });
  await picker.selectOption({ label: await picker.locator('option', { hasText: 'Second draft' }).innerText() });
  await page.getByText(/From First draft to Second draft/).waitFor();
  check('two versions compare from older to newer', !(await compared.innerText()).includes('Unsaved ending'), await compared.innerText());
  await wait(600);
  check('comparing changes no counts', await todayWords() === counted);
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await page.locator('.version-preview .ProseMirror').waitFor();
  check('turning comparing off shows the version again', (await page.locator('.version-preview .ProseMirror').innerText()).includes('first draft'));

  // ---------- restoring ----------
  await page.getByRole('button', { name: 'Restore this version' }).click();
  await page.getByText(/Restored "First draft"/).waitFor();
  check('restoring brings the old text back', (await mainText()) === 'The first draft of this.', await mainText());
  check('restoring closes the preview', await page.locator('.version-preview').count() === 0);
  await wait(700);
  check("restoring doesn't change today's words", await todayWords() === counted, `${counted} → ${await todayWords()}`);
  check('the file holds the restored text', fs.readFileSync(file, 'utf8').includes('first draft') && !fs.readFileSync(file, 'utf8').includes('many more'));
  check('the replaced text was kept as a recovery point', await panel().getByText('Before restoring "First draft"').count() === 1);

  await page.keyboard.press('Control+z');
  await wait(700);
  check('one undo brings the replaced text back', (await mainText()).includes('many more'), await mainText());
  check("undoing doesn't change today's words", await todayWords() === counted);
  await page.keyboard.press('Control+y');
  await wait(700);
  check('redo restores it again', !(await mainText()).includes('many more'));
  check("redoing doesn't change today's words", await todayWords() === counted);

  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Fresh.');
  await wait(600);
  check('writing afterwards counts as usual', await todayWords() === counted + 1, `${counted} → ${await todayWords()}`);

  // ---------- following the document ----------
  await page.getByLabel('Document title').fill('Renamed');
  await page.getByLabel('Document title').press('Enter');
  await wait(500);
  const renamed = path.join(folder, 'Renamed.nwd');
  check('a rename takes the folder along', fs.existsSync(`${renamed}.history`) && !fs.existsSync(sidecar));
  await panel().getByRole('button', { name: 'Close versions' }).click();
  await page.getByRole('button', { name: /Versions/ }).click();
  await panel().getByText('First draft', { exact: true }).waitFor();
  check('the versions are still listed after a rename', await panel().getByText('Second draft', { exact: true }).count() === 1);

  // ---------- deleting ----------
  await panel().getByRole('button', { name: 'Delete Second draft' }).click();
  await wait(300);
  check('deleting removes the version', await panel().getByText('Second draft', { exact: true }).count() === 0);

  // ---------- focus mode and restarting ----------
  await page.getByRole('button', { name: /Focus/ }).click();
  await wait(200);
  check('focus mode hides the panel', await page.locator('.version-panel').count() === 0);
  await page.keyboard.press('Escape');
  await wait(200);
  check('leaving focus mode brings it back', await page.locator('.version-panel').count() === 1);

  await app.close();
  ({ app, page } = await launch());
  await page.getByRole('link', { name: 'Write', exact: true }).click();
  await page.waitForSelector('.ProseMirror');
  await page.getByRole('button', { name: /Versions/ }).click();
  await panel().getByText('First draft', { exact: true }).waitFor();
  check('versions survive a restart', await panel().getByText('First draft', { exact: true }).isVisible());
  await panel().getByRole('button', { name: 'Preview First draft' }).click();
  await page.locator('.version-preview .ProseMirror').waitFor();
  check('old snapshots still open after a restart', (await page.locator('.version-preview .ProseMirror').innerText()).includes('first draft'));
  await page.getByRole('button', { name: 'Close preview' }).click();

  // ---------- recovery points ----------
  const recoveryNames = async () => {
    const file = path.join(folder, 'Renamed.nwd.history', 'index.json');
    const index = JSON.parse(fs.readFileSync(file, 'utf8'));
    return index.versions.filter((v) => v.kind === 'recovery' && !v.deletedAt).map((v) => v.name);
  };
  const editorEl = () => page.locator('.doc-body > .paper-scroll .ProseMirror');
  const appendText = async (text) => {
    await editorEl().click();
    await wait(300); // the click replaces any selection a moment later, and typing sooner would overwrite it
    await page.keyboard.press('Control+End');
    await page.keyboard.type(text);
    await wait(600);
  };
  const countOf = (names, name) => names.filter((n) => n === name).length;

  // Closing the window keeps what changed.
  await appendText(' Written before closing.');
  const beforeClosing = countOf(await recoveryNames(), 'When you closed this document');
  await app.close();
  check('closing the app keeps what changed', countOf(await recoveryNames(), 'When you closed this document') === beforeClosing + 1);

  ({ app, page } = await launch());
  await page.getByRole('link', { name: 'Write', exact: true }).click();
  await page.waitForSelector('.ProseMirror');
  await wait(600);
  const afterReopening = await recoveryNames();
  check('reopening unchanged adds no recovery point', countOf(afterReopening, 'When you opened this document') === 0, afterReopening.join(' | '));

  // A forced quit gives the app no chance to do anything, and the next start picks up the text.
  await appendText(' Written before the crash.');
  const closedBeforeCrash = countOf(await recoveryNames(), 'When you closed this document');
  // The main process's own ID: closing or signalling Playwright's handle can still let the app close normally.
  process.kill(await app.evaluate(() => process.pid), 'SIGKILL');
  await app.close().catch(() => {});
  await wait(1500);
  check('a forced quit leaves the text in the file', fs.readFileSync(path.join(folder, 'Renamed.nwd'), 'utf8').includes('before the crash'));
  check('a forced quit gave the app no time to save a recovery point', countOf(await recoveryNames(), 'When you closed this document') === closedBeforeCrash);
  ({ app, page } = await launch());
  await page.getByRole('link', { name: 'Write', exact: true }).click();
  await page.waitForSelector('.ProseMirror');
  await wait(600);
  check('reopening after a forced quit saves a recovery point', countOf(await recoveryNames(), 'When you opened this document') === 1, (await recoveryNames()).join(' | '));

  await page.getByRole('button', { name: /Versions/ }).click();
  await panel().waitFor();
  await page.locator('summary', { hasText: 'Recovery points' }).click();
  await panel().getByRole('button', { name: 'Preview When you opened this document' }).click();
  await page.locator('.version-preview .ProseMirror').waitFor();
  check('that recovery point holds the text from before the crash', (await page.locator('.version-preview .ProseMirror').innerText()).includes('before the crash'));
  await shot('versions-recovery');
  await page.getByRole('button', { name: 'Close preview' }).click();

  // Keeping one moves it to the saved versions.
  await panel().getByRole('button', { name: 'Keep When you opened this document' }).click();
  const keepDialog = page.getByRole('dialog', { name: 'Keep this recovery point' });
  await keepDialog.getByLabel('Name').fill('Rescued draft');
  await keepDialog.getByRole('button', { name: 'Keep' }).click();
  await panel().getByRole('list', { name: 'Saved versions' }).getByText('Rescued draft').waitFor();
  check('keeping a recovery point makes it a saved version', countOf(await recoveryNames(), 'When you opened this document') === 0);

  // A large deletion keeps the text from before the edit.
  await editorEl().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(` ${Array.from({ length: 150 }, () => 'filler').join(' ')}`);
  await wait(600);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await wait(800);
  const names = await recoveryNames();
  check('a large deletion saves a recovery point', countOf(names, 'Before a large deletion') === 1, names.join(' | '));
  await page.keyboard.press('Control+z');
  await wait(600);
  check('undoing a large deletion saves none', countOf(await recoveryNames(), 'Before a large deletion') === 1);

  // Replace all keeps the text from before it. New text, or the point above already holds it.
  await appendText(' One more line.');
  await page.keyboard.press('Control+f');
  await page.getByLabel('Find', { exact: true }).fill('filler');
  await page.getByLabel('Replace with').fill('stuffing');
  await page.getByRole('button', { name: 'Replace all' }).click();
  await wait(600);
  check('Replace all saves a recovery point', countOf(await recoveryNames(), 'Before Replace all') === 1, (await recoveryNames()).join(' | '));
  await page.getByRole('button', { name: 'Close find' }).click();

  // Settings adds it all up, and clears only the recovery points.
  await page.getByRole('link', { name: 'Settings' }).click();
  const usage = page.getByText(/\d+ saved versions? and \d+ recovery points?\./);
  await usage.waitFor();
  check('Settings shows the space used', /^[\d.,]+ (B|KB|MB):/.test(await usage.innerText()), await usage.innerText());
  await page.getByRole('button', { name: 'Clear recovery points' }).click();
  await page.getByText(/ and 0 recovery points\./).waitFor();
  check('clearing removes the recovery points', (await recoveryNames()).length === 0);
  check('clearing leaves the saved versions', /[1-9]\d* saved version/.test(await usage.innerText()), await usage.innerText());
} catch (e) {
  check('the run finished', false, e.message);
} finally {
  await app?.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
