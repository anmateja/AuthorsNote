// Tests project versions in the real desktop app: saving one and the files it leaves in the
// project's folder, the restore preview, restoring with word counts unchanged, undoing it,
// bringing back a deleted document, restarting, and dissolving the project.
// Pass a folder as the third argument to keep screenshots there.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const SHOTS = process.argv[3];
const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nanowriter-project-versions-'));
const docs = path.join(root, 'Documents');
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
  const project = path.join(docs, 'AuthorsNote', 'Novel');
  const fileOf = (title) => path.join(project, `${title}.nwd`);
  const textIn = (title) => JSON.stringify(JSON.parse(fs.readFileSync(fileOf(title), 'utf8')).content);
  const records = () => path.join(project, 'project.history');
  const home = () => page.locator('.topbar').getByRole('link', { name: 'Home' }).click();
  const openProject = async () => {
    await home();
    await page.getByRole('link', { name: /Novel/ }).first().click();
    await page.getByRole('heading', { name: 'Project versions' }).waitFor();
    await wait(200);
  };
  const newDoc = async (title, text) => {
    await page.getByRole('button', { name: 'New document' }).click();
    await page.waitForSelector('.ProseMirror');
    await wait(300);
    await page.getByLabel('Document title').fill(title);
    await page.getByLabel('Document title').press('Enter');
    await wait(300);
    await page.locator('.ProseMirror').first().click();
    await page.keyboard.type(text);
    await wait(700);
  };
  const retype = async (title, text) => {
    await page.getByRole('link', { name: new RegExp(title) }).first().click();
    await page.waitForSelector('.ProseMirror');
    await wait(300);
    await page.locator('.ProseMirror').first().click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type(text);
    await wait(700);
    await openProject();
  };
  const saveVersion = async (name) => {
    await page.getByRole('button', { name: 'Save project version…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Save project version' });
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByRole('button', { name: 'Save project version' }).click();
    await page.getByRole('list', { name: 'Project versions' }).getByText(name, { exact: true }).waitFor();
  };
  const todayWords = async () => {
    await home();
    await page.waitForSelector('.stat');
    const value = Number((await page.locator('.stat').first().locator('.stat-value').innerText()).replace(/,/g, ''));
    await openProject();
    return value;
  };

  // ---------- a project with two documents ----------
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByPlaceholder('My novel').fill('Novel');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('heading', { name: 'Project versions' }).waitFor();
  check('an empty project has nothing to save yet', await page.getByRole('button', { name: 'Save project version…' }).isDisabled());
  await newDoc('Opening', 'The opening chapter as first written.');
  await openProject();
  await newDoc('Middle', 'The middle chapter as first written.');
  await openProject();
  await newDoc('Cut', 'A chapter that will not survive.');
  await openProject();

  // ---------- saving ----------
  await saveVersion('Draft 1');
  await wait(300);
  const index = JSON.parse(fs.readFileSync(path.join(records(), 'index.json'), 'utf8'));
  check('its record is in the project folder', index.versions.length === 1 && index.versions[0].entries.length === 3, JSON.stringify(index.versions.map((v) => v.entries.length)));
  check('each document got a saved version', ['Opening', 'Middle', 'Cut'].every((t) => JSON.parse(fs.readFileSync(`${fileOf(t)}.history/index.json`, 'utf8')).versions.some((v) => v.name === 'Draft 1' && v.kind === 'saved')));
  await shot('project-versions-list');

  // ---------- changing things ----------
  await retype('Opening', 'A much longer opening chapter that has been rewritten since then.');
  await retype('Middle', 'A rewritten middle.');
  const counted = await todayWords();
  await page.getByRole('list', { name: 'Project versions' }).waitFor();
  await page.getByRole('button', { name: 'Delete Cut' }).click();
  await wait(800);
  check('deleting a document moves its file', !fs.existsSync(fileOf('Cut')));
  check("its version is kept for the project version", fs.readdirSync(records()).some((f) => f.endsWith('.json.gz')), fs.readdirSync(records()).join(', '));
  await newDoc('Added later', 'This one came after Draft 1.');
  await openProject();

  // ---------- previewing ----------
  await page.getByRole('button', { name: 'Restore Draft 1' }).click();
  const dialog = page.getByRole('dialog', { name: 'Restore "Draft 1"' });
  await dialog.getByRole('button', { name: 'Restore 3 documents' }).waitFor();
  const shown = await dialog.innerText();
  check('the preview lists what would change', /Opening/.test(shown) && /Middle/.test(shown), shown);
  check('it offers to bring back the deleted document', /Cut[\s\S]*Comes back as a new document/.test(shown), shown);
  check('it says a later document is left alone', /Not in this version[\s\S]*Added later/.test(shown), shown);
  await shot('project-versions-preview');
  check('previewing changes nothing', textIn('Opening').includes('much longer opening'));

  // ---------- restoring ----------
  await dialog.getByRole('button', { name: 'Restore 3 documents' }).click();
  await page.getByRole('button', { name: 'Undo this restore' }).waitFor();
  await shot('project-versions-restored');
  await wait(800);
  check('the first document has its old text on disk', textIn('Opening').includes('as first written'));
  check('so has the second', textIn('Middle').includes('as first written'));
  check('the deleted document is back on disk', fs.existsSync(fileOf('Cut')) && textIn('Cut').includes('will not survive'));
  check('the later document is untouched', textIn('Added later').includes('came after Draft 1'));
  check('there is a project version to undo with', JSON.parse(fs.readFileSync(path.join(records(), 'index.json'), 'utf8')).versions.some((v) => v.name === 'Before restoring "Draft 1"'));

  // ---------- undoing ----------
  await page.getByRole('button', { name: 'Undo this restore' }).click();
  await page.getByText(/back as they were/).waitFor();
  await wait(800);
  check('undoing brings the rewritten text back', textIn('Opening').includes('much longer opening') && textIn('Middle').includes('rewritten middle'));
  const afterAll = await todayWords();
  // "Added later" was typed after counting began, and nothing since should have added to it.
  check('a restore and its undo earned no words', afterAll === counted + 6, `${counted} then ${afterAll}`);

  // ---------- restarting ----------
  await app.close();
  ({ app, page } = await launch());
  await openProject();
  const list = await page.getByRole('list', { name: 'Project versions' }).innerText();
  check('they are still there after a restart', /Draft 1/.test(list) && /Before restoring "Draft 1"/.test(list), list);
  await page.getByRole('button', { name: 'Restore Draft 1' }).click();
  const again = page.getByRole('dialog', { name: 'Restore "Draft 1"' });
  await again.getByRole('button', { name: /^Restore \d/ }).waitFor();
  check('and can still be restored', /Opening/.test(await again.innerText()));
  await again.getByRole('button', { name: 'Cancel' }).click();

  // ---------- a brought-back document opens and counts properly ----------
  await page.getByRole('link', { name: /Cut/ }).first().click();
  await page.waitForSelector('.ProseMirror');
  await wait(300);
  check('the brought-back document opens with its text', (await page.locator('.ProseMirror').first().innerText()).includes('will not survive'));
  await openProject();

  // ---------- ending the project ----------
  await page.getByRole('button', { name: 'Delete project, keep documents' }).click();
  await page.waitForSelector('.stat');
  await wait(1000);
  check('the project folder is gone once dissolved', !fs.existsSync(project), fs.existsSync(project) ? fs.readdirSync(project).join(', ') : '');
  check('the documents kept their versions', fs.existsSync(path.join(docs, 'AuthorsNote', 'Opening.nwd.history', 'index.json')));
} catch (e) {
  check('the run finished', false, e.message);
} finally {
  await app?.close().catch(() => {});
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* a folder in the temp directory */ }
}
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
