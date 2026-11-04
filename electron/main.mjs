// Electron main process: owns the window, the app menu, native dialogs and all
// file-system access. The renderer (the React app) reaches these only through
// the small API exposed in preload.cjs.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupUpdates } from './updates.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const DOC_EXT = 'nwd';
const DOC_FILTER = { name: 'NaNo Writer document', extensions: [DOC_EXT] };
const DATA_FILTER = { name: 'NaNo Writer data', extensions: ['json'] };

/** @type {BrowserWindow | null} */
let win = null;
/** .nwd paths passed on the command line (e.g. double-clicked in Explorer) not yet handed to the renderer. */
let pendingOpens = [];

// ---------- single instance + "Open with" ----------

const docPathsFrom = (argv) =>
  argv.filter((a) => a.toLowerCase().endsWith(`.${DOC_EXT}`) && existsSync(a)).map((a) => path.resolve(a));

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
  app.whenReady().then(() => {
    registerIpc();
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

function createWindow() {
  restoreTheme();
  win = new BrowserWindow({
    // Matches --bg in styles.css, so the window isn't white while the page loads.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#121211' : '#f4f2ee',
    width: 1280,
    height: 860,
    minWidth: 720,
    minHeight: 500,
    title: 'NaNo Writer',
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
  else win.loadFile(path.join(here, '..', 'dist', 'index.html'));

  // Links in documents open in the default browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    const internal = DEV_URL ? url.startsWith(DEV_URL) : url.startsWith('file:');
    if (!internal) {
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
  // to disk. If the page doesn't answer within 5 seconds, close anyway.
  closeApproved = false;
  win.on('close', (e) => {
    if (closeApproved) return;
    e.preventDefault();
    if (closeTimer) return; // already waiting for the page
    win?.webContents.send('prepare-close');
    closeTimer = setTimeout(approveClose, 5000);
  });
  win.on('closed', () => { win = null; });
}

let closeApproved = false;
/** @type {NodeJS.Timeout | undefined} */
let closeTimer;
function approveClose() {
  clearTimeout(closeTimer);
  closeTimer = undefined;
  closeApproved = true;
  win?.close();
}

const send = (channel) => () => win?.webContents.send('menu', channel);

/** Same rule as the app's word counter (src/lib/wordcount.ts), for menu labels. */
const countWords = (text) => text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;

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
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }]),
      ],
    },
  ]);
}

// ---------- file helpers ----------

/**
 * On Windows, antivirus or the search indexer can hold a just-written file open
 * for a moment, and renaming it then fails. Those locks clear quickly, so retry
 * briefly before giving up.
 */
async function renameWithRetry(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(from, to);
    } catch (e) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      await new Promise((r) => setTimeout(r, 50 * 2 ** attempt)); // 50 ms up to 1.6 s
    }
  }
}

/** Paths the user picked in the export dialog and that haven't been written yet. */
const approvedExports = new Set();

/** Writes go through a per-file queue and a temp file + rename, so a crash mid-save never leaves half a document. */
const queues = new Map();
function writeAtomic(file, data) {
  const prev = queues.get(file) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
    await fs.writeFile(tmp, data);
    await renameWithRetry(tmp, file);
  });
  queues.set(file, next);
  next.finally(() => { if (queues.get(file) === next) queues.delete(file); });
  return next;
}

function assertDocPath(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || path.extname(p).toLowerCase() !== `.${DOC_EXT}`) {
    throw new Error(`Not a NaNo Writer document path: ${p}`);
  }
}

/** Characters Windows doesn't allow in file names. */
const cleanName = (name) =>
  (String(name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/[. ]+$/, '').trim() || 'Untitled document').slice(0, 120);

/** "Chapter 1.nwd", or "Chapter 1 (2).nwd" if that already exists. */
async function uniquePath(dir, base, ext, except) {
  for (let i = 1; ; i++) {
    const candidate = path.join(dir, `${base}${i === 1 ? '' : ` (${i})`}.${ext}`);
    if (candidate === except || !existsSync(candidate)) return candidate;
  }
}

/** "My Novel", or "My Novel (2)" if that folder already exists. */
async function uniqueDir(parent, base, except) {
  for (let i = 1; ; i++) {
    const candidate = path.join(parent, `${base}${i === 1 ? '' : ` (${i})`}`);
    if (candidate === except || !existsSync(candidate)) return candidate;
  }
}

const PROJECT_FILE = 'project.json';
const isProjectDir = (dir) => path.isAbsolute(dir) && existsSync(path.join(dir, PROJECT_FILE));

/** Project operations only ever touch folders that really are projects. */
function assertProjectDir(dir) {
  if (typeof dir !== 'string' || !isProjectDir(dir)) throw new Error(`Not a NaNo Writer project folder: ${dir}`);
}

const defaultDocsDir = () => path.join(app.getPath('documents'), 'NaNo Writer');

const dialogDir = (dir) => (dir && existsSync(dir) ? dir : defaultDocsDir());

// ---------- IPC ----------

function registerIpc() {
  const handle = (channel, fn) => ipcMain.handle(channel, (_e, ...args) => fn(...args));

  handle('defaultDocsDir', async () => {
    const dir = defaultDocsDir();
    await fs.mkdir(dir, { recursive: true });
    return dir;
  });

  handle('pickFolder', async (startDir) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choose a folder',
      defaultPath: dialogDir(startDir),
      properties: ['openDirectory', 'createDirectory'],
    });
    return r.canceled ? null : r.filePaths[0];
  });

  handle('openDocDialog', async (startDir) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Open document',
      defaultPath: dialogDir(startDir),
      filters: [DOC_FILTER],
      properties: ['openFile', 'multiSelections'],
    });
    return r.canceled ? [] : r.filePaths;
  });

  handle('readDoc', async (file) => {
    assertDocPath(file);
    return fs.readFile(file, 'utf8');
  });

  handle('writeDoc', async (file, data) => {
    assertDocPath(file);
    await writeAtomic(file, data);
  });

  /** Creates a new document file in `dir`, named after the title, without overwriting anything. */
  handle('createDoc', async (dir, title, data) => {
    const file = await uniquePath(dir, cleanName(title), DOC_EXT);
    await writeAtomic(file, data);
    return file;
  });

  /** Renames a document file to match its title; returns the (possibly unchanged) path. */
  handle('renameDoc', async (file, title) => {
    assertDocPath(file);
    const target = await uniquePath(path.dirname(file), cleanName(title), DOC_EXT, file);
    if (target === file) return file;
    await (queues.get(file) ?? Promise.resolve());
    await renameWithRetry(file, target);
    return target;
  });

  // ---------- projects: a folder holding project.json and the project's .nwd files ----------

  /** Creates a new project folder inside `parentDir`, without reusing an existing folder. */
  handle('createProject', async (parentDir, name, data) => {
    const dir = await uniqueDir(parentDir, cleanName(name));
    await writeAtomic(path.join(dir, PROJECT_FILE), data);
    return dir;
  });

  /** Reads a project folder: its project.json and the .nwd files in it. Null if it isn't one. */
  handle('readProject', async (dir) => {
    if (typeof dir !== 'string' || !isProjectDir(dir)) return null;
    const entries = await fs.readdir(dir);
    return {
      data: await fs.readFile(path.join(dir, PROJECT_FILE), 'utf8'),
      docs: entries.filter((f) => f.toLowerCase().endsWith(`.${DOC_EXT}`)).map((f) => path.join(dir, f)),
    };
  });

  handle('writeProject', async (dir, data) => {
    assertProjectDir(dir);
    await writeAtomic(path.join(dir, PROJECT_FILE), data);
  });

  /** Renames a project's folder to match its name; returns the (possibly unchanged) path. */
  handle('renameProject', async (dir, name) => {
    assertProjectDir(dir);
    const target = await uniqueDir(path.dirname(dir), cleanName(name), dir);
    if (target !== dir) await renameWithRetry(dir, target);
    return target;
  });

  /** Moves a document's file into another folder, never overwriting; returns its new path. */
  handle('moveDoc', async (file, destDir) => {
    assertDocPath(file);
    if (path.resolve(path.dirname(file)).toLowerCase() === path.resolve(destDir).toLowerCase()) return file;
    await fs.mkdir(destDir, { recursive: true });
    const target = await uniquePath(destDir, path.basename(file, path.extname(file)), DOC_EXT);
    await (queues.get(file) ?? Promise.resolve());
    try {
      await renameWithRetry(file, target);
    } catch (e) {
      if (e.code !== 'EXDEV') throw e; // different drive: rename can't work, so copy then delete
      await fs.copyFile(file, target);
      await fs.unlink(file);
    }
    return target;
  });

  /** Stops a folder being a project: removes project.json, and the folder too if that leaves it empty. */
  handle('dissolveProject', async (dir) => {
    assertProjectDir(dir);
    await fs.unlink(path.join(dir, PROJECT_FILE));
    await fs.rmdir(dir).catch(() => {}); // not empty: other files stay where they are
  });

  /** Moves a project folder, with everything in it, to the Recycle Bin. */
  handle('trashProject', async (dir) => {
    assertProjectDir(dir);
    await shell.trashItem(dir);
  });

  /** Asks which folder to export a project into; only that folder can then be written to. */
  handle('chooseExportFolder', async (startDir) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Export project into this folder',
      defaultPath: dialogDir(startDir),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths.length) return null;
    approvedExports.add(r.filePaths[0]);
    return r.filePaths[0];
  });

  /** Creates "<parent>\<name>" (never reusing a folder) and writes the files into it. */
  handle('writeExportFolder', async (parentDir, name, files) => {
    if (!approvedExports.delete(parentDir)) throw new Error('Export folder was not chosen by the user.');
    const dir = await uniqueDir(parentDir, cleanName(name));
    await fs.mkdir(dir, { recursive: true });
    for (const f of files) await writeAtomic(path.join(dir, path.basename(f.name)), Buffer.from(f.bytes));
    return dir;
  });

  handle('saveDocAs', async (startDir, title, data) => {
    const r = await dialog.showSaveDialog(win, {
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
    const r = await dialog.showSaveDialog(win, {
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
    const r = await dialog.showOpenDialog(win, {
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
  });

  handle('showInFolder', async (file) => {
    if (typeof file !== 'string') return;
    if (existsSync(file) && (await fs.stat(file)).isDirectory()) await shell.openPath(file);
    else shell.showItemInFolder(file);
  });

  /** Metrics backup: asks where to save it, then writes the JSON there. Returns the path or null. */
  handle('saveDataFile', async (startDir, defaultName, text) => {
    const r = await dialog.showSaveDialog(win, {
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
    const r = await dialog.showOpenDialog(win, {
      title: 'Import word counts and goals',
      defaultPath: dialogDir(startDir),
      filters: [DATA_FILTER, { name: 'All files', extensions: ['*'] }],
      properties: ['openFile'],
    });
    if (r.canceled || !r.filePaths.length) return null;
    const file = r.filePaths[0];
    if ((await fs.stat(file)).size > 20 * 1024 * 1024) throw new Error('That file is too large to be a NaNo Writer data file.');
    return { path: file, text: await fs.readFile(file, 'utf8') };
  });

  /** Light/dark for the window frame, menu bar, right-click menus and file dialogs. */
  handle('setTheme', async (theme) => {
    if (theme !== 'light' && theme !== 'dark' && theme !== 'system') return;
    nativeTheme.themeSource = theme;
    // Remembered so the next window opens in the right colours before the page loads.
    await fs.writeFile(themeFile(), JSON.stringify({ theme })).catch(() => {});
  });

  /** The page has saved everything; the window may close now. */
  handle('readyToClose', async () => approveClose());

  handle('takePendingOpens', async () => {
    const paths = pendingOpens;
    pendingOpens = [];
    return paths;
  });
}
