// Exposes a small, fixed API to the React app as `window.desktop`.
// Must be CommonJS: sandboxed preload scripts can't be ES modules.
const { contextBridge, ipcRenderer } = require('electron');

/** @param {string} channel */
const call = (channel) => (/** @type {unknown[]} */ ...args) => ipcRenderer.invoke(channel, ...args);

/** @param {string} channel */
const listen = (channel) => (/** @type {(value: any) => void} */ callback) => {
  const handler = (/** @type {unknown} */ _event, /** @type {unknown} */ value) => callback(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  defaultDocsDir: call('defaultDocsDir'),
  pickFolder: call('pickFolder'),
  openDocDialog: call('openDocDialog'),
  readDoc: call('readDoc'),
  writeDoc: call('writeDoc'),
  createDoc: call('createDoc'),
  renameDoc: call('renameDoc'),
  historyReadIndex: call('historyReadIndex'),
  historyWriteIndex: call('historyWriteIndex'),
  historyReadSnapshot: call('historyReadSnapshot'),
  historyWriteSnapshot: call('historyWriteSnapshot'),
  historyDeleteSnapshot: call('historyDeleteSnapshot'),
  historySetAside: call('historySetAside'),
  historyCopy: call('historyCopy'),
  saveDocAs: call('saveDocAs'),
  chooseExportPath: call('chooseExportPath'),
  writeExport: call('writeExport'),
  importDialog: call('importDialog'),
  exists: call('exists'),
  trashDoc: call('trashDoc'),
  showInFolder: call('showInFolder'),
  takePendingOpens: call('takePendingOpens'),
  createProject: call('createProject'),
  readProject: call('readProject'),
  writeProject: call('writeProject'),
  renameProject: call('renameProject'),
  moveDoc: call('moveDoc'),
  dissolveProject: call('dissolveProject'),
  projectHistoryReadIndex: call('projectHistoryReadIndex'),
  projectHistoryWriteIndex: call('projectHistoryWriteIndex'),
  projectHistoryReadCopy: call('projectHistoryReadCopy'),
  projectHistoryWriteCopy: call('projectHistoryWriteCopy'),
  projectHistoryDeleteCopy: call('projectHistoryDeleteCopy'),
  projectHistorySetAside: call('projectHistorySetAside'),
  trashProject: call('trashProject'),
  chooseExportFolder: call('chooseExportFolder'),
  writeExportFolder: call('writeExportFolder'),
  setTheme: call('setTheme'),
  setSpellLanguage: call('setSpellLanguage'),
  saveDataFile: call('saveDataFile'),
  openDataFile: call('openDataFile'),
  readyToClose: call('readyToClose'),
  getUpdateStatus: call('updates:status'),
  checkForUpdates: call('updates:check'),
  installUpdate: call('updates:install'),
  onPrepareClose: listen('prepare-close'),
  onUpdateStatus: listen('updates:status'),
  onMenu: listen('menu'),
  onOpenPath: listen('open-path'),
});
