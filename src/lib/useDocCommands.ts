import { useNavigate } from 'react-router-dom';
import { actions, getState } from './store';
import { desktop, dirName } from './desktop';
import { IMPORT_ACCEPT } from './exportFormats';
import { fmtNum } from './dates';

const fail = (what: string) => (e: unknown) => alert(`${what}: ${e instanceof Error ? e.message : e}`);

/** Document commands shared by buttons, the desktop menu bar and "Open with". */
export function useDocCommands() {
  const navigate = useNavigate();

  const newDoc = () => newDocIn(null);

  /** Creates a document, in a project if one is given, and opens it. */
  const newDocIn = (projectId: string | null) =>
    actions.createDoc(undefined, undefined, undefined, projectId)
      .then((id) => navigate(`/write/${id}`), fail("Couldn't create the document"));

  /** Desktop: pick document files with the Windows Open dialog. */
  const openDocs = async () => {
    try {
      const paths = await desktop!.openDocDialog(getState().settings.lastDir);
      await openPaths(paths);
    } catch (e) {
      fail("Couldn't open the document")(e);
    }
  };

  const openPaths = async (paths: string[]) => {
    const ids = await actions.openPaths(paths);
    if (ids.length) navigate(`/write/${ids[ids.length - 1]}`);
  };

  /** Imports a file as a new document and credits its words to today. */
  const importFromFile = async (file: File, projectId: string | null = null) => {
    const { importFile } = await import('./importers');
    const { title, content, wordCount } = await importFile(file);
    const id = await actions.importDoc(title, content, wordCount, projectId);
    navigate(`/write/${id}`, { state: { notice: `Imported "${file.name}": ${fmtNum(wordCount)} words added to today.` } });
  };

  /** Desktop: pick a file to import with the Windows Open dialog. Returns false if cancelled. */
  const importViaDialog = async (projectId: string | null = null) => {
    const extensions = IMPORT_ACCEPT.split(',').map((e) => e.replace('.', ''));
    const picked = await desktop!.importDialog(getState().settings.lastDir, extensions);
    if (!picked) return false;
    actions.setLastDir(dirName(picked.path));
    await importFromFile(new File([picked.bytes as BlobPart], picked.name), projectId);
    return true;
  };

  return { newDoc, newDocIn, openDocs, openPaths, importFromFile, importViaDialog };
}
