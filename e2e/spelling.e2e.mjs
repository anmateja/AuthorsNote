// Tests the dictionaries that ship with the desktop app, in the real app. Downloads can't happen here,
// so if an Electron update renames the files it looks for, this is what notices. See electron/spelling.mjs.
// It only checks the languages that Windows on a test machine doesn't have, which use these dictionaries.
import { _electron as electron } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const require = createRequire(path.join(APP, 'package.json'));
const electronBin = require('electron');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'authorsnote-spelling-'));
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
  const app = await electron.launch({ executablePath: electronBin, args: [APP, `--user-data-dir=${profile}`], cwd: APP });
  launched.push(app.process());
  await app.evaluate(({ app: a, session, Menu }, dir) => {
    a.setPath('documents', dir);
    globalThis.__events = [];
    globalThis.__menus = [];
    for (const name of ['initialized', 'download-begin', 'download-success', 'download-failure']) {
      session.defaultSession.on(`spellcheck-dictionary-${name}`, (_e, language) => globalThis.__events.push(`${name} ${language}`));
    }
    Menu.buildFromTemplate = ((build) => (template) => {
      globalThis.__menus.push(template.map((i) => i.label ?? i.role ?? i.type));
      return build(template);
    })(Menu.buildFromTemplate);
  }, documents);
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  return { app, page };
}

const languages = (app) => app.evaluate(({ session }) => session.defaultSession.getSpellCheckerLanguages());
const events = (app) => app.evaluate(() => globalThis.__events);
const openSettings = (page) => page.getByRole('link', { name: 'Settings' }).click();
const picker = (page) => page.getByLabel('Dictionary');

/** Waits for a dictionary to load, as text typed before then isn't checked. */
async function dictionaryReady(app, language) {
  for (let i = 0; i < 40; i++) {
    if ((await events(app)).includes(`initialized ${language}`)) return true;
    await wait(250);
  }
  return false;
}

/** Whether right-clicking a word offers to add it to the dictionary, which only a misspelled word does. */
async function flagged(app, page, word) {
  const at = await page.evaluate((w) => {
    const editor = document.querySelector('.ProseMirror').editor;
    const i = editor.state.doc.textContent.indexOf(w);
    const c = editor.view.coordsAtPos(i + 1 + Math.floor(w.length / 2));
    return { x: c.left, y: (c.top + c.bottom) / 2 };
  }, word);
  await app.evaluate(() => { globalThis.__menus = []; });
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await wait(400);
  await page.keyboard.press('Escape');
  return (await app.evaluate(() => globalThis.__menus.at(-1) ?? [])).includes('Add to dictionary');
}

async function typeInNewDocument(page, text) {
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.locator('.ProseMirror').click();
  await page.keyboard.type(text);
  await wait(2000);
}

const TEXT = 'Plain opening words here. teh color colour end. ';

try {
  let { app, page } = await launch();
  const folder = path.join(profile, 'Dictionaries');
  const installed = fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith('.bdic')) : [];
  check('all four dictionaries are in place from the first run', installed.length === 4, installed.join(', '));

  await openSettings(page);
  check('it starts by following the computer', await picker(page).inputValue() === 'system');

  await picker(page).selectOption('en-GB');
  check('choosing British English takes effect', (await languages(app)).join() === 'en-GB');
  check('and loads the shipped dictionary', await dictionaryReady(app, 'en-GB'), (await events(app)).join(', '));

  await typeInNewDocument(page, TEXT);
  check('it flags a misspelling', await flagged(app, page, 'teh'));
  check('it flags American spelling', await flagged(app, page, 'color'));
  check('it accepts British spelling', !(await flagged(app, page, 'colour')));
  check('nothing was downloaded', !(await events(app)).some((e) => e.startsWith('download')), (await events(app)).join(', '));

  // The choice is kept.
  await page.waitForTimeout(600);
  await app.close();
  ({ app, page } = await launch());
  check('the choice survives a restart', (await languages(app)).join() === 'en-GB', (await languages(app)).join());
  await openSettings(page);
  check('and the setting still shows it', await picker(page).inputValue() === 'en-GB');

  // The other two that don't depend on what Windows has here, each from its own file.
  for (const language of ['en-CA', 'en-AU']) {
    await picker(page).selectOption(language);
    check(`${language} loads from the shipped dictionary`, await dictionaryReady(app, language), (await events(app)).join(', '));
  }
  check('still nothing downloaded', !(await events(app)).some((e) => e.startsWith('download')), (await events(app)).join(', '));

  // A damaged dictionary is put right the next time the app starts.
  await picker(page).selectOption('system');
  check('going back to following the computer', await picker(page).inputValue() === 'system');
  await wait(300);
  await app.close();
  const damaged = path.join(folder, 'en-GB-10-2.bdic');
  const size = fs.statSync(damaged).size;
  fs.writeFileSync(damaged, 'damaged');
  ({ app, page } = await launch());
  check('a damaged dictionary is replaced at startup', fs.statSync(damaged).size === size);

  // The notices travel with the app.
  const licences = fs.readFileSync(path.join(APP, 'dist', 'third-party-licences.html'), 'utf8');
  check('the licences page has the dictionaries, with their notices', /Spelling dictionary \(en-GB\)/.test(licences) && licences.includes('Kevin Atkinson'));
} catch (e) {
  results.push(`FAIL  crashed: ${e.message.split('\n')[0]}`);
}

// The whole tree, as Electron's helper processes outlive its main one on Windows.
for (const child of launched) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
console.log(results.join('\n'));
await wait(500);
try {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
} catch { /* only a temporary folder */ }
process.exit(0);
