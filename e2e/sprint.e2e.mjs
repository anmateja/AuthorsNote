// Tests word sprints in the real desktop app: starting one from the status bar,
// the clock running down while typing for real, the words counted, pause and
// resume, going to another page, focus mode (where the status bar is hidden),
// ending early, running out of time, and the length being remembered after a restart.
// Pass a folder as the third argument to keep screenshots there.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const SHOTS = process.argv[3];
const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'authorsnote-sprint-'));
const docs = path.join(root, 'Documents');
const results = [];
const check = (name, ok, detail = '') =>
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ')})` : ''}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const app = await electron.launch({ executablePath: electronBin, args: [APP, `--user-data-dir=${path.join(root, 'profile')}`], cwd: APP });
  await app.evaluate(({ app: a }, dir) => a.setPath('documents', dir), docs);
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.waitForSelector('.topbar');
  return { app, page };
}

let app;
let page;
try {
  ({ app, page } = await launch());
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.waitForSelector('.ProseMirror');
  await wait(300);
  await page.getByLabel('Document title').fill('Sprint test');
  await page.getByLabel('Document title').press('Enter');
  await wait(200);
  await page.keyboard.type('Some words were here already.');
  await wait(600);

  const bar = page.locator('.status-bar');
  const sprint = () => bar.locator('.sprint');
  const clock = () => bar.getByRole('timer').innerText();
  const secondsLeft = async () => { const [m, s] = (await clock()).split(':').map(Number); return m * 60 + s; };
  const sprintWords = async () => Number((await sprint().innerText()).match(/([\d,]+) words?/)[1].replace(/,/g, ''));
  const inPage = () => page.evaluate(() => !!document.activeElement?.closest('.ProseMirror'));

  // Start one from the status bar.
  check('the status bar offers a Sprint button', await bar.getByRole('button', { name: /^Sprint/ }).isVisible());
  await bar.getByRole('button', { name: /^Sprint/ }).click();
  const picker = page.getByRole('dialog', { name: 'Start a sprint' });
  check('it opens the lengths', await picker.isVisible());
  check('with 15 minutes chosen at first', (await picker.getByLabel('Minutes', { exact: true }).inputValue()) === '15');
  await picker.getByRole('button', { name: '10 min' }).click();
  await shot('1-picker');
  await picker.getByRole('button', { name: 'Start 10 min sprint' }).click();
  check('the picker closes', (await picker.count()) === 0);
  check('the clock shows the time left', (await secondsLeft()) >= 598 && (await secondsLeft()) <= 600, await clock());
  check('the words already written are not counted', (await sprintWords()) === 0, await sprint().innerText());
  check('the cursor is back in the page', await inPage());

  // Write for real: the clock runs and the words count.
  const before = await secondsLeft();
  await page.keyboard.type(' one two three four five');
  await wait(1600);
  check('typing counts the words', (await sprintWords()) === 5, await sprint().innerText());
  check('the clock counts down', (await secondsLeft()) < before, `${before} -> ${await secondsLeft()}`);
  check("the words also count as today's", /(\d+) written today/.test(await bar.innerText()));
  await shot('2-running');

  // Deleting takes words back.
  await page.evaluate((n) => { const e = document.querySelector('.ProseMirror').editor; const end = e.state.doc.content.size - 1; e.commands.setTextSelection({ from: end - n, to: end }); }, ' one two three four five'.length); // exactly the five words
  await page.keyboard.press('Backspace');
  await wait(200);
  check('deleting takes words off', (await sprintWords()) === 0, await sprint().innerText());
  await page.keyboard.type(' six seven');
  check('and writing again adds them', (await sprintWords()) === 2, await sprint().innerText());

  // Pause: the clock and the count both stop.
  await page.getByRole('button', { name: 'Pause' }).click();
  check('pause keeps the cursor in the page', await inPage());
  const paused = await secondsLeft();
  await page.keyboard.type(' eight nine');
  await wait(1500);
  check('the clock stops while paused', (await secondsLeft()) === paused, `${paused} / ${await secondsLeft()}`);
  check('words typed while paused are not counted', (await sprintWords()) === 2, await sprint().innerText());
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.keyboard.type(' ten');
  check('after resuming, words count again', (await sprintWords()) === 3, await sprint().innerText());

  // It stays across pages.
  await page.locator('.brand').click();
  await page.waitForSelector('.doc-list');
  await page.locator('.doc-list li .doc-link').first().click();
  await page.waitForSelector('.ProseMirror');
  check('it carries on after going to another page and back', (await bar.getByRole('timer').count()) === 1 && (await sprintWords()) === 3);

  // Focus mode: no status bar, so the sprint is in the corner.
  await page.getByRole('button', { name: /^Focus/ }).click();
  await wait(200);
  const corner = page.getByRole('group', { name: 'Focus mode' });
  check('in focus mode the sprint is in the corner', (await corner.getByRole('timer').count()) === 1 && (await page.locator('.status-bar').count()) === 0);
  await page.keyboard.type(' eleven');
  check('and still counts', (await corner.innerText()).includes('4 words'), await corner.innerText());
  await shot('3-focus');
  await page.keyboard.press('Escape');
  await wait(200);
  check('Esc leaves focus mode, not the sprint', (await page.locator('.write-page.focus').count()) === 0 && (await bar.getByRole('timer').count()) === 1);

  // End early: the result.
  await page.getByRole('button', { name: 'End' }).click();
  const result = bar.getByRole('status');
  check('ending shows the result', (await result.innerText()).startsWith('Sprint ended') && (await result.innerText()).includes('4 words'), await result.innerText());
  await shot('4-result');
  await bar.getByRole('button', { name: 'Close sprint result' }).click();
  check('closing goes back to the Sprint button', await bar.getByRole('button', { name: /^Sprint/ }).isVisible());

  // The picker opens with the last length, and Esc closes it without starting.
  await bar.getByRole('button', { name: /^Sprint/ }).click();
  check('it opens with the last length, 10 minutes', (await page.getByLabel('Minutes', { exact: true }).inputValue()) === '10');
  await page.keyboard.press('Escape');
  check('Esc closes the picker without starting', (await picker.count()) === 0 && (await bar.getByRole('timer').count()) === 0);

  // The shortest sprint is a minute, and this one is left to run out.
  await bar.getByRole('button', { name: /^Sprint/ }).click();
  await page.getByLabel('Minutes', { exact: true }).fill('1');
  await page.getByLabel('Minutes', { exact: true }).press('Enter');
  check('the cursor is back in the page after Enter', await inPage());
  await page.keyboard.type(' twelve thirteen');
  check('a one minute sprint starts from Enter', (await secondsLeft()) <= 60 && (await sprintWords()) === 2, await sprint().innerText());
  await page.waitForFunction(() => document.querySelector('.status-bar [role="status"]')?.textContent?.startsWith("Time's up!"), null, { timeout: 75_000 });
  check('when time is up it says so, with the words', (await result.innerText()).includes('2 words in 1:00'), await result.innerText());
  await shot('5-time-up');
  await page.keyboard.type(' fourteen');
  await wait(200);
  check('words after the end are not counted', (await result.innerText()).includes('2 words in 1:00'), await result.innerText());
  await bar.getByRole('button', { name: 'Close sprint result' }).click();

  // The length is remembered after a restart.
  await wait(900);
  const url = await page.evaluate(() => location.hash);
  await app.close();
  ({ app, page } = await launch());
  await page.evaluate((hash) => { location.hash = hash; }, url);
  await page.waitForSelector('.ProseMirror');
  await page.locator('.status-bar').getByRole('button', { name: /^Sprint/ }).click();
  check('after a restart, the last length is remembered', (await page.getByLabel('Minutes', { exact: true }).inputValue()) === '1');
} catch (e) {
  results.push(`FAIL  threw: ${e.message}`);
} finally {
  await app?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(results.join('\n'));
