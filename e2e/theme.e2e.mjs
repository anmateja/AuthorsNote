// Desktop: the theme switch changes the page and the native window theme, and survives a restart.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createRequire } from 'node:module';
const APP = process.argv[2] ?? process.cwd();
const bin = createRequire(path.join(APP, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-theme-'));
const profile = path.join(root, 'p');
const results = [];
const check = (n, ok, d = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? `  (${d})` : ''}`);
const launch = async () => {
  const app = await electron.launch({ executablePath: bin, args: [APP, `--user-data-dir=${profile}`], cwd: APP });
  const page = await app.firstWindow();
  await page.waitForSelector('.topbar');
  return { app, page };
};
const native = (app) => app.evaluate(({ nativeTheme, BrowserWindow }) => ({
  source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors, bg: BrowserWindow.getAllWindows()[0].getBackgroundColor(),
}));
try {
  let { app, page } = await launch();
  check('first run follows the system', (await native(app)).source === 'system');
  await page.getByRole('link', { name: 'Settings' }).click();
  const other = (await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)) ? 'Light' : 'Dark';
  const want = other.toLowerCase();
  await page.getByRole('radio', { name: other }).click();
  await page.waitForTimeout(300);
  const n1 = await native(app);
  check(`choosing ${other} switches the page`, (await page.evaluate(() => document.documentElement.dataset.theme)) === want);
  check(`…and the window frame and menus`, n1.source === want && n1.dark === (want === 'dark'), JSON.stringify(n1));
  check('the choice is remembered for the window', JSON.parse(fs.readFileSync(path.join(profile, 'theme.json'), 'utf8')).theme === want);
  await app.close();

  ({ app, page } = await launch());
  const n2 = await native(app);
  check('after restart: window starts in the chosen theme', n2.source === want && n2.bg.toLowerCase() === (want === 'dark' ? '#121211' : '#f4f2ee'), JSON.stringify(n2));
  check('after restart: page is in the chosen theme', (await page.evaluate(() => document.documentElement.dataset.theme)) === want);
  const accent = await page.evaluate(() => getComputedStyle(document.querySelector('.btn.primary')).backgroundColor);
  check('New button is purple', accent === 'rgb(169, 73, 214)', accent);
  await app.close();
} catch (e) {
  check('test run completed', false, e.stack?.split('\n').slice(0, 3).join(' / '));
} finally {
  console.log(results.join('\n'));
  fs.rmSync(root, { recursive: true, force: true });
}
