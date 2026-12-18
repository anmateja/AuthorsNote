import type { JSONContent } from '@tiptap/core';

/** The dictionaries that ship with the desktop app. See electron/spelling.mjs. */
export const SPELL_LANGUAGE_NAMES = {
  'en-US': 'English (American)',
  'en-GB': 'English (British)',
  'en-CA': 'English (Canadian)',
  'en-AU': 'English (Australian)',
};
export type SpellLanguage = keyof typeof SPELL_LANGUAGE_NAMES;

/** API exposed by electron/preload.cjs. Undefined when running in a normal browser. */
export interface DesktopApi {
  platform: string;
  defaultDocsDir(): Promise<string>;
  pickFolder(startDir?: string | null): Promise<string | null>;
  openDocDialog(startDir?: string | null): Promise<string[]>;
  /** The file's text, and its revision, which a later save gives back to show what it was based on. */
  readDoc(path: string): Promise<{ text: string; revision: string }>;
  /**
   * Saves a document. If the file has changed since `expectedRevision` (something else wrote to it),
   * what was there is kept in `keptCopy`, beside it, before the text replaces it.
   */
  writeDoc(path: string, data: string, expectedRevision?: string | null): Promise<{ revision: string; keptCopy?: string }>;
  createDoc(dir: string, title: string, data: string): Promise<string>;
  renameDoc(path: string, title: string): Promise<string>;
  /** Version history, kept in a folder beside the document. Null if it has none. */
  historyReadIndex(path: string): Promise<string | null>;
  historyWriteIndex(path: string, data: string): Promise<void>;
  historyReadSnapshot(path: string, id: string): Promise<Uint8Array>;
  historyWriteSnapshot(path: string, id: string, bytes: Uint8Array): Promise<void>;
  historyDeleteSnapshot(path: string, id: string): Promise<void>;
  /** Renames the document's history folder out of the way, without deleting anything. */
  historySetAside(path: string): Promise<void>;
  /** Copies the history folder of `from` to sit beside `to`. */
  historyCopy(from: string, to: string): Promise<void>;
  saveDocAs(startDir: string | null, title: string, data: string): Promise<string | null>;
  /** Shows the export dialog; the chosen file's extension picks the format. */
  chooseExportPath(startDir: string | null, title: string, formats: { ext: string; label: string }[]): Promise<string | null>;
  writeExport(path: string, bytes: Uint8Array): Promise<void>;
  importDialog(startDir: string | null, extensions: string[]): Promise<{ path: string; name: string; bytes: Uint8Array } | null>;
  exists(path: string): Promise<boolean>;
  trashDoc(path: string): Promise<void>;
  showInFolder(path: string): Promise<void>;
  takePendingOpens(): Promise<string[]>;
  /** Creates a project folder holding project.json; returns its path. */
  createProject(parentDir: string, name: string, data: string): Promise<string>;
  /** Reads a project folder; null if the folder isn't a project (or has gone). */
  readProject(dir: string): Promise<{ data: string; docs: string[] } | null>;
  writeProject(dir: string, data: string): Promise<void>;
  renameProject(dir: string, name: string): Promise<string>;
  /** Moves a document's file into a folder; returns its new path. */
  moveDoc(path: string, destDir: string): Promise<string>;
  dissolveProject(dir: string): Promise<void>;
  /** Project versions, kept in a folder inside the project. Null if it has none. */
  projectHistoryReadIndex(dir: string): Promise<string | null>;
  projectHistoryWriteIndex(dir: string, data: string): Promise<void>;
  /** A deleted document's version, kept for the project versions that use it. Null if there's no copy. */
  projectHistoryReadCopy(dir: string, id: string): Promise<Uint8Array | null>;
  projectHistoryWriteCopy(dir: string, id: string, bytes: Uint8Array): Promise<void>;
  projectHistoryDeleteCopy(dir: string, id: string): Promise<void>;
  /** Renames the project versions folder out of the way, without deleting anything. */
  projectHistorySetAside(dir: string): Promise<void>;
  trashProject(dir: string): Promise<void>;
  chooseExportFolder(startDir: string | null): Promise<string | null>;
  writeExportFolder(parentDir: string, name: string, files: { name: string; bytes: Uint8Array }[]): Promise<string>;
  /** Makes the window frame, menus and dialogs light or dark to match the app. */
  setTheme(theme: 'light' | 'dark' | 'system'): Promise<void>;
  /** Null follows the computer's language. */
  setSpellLanguage(language: SpellLanguage | null): Promise<void>;
  /** Shows a Save dialog for a metrics backup and writes it. Returns the path, or null if cancelled. */
  saveDataFile(startDir: string | null, defaultName: string, text: string): Promise<string | null>;
  /** Shows an Open dialog for a metrics backup. Returns its path and text, or null if cancelled. */
  openDataFile(startDir: string | null): Promise<{ path: string; text: string } | null>;
  /** Tells the main process everything is saved and the window can close. */
  /** Everything's been saved, apart from any documents named, which the writer is then asked about. */
  readyToClose(unsaved?: string[]): Promise<void>;
  getUpdateStatus(): Promise<UpdateStatus>;
  checkForUpdates(): Promise<UpdateStatus>;
  /** Quits and runs the downloaded installer (only when status is 'ready'). */
  installUpdate(): Promise<void>;
  /** The window is about to close: save everything, then call readyToClose(). */
  onPrepareClose(callback: () => void): () => void;
  onUpdateStatus(callback: (status: UpdateStatus) => void): () => void;
  onMenu(callback: (command: MenuCommand) => void): () => void;
  onOpenPath(callback: (path: string) => void): () => void;
}

/** Mirrors `status` in electron/updates.mjs. */
export type UpdateStatus = { currentVersion: string } & (
  | { state: 'unsupported' | 'idle' | 'checking' }
  | { state: 'up-to-date'; checkedAt: number }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }
);

export type MenuCommand =
  | 'new' | 'open' | 'import' | 'save' | 'saveAs' | 'saveVersion' | 'versions' | 'export' | 'settings' | 'home' | 'metrics' | 'focus'
  | 'deleteSelection' | 'deleteSelectionKeepCredit';

declare global {
  interface Window {
    desktop?: DesktopApi;
  }
}

export const desktop: DesktopApi | undefined = typeof window !== 'undefined' ? window.desktop : undefined;
export const isDesktop = !!desktop;

// ---------- .an document files ----------

/** The newest formats this copy of the app understands. It won't open, or write over, anything newer. */
const DOC_VERSION = 1;
const PROJECT_VERSION = 1;
const isNewer = (version: unknown, supported: number) => typeof version === 'number' && version > supported;

/** The `format` of a document file, and of project and data files. The names these had before the rename are still read. */
const DOC_FORMAT = 'authorsnote';
const LEGACY_DOC_FORMAT = 'nanowriter';

/** What's stored in a document file (.an, or .nwd from before the rename): plain JSON, so it's easy to inspect or back up. */
interface DocFile {
  format: typeof DOC_FORMAT;
  version: typeof DOC_VERSION;
  title: string;
  content: JSONContent;
  wordCount: number;
  createdAt: number;
  updatedAt: number;
  /** Ties the file to its history folder. Added when its first version is saved. */
  historyId?: string;
  /** The line that marks a scene break in this document, for composing. */
  sceneMarker?: string;
}

export function serializeDoc(doc: {
  title: string; content: JSONContent; wordCount: number; createdAt: number; updatedAt: number; historyId?: string; sceneMarker?: string;
}): string {
  const file: DocFile = {
    format: DOC_FORMAT,
    version: DOC_VERSION,
    title: doc.title,
    content: doc.content,
    wordCount: doc.wordCount,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    historyId: doc.historyId,
    sceneMarker: doc.sceneMarker,
  };
  return JSON.stringify(file);
}

export function parseDoc(text: string): Omit<DocFile, 'format' | 'version'> {
  const data = JSON.parse(text) as Partial<Omit<DocFile, 'format'>> & { format?: string };
  if ((data.format !== DOC_FORMAT && data.format !== LEGACY_DOC_FORMAT) || !data.content || data.content.type !== 'doc') {
    throw new Error("This isn't an AuthorsNote document.");
  }
  if (isNewer(data.version, DOC_VERSION)) {
    throw new Error('This document was saved by a newer copy of AuthorsNote. Update the app to open it.');
  }
  return {
    title: data.title ?? 'Untitled document',
    content: data.content,
    wordCount: data.wordCount ?? 0,
    createdAt: data.createdAt ?? Date.now(),
    updatedAt: data.updatedAt ?? Date.now(),
    historyId: typeof data.historyId === 'string' ? data.historyId : undefined,
    sceneMarker: typeof data.sceneMarker === 'string' ? data.sceneMarker : undefined,
  };
}

/** "C:\Users\me\Documents\AuthorsNote\Chapter 1.an" → "Chapter 1.an" */
export const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
/** "C:\Users\me\Documents\AuthorsNote\Chapter 1.an" → "C:\Users\me\Documents\AuthorsNote" */
export const dirName = (p: string) => p.replace(/[\\/][^\\/]*$/, '');

// ---------- project.json ----------

/** What's stored in a project folder's project.json. */
export interface ProjectFile {
  id: string;
  name: string;
  description: string;
  goals: Record<string, number>;
  createdAt: number;
}

export function serializeProject(p: ProjectFile): string {
  const { id, name, description, goals, createdAt } = p;
  return JSON.stringify({ format: 'authorsnote-project', version: PROJECT_VERSION, id, name, description, goals, createdAt }, null, 2);
}

export function parseProject(text: string): ProjectFile {
  const data = JSON.parse(text) as Partial<ProjectFile> & { format?: string; version?: unknown };
  if ((data.format !== 'authorsnote-project' && data.format !== 'nanowriter-project') || !data.id) throw new Error("This isn't an AuthorsNote project.");
  if (isNewer(data.version, PROJECT_VERSION)) {
    throw new Error('This project was saved by a newer copy of AuthorsNote. Update the app to open it.');
  }
  return {
    id: data.id,
    name: data.name ?? 'Untitled project',
    description: data.description ?? '',
    goals: data.goals ?? {},
    createdAt: data.createdAt ?? Date.now(),
  };
}
