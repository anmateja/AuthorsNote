import JSZip from 'jszip';
import { desktop, dirName } from './desktop';
import { toBlob } from './exporters';
import type { ExportFormat } from './exportFormats';
import { actions, getState, type Project, type WritingDoc } from './store';

export type ExportContainer = 'folder' | 'zip';

interface ExportFile {
  name: string;
  blob: Blob;
}

/** Writing to a folder from a web page only works in Chromium-based browsers. */
interface DirectoryPickerWindow {
  showDirectoryPicker?: (options?: { mode?: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
}
const directoryPicker = () => (window as unknown as DirectoryPickerWindow).showDirectoryPicker;

const safeName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Untitled';

/** Converts each document to `format`. Two documents with the same title get distinct file names. */
async function buildFiles(docs: WritingDoc[], format: ExportFormat): Promise<ExportFile[]> {
  const used = new Set<string>();
  const files: ExportFile[] = [];
  for (const doc of docs) {
    const base = safeName(doc.title);
    let name = `${base}.${format}`;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} (${i}).${format}`;
    used.add(name.toLowerCase());
    files.push({ name, blob: await toBlob(doc, format) });
  }
  return files;
}

async function toZip(folderName: string, files: ExportFile[]): Promise<Blob> {
  const zip = new JSZip();
  const folder = zip.folder(folderName)!;
  for (const f of files) folder.file(f.name, f.blob);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

function download(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * Exports a project's documents in `format`, as a folder named after the project
 * or a .zip containing that folder. Returns a description of where it went, or
 * null if cancelled. Documents whose file is missing are left out and reported.
 */
export async function exportProject(project: Project, format: ExportFormat, container: ExportContainer): Promise<string | null> {
  const all = Object.values(getState().docs).filter((d) => d.projectId === project.id);
  const docs = all.filter((d) => d.status === 'ready');
  const skipped = all.length - docs.length;
  const start = getState().settings.lastDir ?? project.dirPath ?? null;
  const folderName = safeName(project.name);
  let where: string;

  if (desktop) {
    if (container === 'zip') {
      const path = await desktop.chooseExportPath(start, folderName, [{ ext: 'zip', label: 'Zip archive (.zip)' }]);
      if (!path) return null;
      const zip = await toZip(folderName, await buildFiles(docs, format));
      await desktop.writeExport(path, new Uint8Array(await zip.arrayBuffer()));
      actions.setLastDir(dirName(path));
      where = path;
    } else {
      const parent = await desktop.chooseExportFolder(start);
      if (!parent) return null;
      const files = await buildFiles(docs, format);
      const bytes = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.blob.arrayBuffer()) })));
      where = await desktop.writeExportFolder(parent, folderName, bytes);
      actions.setLastDir(parent);
    }
  } else if (container === 'zip') {
    where = `${folderName}.zip`;
    download(where, await toZip(folderName, await buildFiles(docs, format)));
  } else {
    let parent: FileSystemDirectoryHandle;
    try {
      parent = await directoryPicker()!({ mode: 'readwrite' });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return null; // cancelled
      throw e;
    }
    const dir = await parent.getDirectoryHandle(folderName, { create: true });
    for (const f of await buildFiles(docs, format)) {
      const writable = await (await dir.getFileHandle(f.name, { create: true })).createWritable();
      await writable.write(f.blob);
      await writable.close();
    }
    where = `the folder "${folderName}"`;
  }

  const count = `${docs.length} document${docs.length === 1 ? '' : 's'}`;
  return `Exported ${count} to ${where}.${skipped ? ` ${skipped} couldn't be found and ${skipped === 1 ? 'was' : 'were'} left out.` : ''}`;
}
