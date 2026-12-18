// Tests focus mode and typewriter mode in the real desktop app: what is and isn't
// visible, the banner and info icon, leaving with Esc and the corner button,
// View › Focus mode (Ctrl+Shift+F), where the cursor's line sits on the screen
// with typewriter mode on and off, and a restart.
// Pass a folder as the third argument to keep screenshots there.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const SHOTS = process.argv[3];
const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'authorsnote-focus-'));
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
  const visible = (selector) => page.locator(selector).first().isVisible();

  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.waitForSelector('.ProseMirror');
  await wait(300);

  // Enough lines to fill more than the screen, typed for real.
  await page.getByLabel('Document title').fill('Chapter 4');
  await page.getByLabel('Document title').press('Enter');
  await wait(200);
  for (let i = 1; i <= 40; i++) {
    await page.keyboard.type(`Line ${i}: the rain kept falling on the roof.`);
    if (i < 40) await page.keyboard.press('Enter');
  }
  await wait(900);

  // The share of the way down the scrolling area that the cursor's line sits at.
  const caretShare = () => page.evaluate(() => {
    const prose = document.querySelector('.ProseMirror');
    const editor = prose.editor;
    const { top, bottom } = editor.view.coordsAtPos(editor.state.selection.head);
    const box = prose.closest('.paper-scroll').getBoundingClientRect();
    return ((top + bottom) / 2 - box.top) / box.height;
  });
  const scrollTop = () => page.evaluate(() => document.querySelector('.paper-scroll').scrollTop);
  const typingInPage = () => page.evaluate(() => !!document.activeElement?.closest('.ProseMirror'));

  check('before focus mode, the usual page is showing', (await visible('.topbar')) && (await visible('.toolbar'))
    && (await visible('.write-header')) && (await visible('.status-bar')));

  await page.locator('.ProseMirror').click();
  await shot('0-header');

  // ---- going in ----
  await page.getByRole('button', { name: /^Focus/ }).click();
  await wait(300);
  check('the top bar is hidden', !(await visible('.topbar')));
  check('the toolbar is hidden', (await page.locator('.toolbar').count()) === 0);
  check('the title bar is hidden', (await page.locator('.write-header').count()) === 0);
  check('the status bar is hidden', (await page.locator('.status-bar').count()) === 0);
  check('the page is showing', await visible('.paper') && await visible('.ProseMirror'));
  check('and the cursor is in it', await typingInPage());
  const banner = page.locator('.focus-banner');
  const help = (await banner.locator('p').innerText()).trim();
  check('a banner says how to leave', await banner.isVisible() && help.includes('Press Esc, or use the × in the corner, to leave focus mode.'), help);
  await shot('1-focus-mode');

  const info = page.getByRole('button', { name: 'How to leave focus mode' });
  const tooltip = page.getByRole('tooltip');
  check('the info icon is there, with its text hidden', await info.isVisible() && !(await tooltip.isVisible()));
  await info.hover();
  await wait(250);
  check('hovering the info icon shows the same text', (await tooltip.isVisible()) && (await tooltip.innerText()).trim() === help);
  await shot('2-info');
  await page.mouse.move(600, 400);
  await wait(250);
  check('and it goes away again', !(await tooltip.isVisible()));
  await info.focus();
  await wait(250);
  check('the keyboard shows it too', await tooltip.isVisible());

  await page.getByRole('button', { name: 'Close this message' }).click();
  check('the banner closes', (await banner.count()) === 0);
  check('the info icon is still there', await info.isVisible());

  // ---- typewriter mode ----
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' It had not stopped for days.');
  const off = await caretShare();
  check('with typewriter mode off, the line being written sinks towards the bottom', off > 0.6, off.toFixed(3));

  const chip = page.getByRole('button', { name: /^Typewriter:/ });
  check('typewriter mode starts off', (await chip.innerText()) === 'Typewriter: off' && (await chip.getAttribute('aria-pressed')) === 'false');
  await chip.click();
  check('the corner switch turns it on', (await chip.innerText()) === 'Typewriter: on' && (await chip.getAttribute('aria-pressed')) === 'true');
  check('without taking the cursor out of the page', await typingInPage());
  await wait(150);
  const on = await caretShare();
  check('and the line moves to the middle of the screen', Math.abs(on - 0.45) < 0.03, on.toFixed(3));

  for (const word of [' Mara', ' did', ' not', ' move.']) await page.keyboard.type(word);
  check('typing keeps the line there', Math.abs((await caretShare()) - 0.45) < 0.03, (await caretShare()).toFixed(3));
  await page.keyboard.press('Enter');
  await page.keyboard.type('A new line, further down.');
  check('a new line stays at the same height', Math.abs((await caretShare()) - 0.45) < 0.03, (await caretShare()).toFixed(3));
  await shot('3-typewriter');

  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowUp');
  await wait(100);
  check('moving up with the arrow keys keeps it there too', Math.abs((await caretShare()) - 0.45) < 0.03, (await caretShare()).toFixed(3));
  await page.keyboard.press('Control+Home');
  await wait(100);
  check('even the very first line can reach the middle', Math.abs((await caretShare()) - 0.45) < 0.03, (await caretShare()).toFixed(3));

  // A click puts the cursor where you click, without moving the page.
  await page.keyboard.press('Control+End');
  await wait(100);
  const before = await scrollTop();
  const lines = page.locator('.ProseMirror p');
  const target = await lines.nth(36).boundingBox();
  await page.mouse.click(target.x + 40, target.y + target.height / 2);
  await wait(150);
  check('clicking a line leaves the page where it was', (await scrollTop()) === before, `${before} -> ${await scrollTop()}`);
  await page.keyboard.press('ArrowDown');
  await wait(100);
  check('and the next key press brings the line back to the middle', Math.abs((await caretShare()) - 0.45) < 0.03, (await caretShare()).toFixed(3));

  // ---- leaving ----
  await page.keyboard.press('Escape');
  await wait(300);
  check('Esc brings back the top bar, toolbar, title and status bar',
    (await visible('.topbar')) && (await visible('.toolbar')) && (await visible('.write-header')) && (await visible('.status-bar')));
  check('and the cursor is still in the page', await typingInPage());
  check('the banner and corner controls are gone', (await page.locator('.focus-controls, .focus-banner').count()) === 0);

  // ---- the View menu and its shortcut ----
  const menuItem = await app.evaluate(({ Menu }) => {
    const view = Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'View');
    const item = view.submenu.items.find((i) => i.label.replace('&', '') === 'Focus mode');
    return item ? { label: item.label, accelerator: item.accelerator } : null;
  });
  check('View › Focus mode is in the menu', menuItem?.accelerator === 'CmdOrCtrl+Shift+F', JSON.stringify(menuItem));
  // Playwright's key presses go straight to the page and never reach the native menu's shortcuts, so
  // this clicks the menu item itself, which runs what the shortcut would.
  const clickMenu = () => app.evaluate(({ Menu, BrowserWindow }) => {
    const view = Menu.getApplicationMenu().items.find((i) => i.label.replace('&', '') === 'View');
    const win = BrowserWindow.getAllWindows()[0];
    view.submenu.items.find((i) => i.label.replace('&', '') === 'Focus mode').click({}, win, win.webContents);
  });
  await clickMenu();
  await wait(300);
  check('View › Focus mode goes into focus mode', (await page.locator('.focus-controls').count()) === 1 && !(await visible('.topbar')));
  check('and the banner shows again', await page.locator('.focus-banner').isVisible());
  check('with typewriter mode still on', (await chip.innerText()) === 'Typewriter: on');
  await clickMenu();
  await wait(300);
  check('and again comes back out', (await visible('.topbar')) && (await page.locator('.focus-controls').count()) === 0);

  // ---- the corner button ----
  await page.getByRole('button', { name: /^Focus/ }).click();
  await wait(300);
  await page.getByRole('button', { name: 'Leave focus mode', exact: true }).click();
  await wait(300);
  check('the × in the corner leaves too', (await visible('.topbar')) && (await typingInPage()));

  // ---- Esc when the find bar is open ----
  await page.getByRole('button', { name: /^Focus/ }).click();
  await wait(300);
  await page.keyboard.press('Control+f');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Find'); // the find box takes the cursor a moment after opening
  await page.keyboard.type('rain');
  check('find still works in focus mode', (await page.locator('.find-bar').count()) === 1 && (await page.locator('.find-match').count()) > 0);
  await page.keyboard.press('Escape');
  await wait(300);
  check('the first Esc closes find and stays in focus mode', (await page.locator('.find-bar').count()) === 0 && (await page.locator('.focus-controls').count()) === 1);
  await page.keyboard.press('Escape');
  await wait(300);
  check('the second Esc leaves', (await page.locator('.focus-controls').count()) === 0 && (await visible('.topbar')));

  // ---- with two documents side by side ----
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ProseMirror').length === 1 && !document.querySelector('.ProseMirror').textContent.includes('Line 1'));
  await wait(300);
  await page.getByLabel('Document title').fill('Outline');
  await page.getByLabel('Document title').press('Enter');
  await wait(300); // Enter hands the cursor back to the page
  await page.keyboard.type('plan the flood');
  await wait(900);
  await page.getByRole('button', { name: /Side by side/ }).click();
  await page.getByRole('menuitem', { name: 'Chapter 4' }).click();
  await page.getByRole('region', { name: 'Right document' }).waitFor();
  await wait(300);
  const left = page.getByRole('region', { name: 'Left document' });
  const right = page.getByRole('region', { name: 'Right document' });
  await right.locator('.ProseMirror').click();
  await right.getByRole('button', { name: 'Focus mode' }).click();
  await wait(300);
  check('in a split, focus mode shows only the side you were in', (await right.isVisible()) && !(await left.isVisible()) && !(await visible('.split-divider')));
  check('as one full-width page', (await right.boundingBox()).width > 1100, String((await right.boundingBox()).width));
  await page.keyboard.press('Escape');
  await wait(300);
  check('and leaving brings both sides back', (await left.isVisible()) && (await right.isVisible()) && (await visible('.split-divider')));
  check('with what was written still there', (await left.locator('.ProseMirror').innerText()).includes('plan the flood')
    && (await right.locator('.ProseMirror').innerText()).includes('Line 40'),
    `${await left.locator('.ProseMirror').innerText()} | ${(await right.locator('.ProseMirror').innerText()).slice(-60)}`);

  // ---- the setting survives a restart ----
  await app.close();
  ({ app, page } = await launch());
  await page.locator('.doc-list li .doc-link').first().click();
  await page.waitForSelector('.ProseMirror');
  await wait(300);
  await page.getByRole('button', { name: /^Focus/ }).click();
  await wait(300);
  check('after a restart, typewriter mode is still on', (await page.getByRole('button', { name: /^Typewriter:/ }).innerText()) === 'Typewriter: on');
  await page.keyboard.press('Escape');
} catch (e) {
  results.push(`FAIL  threw: ${e.message}`);
} finally {
  await app?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(results.join('\n'));
