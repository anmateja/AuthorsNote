// Automatic updates for the installed desktop app, using electron-updater.
//
// How it works: the installed app contains `resources/app-update.yml`, which
// electron-builder writes from the `publish` setting in
// electron-builder.config.cjs (the GitHub repo releases are published to).
// electron-updater reads `latest.yml` from the newest release there, and if
// its version is higher than the running app's, downloads the new installer
// in the background. It's installed when the user picks "Restart now", or
// silently the next time they quit.
//
// If the app is code-signed, electron-updater also checks that the downloaded
// installer is signed by the same publisher before running it, so a tampered
// download is refused.
import { app, ipcMain } from 'electron';
import updaterPkg from 'electron-updater';

const { autoUpdater } = updaterPkg; // electron-updater is CommonJS

const FIRST_CHECK_DELAY_MS = 10_000; // let the app finish starting first
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/**
 * What the app shows about updates.
 * state: 'unsupported' | 'idle' | 'checking' | 'up-to-date' | 'downloading' | 'ready' | 'error'
 */
/** @type {{ state: string, currentVersion: string, [key: string]: unknown }} */
let status = { state: 'idle', currentVersion: app.getVersion() };
/** @type {() => Electron.BrowserWindow | null} */
let getWindow = () => null;

/** @param {{ state: string, [key: string]: unknown }} next */
function setStatus(next) {
  status = { ...next, currentVersion: app.getVersion() };
  getWindow()?.webContents.send('updates:status', status);
}

/** Turns updater errors into something a writer can act on. */
/** @param {unknown} err */
function friendlyError(err) {
  const text = String(err instanceof Error ? err.message : err);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET_DISCONNECTED|net::/i.test(text)) {
    return "Couldn't reach the update server. Check your internet connection.";
  }
  if (/404|no published versions|Cannot find latest/i.test(text)) {
    return 'No updates have been published yet.';
  }
  if (/not signed by the application owner|publisherName/i.test(text)) {
    return "The update wasn't signed by AuthorsNote's publisher, so it wasn't installed.";
  }
  return `Update check failed: ${text.split('\n')[0]}`;
}

async function check() {
  // Don't restart a download in progress, or replace one that's ready to install.
  if (status.state === 'downloading' || status.state === 'ready') return status;
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    setStatus({ state: 'error', message: friendlyError(err) });
  }
  return status;
}

/**
 * @param {{ getWindow: () => Electron.BrowserWindow | null, beforeInstall: () => void }} options
 *   beforeInstall runs just before the app quits to install, after the page has saved.
 */
export function setupUpdates(options) {
  getWindow = options.getWindow;
  // Development builds have nothing to update, unless testing the updater
  // against a local server (see dev-app-update.yml in the README).
  const enabled = app.isPackaged || process.env.AUTHORSNOTE_DEV_UPDATES === '1';

  ipcMain.handle('updates:status', () => status);
  ipcMain.handle('updates:check', () => (enabled ? check() : status));
  ipcMain.handle('updates:install', () => {
    if (status.state !== 'ready') return;
    options.beforeInstall();
    // Not silent: the installer's progress window shows. Run the app again afterwards.
    autoUpdater.quitAndInstall(false, true);
  });

  if (!enabled) {
    setStatus({ state: 'unsupported' });
    return;
  }
  if (!app.isPackaged) autoUpdater.forceDevUpdateConfig = true;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => setStatus({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => setStatus({ state: 'up-to-date', checkedAt: Date.now() }));
  autoUpdater.on('update-available', (info) => setStatus({ state: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) =>
    setStatus({ ...status, state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => setStatus({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (err) => setStatus({ state: 'error', message: friendlyError(err) }));

  setTimeout(check, FIRST_CHECK_DELAY_MS);
  setInterval(check, CHECK_EVERY_MS);
}
