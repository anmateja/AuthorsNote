// Tests version history in the real desktop app: saving from the panel and the menu's
// shortcut, the sidecar folder on disk, previewing, restoring with word counts unchanged,
// undoing a restore, history following a rename, deleting a version, focus mode and
// restarting. Pass a folder as the third argument to keep screenshots there.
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
  await shot('versions-preview');
  await wait(600);
  check('previewing changes no counts', await todayWords() === counted);

  // ---------- restoring ----------
  await page.getByRole('button', { name: 'Restore this version' }).click();
  await page.getByText(/Restored "First draft"/).waitFor();
  check('restoring brings the old text back', (await mainText()) === 'The first draft of this.', await mainText());
  check('restoring closes the preview', await page.locator('.version-preview').count() === 0);
  await wait(700);
  check("restoring doesn't change today's words", await todayWords() === counted, `${counted} → ${await todayWords()}`);
  check('the file holds the restored text', fs.readFileSync(file, 'utf8').includes('first draft') && !fs.readFileSync(file, 'utf8').includes('many more'));
  check('the replaced text was kept as a recovery point', await panel().getByText('Recovery points (1)').isVisible());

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
  check('the versions are still listed after a rename', await panel().locator('.version-entry').count() === 3);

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
} catch (e) {
  check('the run finished', false, e.message);
} finally {
  await app?.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
