// Desktop: export metrics through the Save dialog, import a browser-made file through the Open dialog.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createRequire } from 'node:module';
const APP = process.argv[2] ?? process.cwd();
const bin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-metrics-'));
const results = [];
const check = (n, ok, d = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? `  (${d})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const app = await electron.launch({ executablePath: bin, args: [APP, `--user-data-dir=${path.join(root, 'p')}`], cwd: APP });
try {
  await app.evaluate(({ app: a, dialog }, d) => {
    a.setPath('documents', d);
    globalThis.__next = {};
    dialog.showSaveDialog = async (_w, o) => { globalThis.__saveOpts = o; return { canceled: !globalThis.__next.save, filePath: globalThis.__next.save }; };
    dialog.showOpenDialog = async (_w, o) => { globalThis.__openOpts = o; return { canceled: !globalThis.__next.open, filePaths: globalThis.__next.open ?? [] }; };
  }, path.join(root, 'Documents'));
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  // Some desktop history: write 6 words today.
  await page.getByText('New document', { exact: true }).click();
  await page.locator('.ProseMirror').click();
  await page.keyboard.type('Six words written on the desktop.');
  await wait(1000);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.waitForSelector('text=Your data');

  // Export through the Save dialog.
  const out = path.join(root, 'backup.json');
  await app.evaluate((_e, p) => { globalThis.__next = { save: p }; }, out);
  await page.getByRole('button', { name: 'Export data…' }).click();
  await wait(600);
  const saveOpts = await app.evaluate(() => globalThis.__saveOpts);
  const today = new Date(); const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const exported = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  check('Save dialog offers a dated .json name', /AuthorsNote data \d{4}-\d{2}-\d{2}\.json$/.test(saveOpts?.defaultPath) && saveOpts.filters[0].extensions[0] === 'json', saveOpts?.defaultPath);
  check('export writes daily counts', exported?.format === 'authorsnote-data' && exported.daily[key] === 6, JSON.stringify(exported?.daily));
  check('result message shows the path', (await page.locator('.setting-result').innerText()).includes(out));

  // Import a file made by the browser version: a bigger count today, plus an older day and a goal.
  const fromWeb = path.join(root, 'from-browser.json');
  fs.writeFileSync(fromWeb, JSON.stringify({ format: 'authorsnote-data', version: 1, exportedAt: 'x', daily: { [key]: 1500, '2026-10-15': 2000 }, goals: { '2026-12': 30000 } }));
  await app.evaluate((_e, p) => { globalThis.__next = { open: [p] }; }, fromWeb);
  let confirmText = null;
  page.once('dialog', async (d) => { confirmText = d.message(); await d.accept(); });
  await page.getByRole('button', { name: 'Import data…' }).click();
  await wait(800);
  check('import shows a summary first', confirmText?.includes('1 day will be added') && confirmText.includes("1 day will go up to the file's larger count"), confirmText?.split('\n').filter(Boolean).join(' / '));
  const msg = await page.locator('.setting-result').innerText();
  check('import result message', msg.includes('2 days updated'), msg);
  await page.getByRole('link', { name: 'Home' }).click();
  await page.waitForSelector('.stats');
  const todayStat = await page.locator('.stat').first().innerText();
  check('Home shows the larger count for today', todayStat.includes('1,500'), todayStat.replace(/\n/g, ' | '));

  // Keep writing after the import: counts continue from the merged number.
  await page.getByText('Continue writing').click();
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Two more.');
  await wait(1000);
  check('writing continues from the merged total', (await page.locator('.status-bar').innerText()).includes('1,502 written today'));

  // Cancel = nothing happens; a non-data file is rejected with a clear message.
  const notData = path.join(root, 'not-data.json');
  fs.writeFileSync(notData, '{"hello":1}');
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.waitForSelector('text=Your data');
  await app.evaluate((_e, p) => { globalThis.__next = { open: [p] }; }, notData);
  let alertText = null;
  page.once('dialog', async (d) => { alertText = d.message(); await d.accept(); });
  await page.getByRole('button', { name: 'Import data…' }).click();
  await wait(500);
  check('a non-data file is rejected', alertText?.includes("isn't an AuthorsNote data file"), alertText);
} catch (e) {
  check('test run completed', false, e.stack?.split('\n').slice(0, 3).join(' / '));
} finally {
  console.log(results.join('\n'));
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
}
