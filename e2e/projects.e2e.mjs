// Desktop end-to-end test of projects: folders, drag and drop, per-project metrics, export, delete.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const req = createRequire(path.join(APP, 'package.json'));
const bin = req('electron');
const JSZip = req('jszip');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-projects-'));
const profile = path.join(root, 'p');
const documents = path.join(root, 'Documents');
const defaultDir = path.join(documents, 'AuthorsNote');
const recycle = path.join(root, 'RecycleBin');
const results = [];
const check = (n, ok, d = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? `  (${d})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

async function launch() {
  const app = await electron.launch({ executablePath: bin, args: [APP, `--user-data-dir=${profile}`], cwd: APP });
  await app.evaluate(({ app: a, dialog, shell }, { documents, recycle }) => {
    a.setPath('documents', documents);
    globalThis.__next = {};
    dialog.showSaveDialog = async () => ({ canceled: !globalThis.__next.save, filePath: globalThis.__next.save });
    dialog.showOpenDialog = async () => ({ canceled: !globalThis.__next.open, filePaths: globalThis.__next.open ?? [] });
    shell.trashItem = async (p) => {
      const fs = process.getBuiltinModule('node:fs'); const path = process.getBuiltinModule('node:path');
      fs.mkdirSync(recycle, { recursive: true });
      fs.renameSync(p, path.join(recycle, path.basename(p)));
    };
  }, { documents, recycle });
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  page.on('dialog', (d) => {
    if (d.type() === 'alert') console.log('ALERT:', d.message());
    d.accept();
  });
  return { app, page };
}

let { app, page } = await launch();
const home = async () => { await page.locator('.brand').click(); await page.waitForSelector('.stats'); };
const answer = (a) => app.evaluate((_e, v) => { globalThis.__next = v; }, a);
const statValue = async (label) => (await page.locator('.stat', { hasText: label }).locator('.stat-value').innerText()).trim();
async function newProject(name, description) {
  await home();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByPlaceholder('My novel').fill(name);
  await page.getByPlaceholder("What's it about?").fill(description);
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.waitForSelector('.project-title');
}
const typeInEditor = async (text) => {
  await page.locator('.ProseMirror').click();
  await page.keyboard.type(text);
  await wait(800);
};

try {
  // ---------- creating a project ----------
  await newProject('Moby', 'A book about a whale');
  const moby = path.join(defaultDir, 'Moby');
  check('project is a folder with project.json', fs.existsSync(path.join(moby, 'project.json')));
  check('project.json has the name and description', json(path.join(moby, 'project.json')).description === 'A book about a whale');

  // ---------- drag an existing document into it ----------
  await home();
  await page.getByText('New document', { exact: true }).click();
  await typeInEditor('Call me Ishmael some years ago');
  await home();
  const row = page.locator('.doc-list li', { hasText: 'Untitled document' });
  await row.dragTo(page.locator('.project-card', { hasText: 'Moby' }));
  await wait(800);
  check('dragging moves the file into the project folder', fs.existsSync(path.join(moby, 'Untitled document.nwd')) && !fs.existsSync(path.join(defaultDir, 'Untitled document.nwd')));
  check('it leaves the loose list', (await page.locator('.doc-list').count()) === 0);
  check('the card shows it', (await page.locator('.project-card', { hasText: 'Moby' }).innerText()).includes('1 document'));

  // ---------- new document from inside the project ----------
  await page.locator('.project-card', { hasText: 'Moby' }).click();
  await page.waitForSelector('.project-title');
  check('words written before the move count for the project', (await statValue('Today')) === '6', await statValue('Today'));
  await page.getByRole('button', { name: 'New document' }).click();
  await page.waitForSelector('.ProseMirror');
  await page.locator('.title-input').fill('Chapter Two');
  await page.locator('.title-input').press('Enter');
  await typeInEditor('Loomings were here');
  check('editor links back to the project', (await page.locator('.crumb').first().innerText()).includes('Moby'));
  check('a document made in a project is in its folder', fs.existsSync(path.join(moby, 'Chapter Two.nwd')));

  // ---------- metrics per project ----------
  await newProject('Sonnets', 'Short ones');
  await page.getByRole('button', { name: 'New document' }).click();
  await page.waitForSelector('.ProseMirror');
  await typeInEditor('Shall I compare thee');
  await page.getByRole('link', { name: 'Metrics' }).click();
  await page.waitForSelector('.metrics-filter');
  const total = async () => (await page.locator('.metric', { hasText: 'Total words since' }).locator('.stat-value').innerText()).trim();
  check('All writing counts everything', (await total()) === '13', await total());
  await page.locator('.metrics-filter select').selectOption({ label: 'Moby' });
  await wait(200);
  check('filtering by project: Moby', (await total()) === '9', await total());
  await page.locator('.metrics-filter select').selectOption({ label: 'Sonnets' });
  await wait(200);
  check('filtering by project: Sonnets', (await total()) === '4', await total());
  await page.locator('#goal').fill('1000');
  await wait(400);
  const sonnetsDir = path.join(defaultDir, 'Sonnets');
  const month = new Date().toISOString().slice(0, 7);
  check('a project goal is saved in project.json', json(path.join(sonnetsDir, 'project.json')).goals[month] === 1000);
  check('words left use the project goal', (await page.locator('.metric', { hasText: 'Words left to goal' }).locator('.stat-value').innerText()).trim() === '996');
  await page.locator('.metrics-filter select').selectOption({ label: 'All writing' });
  await wait(200);
  check('the overall goal is unchanged', (await page.locator('#goal').inputValue()) === '50000');

  // ---------- rename ----------
  await home();
  await page.locator('.project-card', { hasText: 'Moby' }).click();
  await page.waitForSelector('.project-title');
  await page.locator('.project-title').fill('Moby Dick');
  await page.locator('.project-desc').click();
  await page.locator('.project-desc').fill('The whale, revised');
  await page.locator('.title-input').count();
  await page.locator('.project-title').click();
  await wait(800);
  const mobyDick = path.join(defaultDir, 'Moby Dick');
  check('renaming renames the folder', fs.existsSync(path.join(mobyDick, 'Chapter Two.nwd')) && !fs.existsSync(moby));
  check('project.json has the new details', json(path.join(mobyDick, 'project.json')).name === 'Moby Dick' && json(path.join(mobyDick, 'project.json')).description === 'The whale, revised');
  await page.locator('.doc-list a', { hasText: 'Chapter Two' }).click();
  await typeInEditor(' More');
  check('editing after a rename saves to the new path', fs.readFileSync(path.join(mobyDick, 'Chapter Two.nwd'), 'utf8').includes('More') && !fs.existsSync(moby));
  await page.locator('.crumb').first().click();
  await page.waitForSelector('.project-title');

  // ---------- export ----------
  const out = path.join(root, 'exports');
  fs.mkdirSync(out);
  await answer({ open: [out] });
  await page.locator('.export-row select').selectOption('docx');
  await page.getByRole('button', { name: 'Export folder…' }).click();
  await page.waitForSelector('.setting-result');
  const exported = path.join(out, 'Moby Dick');
  const names = fs.existsSync(exported) ? fs.readdirSync(exported).sort() : [];
  check('export folder has every document in the format', names.join() === 'Chapter Two.docx,Untitled document.docx', names.join());
  check('…and they are real .docx files', fs.readFileSync(path.join(exported, names[0])).subarray(0, 2).toString() === 'PK');
  await page.locator('.export-row select').selectOption('md');
  await page.getByRole('radio', { name: 'Zip file' }).click();
  const zipPath = path.join(out, 'Moby Dick.zip');
  await answer({ save: zipPath });
  await page.getByRole('button', { name: 'Export as .zip…' }).click();
  await wait(1500);
  const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
  const zipped = Object.keys(zip.files).filter((n) => !n.endsWith('/')).sort();
  check('zip holds a folder with the documents', zipped.join() === 'Moby Dick/Chapter Two.md,Moby Dick/Untitled document.md', zipped.join());
  check('…with their text', (await zip.file('Moby Dick/Chapter Two.md').async('string')).includes('Loomings'));

  // ---------- out of a project, with the menu ----------
  await page.getByRole('button', { name: 'Move Untitled document to a project' }).click();
  await page.getByRole('menuitem', { name: 'Out of this project' }).click();
  await wait(600);
  check('Move menu takes a document out', fs.existsSync(path.join(defaultDir, 'Untitled document.nwd')) && !fs.existsSync(path.join(mobyDick, 'Untitled document.nwd')));
  await wait(400);
  check('its words leave the project metrics', (await statValue('Today')) === '4', await statValue('Today'));
  await home();

  await app.close();

  // ---------- restart ----------
  fs.writeFileSync(path.join(sonnetsDir, 'Dropped in.nwd'), JSON.stringify({
    format: 'nanowriter', version: 1, title: 'Dropped in', wordCount: 2, createdAt: 1, updatedAt: 1,
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Added outside' }] }] },
  }));
  ({ app, page } = await launch());
  await page.waitForSelector('.project-card');
  await wait(600);
  const cards = await page.locator('.project-grid').innerText();
  check('restart: projects are back', cards.includes('Moby Dick') && cards.includes('Sonnets'));
  await page.locator('.project-card', { hasText: 'Sonnets' }).click();
  await page.waitForSelector('.project-title');
  await wait(300);
  check('a .nwd added to the folder appears in the project', (await page.locator('.doc-list').innerText()).includes('Dropped in'));
  check('restart: project metrics are kept', (await statValue('Today')) === '4', await statValue('Today'));

  // ---------- folder moved outside the app ----------
  await home();
  await app.close();
  const movedTo = path.join(root, 'Moved Sonnets');
  fs.renameSync(sonnetsDir, movedTo);
  ({ app, page } = await launch());
  await page.waitForSelector('.project-card');
  await wait(600);
  check('a moved folder is flagged', (await page.locator('.project-card', { hasText: 'Sonnets' }).innerText()).includes('Folder not found'));
  await page.locator('.project-card', { hasText: 'Sonnets' }).click();
  await answer({ open: [movedTo] });
  await page.getByRole('button', { name: 'Find the folder…' }).click();
  await page.waitForSelector('.project-title');
  await wait(400);
  check('Find the folder relinks it and its documents', (await page.locator('.doc-list').innerText()).includes('Dropped in') && (await page.locator('.doc-list .badge').count()) === 0, await page.locator('.doc-list').innerText());

  check('relinked documents keep their word history', (await statValue('Today')) === '4', await statValue('Today'));
  check('no duplicate documents', (await page.locator('.doc-list li').count()) === 2, String(await page.locator('.doc-list li').count()));

  // ---------- delete ----------
  await page.getByRole('button', { name: 'Delete project and documents' }).click();
  await page.waitForSelector('.stats');
  await wait(400);
  check('Delete project and documents: folder goes to the Recycle Bin', !fs.existsSync(movedTo) && fs.existsSync(path.join(recycle, 'Moved Sonnets', 'Dropped in.nwd')));
  await page.locator('.project-card', { hasText: 'Moby Dick' }).click();
  await page.waitForSelector('.project-title');
  await page.getByRole('button', { name: 'Delete project, keep documents' }).click();
  await page.waitForSelector('.stats');
  await wait(500);
  check('Delete project, keep documents: documents move out', fs.existsSync(path.join(defaultDir, 'Chapter Two.nwd')));
  check('…and the empty folder is gone', !fs.existsSync(mobyDick));
  check('…and they are listed', (await page.locator('.doc-list').innerText()).includes('Chapter Two'));
  check('overall daily count is untouched by all of this', (await statValue('Today')) === '14', await statValue('Today'));
} catch (e) {
  check('test run completed', false, e.stack?.split('\n').slice(0, 4).join(' / '));
} finally {
  console.log(results.join('\n'));
  await app.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}
