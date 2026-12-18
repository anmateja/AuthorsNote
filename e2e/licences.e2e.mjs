// Tests the third-party licences page in the real desktop app: that the build
// wrote it, that Settings shows it, and that it lists what the app is built with.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const APP = process.argv[2] ?? process.cwd();
const electronBin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'authorsnote-licences-'));
const results = [];
const check = (name, ok, detail = '') =>
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${String(detail).replace(/\s+/g, ' ')})` : ''}`);

const app = await electron.launch({ executablePath: electronBin, args: [APP, `--user-data-dir=${path.join(root, 'profile')}`], cwd: APP });
try {
  await app.evaluate(({ app: a }, dir) => a.setPath('documents', dir), path.join(root, 'Documents'));
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');

  check('the build wrote the page', fs.existsSync(path.join(APP, 'dist', 'third-party-licences.html')));

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('radio', { name: 'Dark' }).click();
  await page.getByRole('button', { name: 'View licences' }).click();
  check('Settings opens it in a dialog', await page.getByRole('dialog', { name: 'Third-party licences' }).isVisible());

  const frame = page.frameLocator('iframe[title="Third-party licences"]');
  await frame.locator('h1').waitFor({ timeout: 5000 });
  const names = await frame.locator('h2').allInnerTexts();
  const text = await frame.locator('body').innerText();
  check('it lists many packages', names.length > 50, String(names.length));
  check('including the ones the editor is built on', ['react ', '@tiptap/core ', 'prosemirror-model ', 'docx ', 'jszip ', 'mammoth ', 'recharts ', 'diff ']
    .every((n) => names.some((h) => h.startsWith(n))), names.slice(0, 5).join(', '));
  check('and what packages carry inside them', names.some((h) => h.startsWith('pako ')));
  check('and the updater the desktop app loads', names.some((h) => h.startsWith('electron-updater ')));
  check("but not the app itself or build tools", !names.some((h) => /^(nano-writer|vite|typescript|vitest|electron) /.test(h)));
  check('with the licence texts', text.includes('Permission is hereby granted, free of charge') && text.includes('MIT'));
  check('and where to find the Electron and Chromium notices', text.includes('LICENSE.electron.txt') && text.includes('LICENSES.chromium.html'));
  check('in the app\'s dark theme', (await frame.locator('html').getAttribute('data-theme')) === 'dark'
    && (await frame.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor)) === 'rgb(26, 26, 25)');

  await page.keyboard.press('Escape');
  check('Esc closes it', (await page.getByRole('dialog').count()) === 0);
} catch (e) {
  results.push(`FAIL  threw: ${e.message}`);
} finally {
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(results.join('\n'));
