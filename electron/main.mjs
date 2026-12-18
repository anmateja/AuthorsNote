// Electron main process: owns the window, the app menu, native dialogs and all
// file-system access. The renderer (the React app) reaches these only through
// the small API exposed in preload.cjs.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertDocPath, assertProjectDir, cleanName, copyHistoryDir, countWords, createDocFile, createProjectDir,
  deleteKeptCopy, deleteVersionSnapshot, dissolveProjectDir, DOC_EXT, DOC_EXTS, hasDocExt, historyDir, moveDocFile, PROJECT_HISTORY_DIR,
  readDocChecked, readHistoryIndex, readKeptCopy, readProjectDir, readProjectHistoryIndex, readVersionSnapshot, renameDocFile,
  renameProjectDir, setAsideHistory, setAsideProjectHistory, writeAtomic, writeDocChecked, writeExportFolder, writeHistoryIndex,
  writeKeptCopy, writeProjectFile, writeProjectHistoryIndex, writeVersionSnapshot,
} from './files.mjs';
import { isAppPage } from './navigation.mjs';
import { installDictionaries, languagesFor, NO_DOWNLOADS_URL, SPELL_LANGUAGES } from './spelling.mjs';
import { setupUpdates } from './updates.mjs';
import { chooseUserDataDir } from './userData.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const APP_FILE = path.join(here, '..', 'dist', 'index.html');
const DOC_FILTER = { name: 'AuthorsNote document', extensions: DOC_EXTS };
const DATA_FILTER = { name: 'AuthorsNote data', extensions: ['json'] };

// The app's name, which Windows file and message dialogs use as their title. The saved settings and
// word counts live in a folder called AuthorsNote. One left by the app's old name is moved there. A
// --user-data-dir given on the command line (the tests do) is used as it is.
const userDataDir = app.commandLine.hasSwitch('user-data-dir')
  ? app.getPath('userData')
  : chooseUserDataDir(app.getPath('appData'));
app.setName('AuthorsNote');
app.setPath('userData', userDataDir);
app.setAppUserModelId('com.authorsnote.app');

/** @type {BrowserWindow | null} */
let win = null;
/** Document paths passed on the command line (e.g. double-clicked in Explorer) not yet handed to the renderer. */
/** @type {string[]} */
let pendingOpens = [];

// ---------- single instance + "Open with" ----------

/** @param {string[]} argv */
const docPathsFrom = (argv) =>
  argv.filter((a) => hasDocExt(a) && existsSync(a)).map((a) => path.resolve(a));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  pendingOpens = docPathsFrom(process.argv.slice(1));
  app.on('second-instance', (_e, argv) => {
    const paths = docPathsFrom(argv.slice(1));
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      for (const p of paths) win.webContents.send('open-path', p);
    }
  });
  app.whenReady().then(async () => {
    registerIpc();
    await prepareSpelling();
    createWindow();
    setupUpdates({ getWindow: () => win, beforeInstall: () => { closeApproved = true; } });
  });
  app.on('window-all-closed', () => app.quit());
}

const themeFile = () => path.join(app.getPath('userData'), 'theme.json');

/** The theme chosen last time, applied before the page loads. */
function restoreTheme() {
  try {
    const { theme } = JSON.parse(readFileSync(themeFile(), 'utf8'));
    if (theme === 'light' || theme === 'dark' || theme === 'system') nativeTheme.themeSource = theme;
  } catch {
    // First run: follow the system.
  }
}

const spellingFile = () => path.join(app.getPath('userData'), 'spelling.json');

/** The dictionary chosen last time, or null to follow the computer. */
function savedSpellLanguage() {
  try {
    return JSON.parse(readFileSync(spellingFile(), 'utf8')).language ?? null;
  } catch {
    return null; // First run.
  }
}

/** @param {unknown} language */
function applySpellLanguage(language) {
  const spelling = session.defaultSession;
  spelling.setSpellCheckerLanguages(languagesFor(language, app.getSystemLocale(), spelling.availableSpellCheckerLanguages));
}

/**
 * Before the page loads, so that the dictionaries are in place when Electron looks for them, and it
 * never asks for one from anywhere. A problem here costs the writer spell checking, not the app.
 */
async function prepareSpelling() {
  session.defaultSession.setSpellCheckerDictionaryDownloadURL(NO_DOWNLOADS_URL);
  try {
    await installDictionaries(path.join(here, 'dictionaries'), path.join(app.getPath('userData'), 'Dictionaries'));
    applySpellLanguage(savedSpellLanguage());
  } catch (e) {
    console.error("Couldn't set up the spelling dictionaries:", e);
  }
}

/**
 * The end-to-end tests can run with the window off the screen (`npm run test:e2e:hidden`), so they don't take
 * over the desktop. It's still a real, shown window, because some checks need real focus and visibility.
 * Only an app run from source honours this: an installed copy always opens where the writer can see it.
 */
const HIDDEN = !app.isPackaged && process.env.AN_E2E_HIDDEN === '1';

function createWindow() {
  restoreTheme();
  win = new BrowserWindow({
    ...(HIDDEN ? { x: -32000, y: -32000, skipTaskbar: true } : {}),
    // Matches --bg in styles.css, so the window isn't white while the page loads.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#121211' : '#f4f2ee',
    width: 1280,
    height: 860,
    minWidth: 720,
    minHeight: 500,
    title: 'AuthorsNote',
    icon: path.join(here, 'icon.png'),
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  if (DEV_URL) win.loadURL(DEV_URL);
  else win.loadFile(APP_FILE);

  // Links in documents open in the default browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    // Only the app's own page: any other page here would get the file API in preload.cjs.
    if (!isAppPage(url, { appFile: APP_FILE, devUrl: DEV_URL })) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  // Electron has no right-click menu of its own, so build one: spelling
  // suggestions for a misspelled word, the usual edit commands, and, for text
  // selected in the document, the app's two Delete commands.
  win.webContents.on('context-menu', (_e, params) => {
    /** @type {Electron.MenuItemConstructorOptions[]} */
    const items = [];
    if (params.misspelledWord) {
      const suggestions = params.dictionarySuggestions.slice(0, 6);
      for (const s of suggestions) items.push({ label: s, click: () => win?.webContents.replaceMisspelling(s) });
      if (!suggestions.length) items.push({ label: 'No suggestions', enabled: false });
      items.push(
        { label: 'Add to dictionary', click: () => win?.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) },
        { type: 'separator' },
      );
    }
    const can = params.editFlags;
    if (params.isEditable) {
      items.push(
        { role: 'cut', enabled: can.canCut },
        { role: 'copy', enabled: can.canCopy },
        { role: 'paste', enabled: can.canPaste },
      );
      // The document editor is a contenteditable ("none"); text boxes like the title are "input-text".
      const words = countWords(params.selectionText);
      if (params.formControlType === 'none' && words > 0) {
        items.push(
          { type: 'separator' },
          { label: `Delete ${words} word${words === 1 ? '' : 's'}`, click: send('deleteSelection') },
          {
            label: 'Delete, keep word credit',
            accelerator: 'CmdOrCtrl+Shift+Backspace',
            registerAccelerator: false, // the editor handles the shortcut itself
            click: send('deleteSelectionKeepCredit'),
          },
        );
      }
      items.push({ type: 'separator' }, { role: 'selectAll', enabled: can.canSelectAll });
    } else if (params.selectionText.trim()) {
      items.push({ role: 'copy' });
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win ?? undefined });
  });

  Menu.setApplicationMenu(buildMenu());
  // Before the window closes (Exit, the X button, or installing an update),
  // ask the page to finish saving and wait for the files to be written.
  // Otherwise the app could quit while the last autosave is still on its way
  // to disk. If that fails or takes too long, the writer decides what happens.
  closeApproved = false;
  win.on('close', (e) => {
    if (closeApproved) return;
    e.preventDefault();
    if (closeTimer || closePrompt) return; // already waiting for the page, or the writer
    askPageToSave();
  });
  win.on('closed', () => { win = null; });
}

let closeApproved = false;
/** @type {NodeJS.Timeout | undefined} */
let closeTimer;
/** Closes the question below, if it's showing. @type {AbortController | undefined} */
let closePrompt;
const CLOSE_WAIT_MS = 5000;

function askPageToSave() {
  win?.webContents.send('prepare-close');
  closeTimer = setTimeout(() => {
    closeTimer = undefined;
    askBeforeClosing('AuthorsNote is still saving.', 'If you close it now, your latest changes may be lost.');
  }, CLOSE_WAIT_MS);
}

/** The document files aren't known to be safe, so closing is up to the writer. */
/** @param {string} message @param {string} detail */
async function askBeforeClosing(message, detail) {
  if (!win) return;
  const asking = new AbortController();
  closePrompt = asking;
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    title: 'AuthorsNote',
    message,
    detail,
    buttons: ['Try again', 'Keep AuthorsNote open', 'Close anyway'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
    signal: asking.signal,
  });
  if (closePrompt === asking) closePrompt = undefined;
  if (asking.signal.aborted) return;
  if (response === 0) askPageToSave();
  else if (response === 2) approveClose();
}

/** The page has finished saving, apart from any documents it names. */
/** @param {string[] | undefined} unsaved */
function pageFinishedSaving(unsaved) {
  clearTimeout(closeTimer);
  closeTimer = undefined;
  closePrompt?.abort();
  closePrompt = undefined;
  const titles = Array.isArray(unsaved) ? unsaved.filter((title) => typeof title === 'string') : [];
  if (!titles.length) {
    approveClose();
    return;
  }
  askBeforeClosing(
    `AuthorsNote couldn't save ${titles.length === 1 ? `"${titles[0]}"` : `${titles.length} documents`}.`,
    `${titles.length === 1 ? '' : `${titles.join(', ')}\n\n`}If you close it now, your latest changes will be lost. Check that the disk has space and the file isn't open in another program, then try again.`,
  );
}

function approveClose() {
  clearTimeout(closeTimer);
  closeTimer = undefined;
  closeApproved = true;
  win?.close();
}

/** @param {string} channel */
const send = (channel) => () => win?.webContents.send('menu', channel);


function buildMenu() {
  return Menu.buildFromTemplate([
    {
      label: '&File',
      submenu: [
        { label: '&New document', accelerator: 'CmdOrCtrl+N', click: send('new') },
        { label: '&Open…', accelerator: 'CmdOrCtrl+O', click: send('open') },
        { label: '&Import…', accelerator: 'CmdOrCtrl+Shift+O', click: send('import') },
        { type: 'separator' },
        { label: '&Save', accelerator: 'CmdOrCtrl+S', click: send('save') },
        { label: 'Save &As…', accelerator: 'CmdOrCtrl+Shift+S', click: send('saveAs') },
        { label: 'Save &version…', accelerator: 'F5', click: send('saveVersion') },
        { label: '&Export…', accelerator: 'CmdOrCtrl+E', click: send('export') },
        { type: 'separator' },
        { label: 'Se&ttings', accelerator: 'CmdOrCtrl+,', click: send('settings') },
        { type: 'separator' },
        { role: 'quit', label: 'E&xit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: '&View',
      submenu: [
        { label: '&Home', accelerator: 'CmdOrCtrl+H', click: send('home') },
        { label: '&Metrics', accelerator: 'CmdOrCtrl+M', click: send('metrics') },
        { type: 'separator' },
        { label: '&Focus mode', accelerator: 'CmdOrCtrl+Shift+F', click: send('focus') },
        { label: '&Versions', click: send('versions') },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : /** @type {Electron.MenuItemConstructorOptions[]} */ ([{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }])),
      ],
    },
  ]);
}

// ---------- file helpers ----------

/** Paths the user picked in the export dialog and that haven't been written yet. */
const approvedExports = new Set();

/**
 * Where new documents go: Documents\AuthorsNote. The app used to be called NaNo Writer, so a
 * Documents\NaNo Writer folder that's already there keeps being used (its documents are
 * found by their saved paths, so moving them would break that).
 */
const defaultDocsDir = () => {
  const docs = app.getPath('documents');
  const next = path.join(docs, 'AuthorsNote');
  const old = path.join(docs, 'NaNo Writer');
  return !existsSync(next) && existsSync(old) ? old : next;
};

/** @param {string | null | undefined} dir */
const dialogDir = (dir) => (dir && existsSync(dir) ? dir : defaultDocsDir());

// ---------- IPC ----------

/**
 * The window's file API, as the app sees it (src/lib/desktop.ts). The methods below are the ones
 * that go to the main process by their own name; the update ones are in updates.mjs.
 * @typedef {import('../src/lib/desktop').DesktopApi} DesktopApi
 * @typedef {Exclude<keyof DesktopApi, 'platform' | 'getUpdateStatus' | 'checkForUpdates' | 'installUpdate' | `on${string}`>} Channel
 */

/** Dialogs open over the window, or on their own if it has gone: Electron accepts null here, its types don't. */
const parent = () => /** @type {BrowserWindow} */ (/** @type {unknown} */ (win));

function registerIpc() {
  /**
   * Answers one call from the page. Checked against DesktopApi, so a handler whose arguments
   * or result differ from what the page expects is a type error.
   * @template {Channel} K
   * @param {K} channel
   * @param {(...args: Parameters<DesktopApi[K]>) => Awaited<ReturnType<DesktopApi[K]>> | ReturnType<DesktopApi[K]>} fn
   */
  const handle = (channel, fn) => ipcMain.handle(channel, (_e, ...args) => fn(...(/** @type {Parameters<DesktopApi[K]>} */ (args))));

  handle('defaultDocsDir', async () => {
    const dir = defaultDocsDir();
    await fs.mkdir(dir, { recursive: true });
    return dir;
  });

  handle('pickFolder', async (startDir) => {
    const r = await dialog.showOpenDialog(parent(), {
      title: 'Choose a folder',
      defaultPath: dialogDir(startDir),
      properties: ['openDirectory', 'createDirectory'],
    });
    return r.canceled ? null : r.filePaths[0];
  });

  handle('openDocDialog', async (startDir) => {
    const r = await dialog.showOpenDialog(parent(), {
      title: 'Open document',
      defaultPath: dialogDir(startDir),
      filters: [DOC_FILTER],
      properties: ['openFile', 'multiSelections'],
    });
    return r.canceled ? [] : r.filePaths;
  });

  handle('readDoc', async (file) => {
    assertDocPath(file);
    return readDocChecked(file);
  });

  handle('writeDoc', async (file, data, expectedRevision) => {
    assertDocPath(file);
    return writeDocChecked(file, data, expectedRevision);
  });

  handle('createDoc', createDocFile);
  handle('renameDoc', renameDocFile);

  // ---------- version history: a folder beside each document that has versions ----------

  handle('historyReadIndex', readHistoryIndex);
  handle('historyWriteIndex', writeHistoryIndex);
  handle('historyReadSnapshot', readVersionSnapshot);
  handle('historyWriteSnapshot', writeVersionSnapshot);
  handle('historyDeleteSnapshot', deleteVersionSnapshot);
  handle('historySetAside', setAsideHistory);
  handle('historyCopy', copyHistoryDir);

  // ---------- projects: a folder holding project.json and the project's document files ----------

  handle('createProject', createProjectDir);
  handle('readProject', readProjectDir);
  handle('writeProject', writeProjectFile);
  handle('renameProject', renameProjectDir);
  handle('moveDoc', moveDocFile);
  /** The project's own versions go to the Recycle Bin, as they mean nothing without it. Documents keep their versions. */
  handle('dissolveProject', async (dir) => {
    assertProjectDir(dir);
    const history = path.join(dir, PROJECT_HISTORY_DIR);
    if (existsSync(history)) await shell.trashItem(history).catch(() => {});
    await dissolveProjectDir(dir);
  });
  handle('projectHistoryReadIndex', readProjectHistoryIndex);
  handle('projectHistoryWriteIndex', writeProjectHistoryIndex);
  handle('projectHistoryReadCopy', readKeptCopy);
  handle('projectHistoryWriteCopy', writeKeptCopy);
  handle('projectHistoryDeleteCopy', deleteKeptCopy);
  handle('projectHistorySetAside', setAsideProjectHistory);

  /** Moves a project folder, with everything in it, to the Recycle Bin. */
  handle('trashProject', async (dir) => {
    assertProjectDir(dir);
    await shell.trashItem(dir);
  });

  /** Asks which folder to export a project into; only that folder can then be written to. */
  handle('chooseExportFolder', async (startDir) => {
    const r = await dialog.showOpenDialog(parent(), {
      title: 'Export project into this folder',
      defaultPath: dialogDir(startDir),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths.length) return null;
    approvedExports.add(r.filePaths[0]);
    return r.filePaths[0];
  });

  /** Writes the export into a new folder inside the one just chosen. */
  handle('writeExportFolder', async (parentDir, name, files) => {
    if (!approvedExports.delete(parentDir)) throw new Error('Export folder was not chosen by the user.');
    return writeExportFolder(parentDir, name, files);
  });

  handle('saveDocAs', async (startDir, title, data) => {
    const r = await dialog.showSaveDialog(parent(), {
      title: 'Save document as',
      defaultPath: path.join(dialogDir(startDir), `${cleanName(title)}.${DOC_EXT}`),
      filters: [DOC_FILTER],
    });
    if (r.canceled || !r.filePath) return null;
    const file = path.extname(r.filePath) ? r.filePath : `${r.filePath}.${DOC_EXT}`;
    assertDocPath(file);
    await writeAtomic(file, data);
    return file;
  });

  /**
   * Asks where to export. The dialog's "Save as type" list holds every format,
   * so the extension of the returned path tells the app which format to produce.
   */
  handle('chooseExportPath', async (startDir, title, formats) => {
    const r = await dialog.showSaveDialog(parent(), {
      title: 'Export document',
      defaultPath: path.join(dialogDir(startDir), `${cleanName(title)}.${formats[0].ext}`),
      filters: formats.map((f) => ({ name: f.label, extensions: [f.ext] })),
    });
    if (r.canceled || !r.filePath) return null;
    approvedExports.add(r.filePath);
    return r.filePath;
  });

  /** Writes export bytes, but only to a path the user just chose in the export dialog. */
  handle('writeExport', async (file, bytes) => {
    if (!approvedExports.delete(file)) throw new Error('Export path was not chosen by the user.');
    await writeAtomic(file, Buffer.from(bytes));
  });

  /** Lets the user pick files to import; returns their names and contents. */
  handle('importDialog', async (startDir, extensions) => {
    const r = await dialog.showOpenDialog(parent(), {
      title: 'Import document',
      defaultPath: dialogDir(startDir),
      filters: [{ name: 'Documents', extensions }, { name: 'All files', extensions: ['*'] }],
      properties: ['openFile'],
    });
    if (r.canceled || !r.filePaths.length) return null;
    const file = r.filePaths[0];
    return { path: file, name: path.basename(file), bytes: await fs.readFile(file) };
  });

  handle('exists', async (file) => typeof file === 'string' && existsSync(file));

  handle('trashDoc', async (file) => {
    assertDocPath(file);
    if (existsSync(file)) await shell.trashItem(file);
    // The document has gone by now, so trouble with its history shouldn't report that as failed.
    const history = historyDir(file);
    if (existsSync(history)) await shell.trashItem(history).catch(() => {});
  });

  handle('showInFolder', async (file) => {
    if (typeof file !== 'string') return;
    if (existsSync(file) && (await fs.stat(file)).isDirectory()) await shell.openPath(file);
    else shell.showItemInFolder(file);
  });

  /** Metrics backup: asks where to save it, then writes the JSON there. Returns the path or null. */
  handle('saveDataFile', async (startDir, defaultName, text) => {
    const r = await dialog.showSaveDialog(parent(), {
      title: 'Export word counts and goals',
      defaultPath: path.join(dialogDir(startDir), defaultName),
      filters: [DATA_FILTER],
    });
    if (r.canceled || !r.filePath) return null;
    await writeAtomic(r.filePath, text);
    return r.filePath;
  });

  /** Metrics backup: lets the user pick one and returns its path and text, or null. */
  handle('openDataFile', async (startDir) => {
    const r = await dialog.showOpenDialog(parent(), {
      title: 'Import word counts and goals',
      defaultPath: dialogDir(startDir),
      filters: [DATA_FILTER, { name: 'All files', extensions: ['*'] }],
      properties: ['openFile'],
    });
    if (r.canceled || !r.filePaths.length) return null;
    const file = r.filePaths[0];
    if ((await fs.stat(file)).size > 20 * 1024 * 1024) throw new Error('That file is too large to be an AuthorsNote data file.');
    return { path: file, text: await fs.readFile(file, 'utf8') };
  });

  /** Light/dark for the window frame, menu bar, right-click menus and file dialogs. */
  handle('setTheme', async (theme) => {
    if (theme !== 'light' && theme !== 'dark' && theme !== 'system') return;
    nativeTheme.themeSource = theme;
    // Remembered so the next window opens in the right colours before the page loads.
    await fs.writeFile(themeFile(), JSON.stringify({ theme })).catch(() => {});
  });

  /** Null follows the computer. Remembered so that the next start can apply it before the page loads. */
  handle('setSpellLanguage', async (language) => {
    if (language !== null && !SPELL_LANGUAGES.includes(language)) return;
    applySpellLanguage(language);
    await fs.writeFile(spellingFile(), JSON.stringify({ language })).catch(() => {});
  });

  handle('readyToClose', async (unsaved) => pageFinishedSaving(unsaved));

  handle('takePendingOpens', async () => {
    const paths = pendingOpens;
    pendingOpens = [];
    return paths;
  });
}
