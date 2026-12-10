import { useCallback, useEffect, useState, type RefObject } from 'react';
import type { JSONContent } from '@tiptap/core';
import type { Editor } from '@tiptap/react';
import { actions } from '../../lib/store';
import { takeFromCompose } from '../../lib/compose';
import { versionLabel, type Snapshot, type VersionMeta } from '../../lib/versions';
import { replaceDocument } from './replaceDocument';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A document's version history on the Write page: the list, the preview, the save
 * dialog, and saving, previewing and restoring versions. A finished composition is
 * applied here too, as it's put in place the way a version is restored.
 */
export function useVersionActions({ docId, editor, editorRef, saveNow, forgetChanges, versionsSaved, setNotice }: {
  docId: string;
  editor: Editor | null;
  /** The editor as last seen by autosave, which is what a restore replaces. */
  editorRef: RefObject<Editor | null>;
  saveNow: () => void;
  forgetChanges: () => void;
  versionsSaved: () => void;
  setNotice: (notice: string) => void;
}) {
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [preview, setPreview] = useState<{ version: VersionMeta; snapshot: Snapshot; comparing: boolean } | null>(null);
  // The save dialog, when it's open, with the versions to check its name against.
  const [namingVersion, setNamingVersion] = useState<VersionMeta[] | null>(null);

  const openSaveVersion = async () => {
    // The name check is only a courtesy, so failing to list versions doesn't stop the dialog.
    setNamingVersion(await actions.listVersions(docId).catch(() => []));
  };

  const closeSaveVersion = useCallback(() => {
    setNamingVersion(null);
    editor?.commands.focus();
  }, [editor]);

  const saveVersion = async (details: { name: string; note: string }) => {
    closeSaveVersion();
    saveNow();
    try {
      await actions.saveVersion(docId, details);
      versionsSaved();
      setNotice(details.name ? `Saved the version "${details.name}".` : 'Saved a version.');
    } catch (e) {
      setNotice(`Couldn't save the version, but your document is still being saved as normal. ${message(e)}`);
    }
  };

  const previewVersion = async (version: VersionMeta, comparing = false) => {
    try {
      const snapshot = await actions.readVersion(docId, version.id);
      if (editor) editor.schema.nodeFromJSON(snapshot.content).check();
      setPreview({ version, snapshot, comparing });
    } catch (e) {
      setNotice(`Couldn't open that version: ${message(e)}`);
    }
  };

  /** Keeps the current text as a recovery point, then puts the version in its place. */
  const restoreVersion = async (version: VersionMeta) => {
    const e = editorRef.current;
    if (!e) return;
    const label = versionLabel(version);
    try {
      await replaceDocument(e, {
        saveNow,
        forgetChanges,
        read: async () => (await actions.readVersion(docId, version.id)).content,
        keepFirst: () => actions.saveVersion(docId, { kind: 'recovery', name: `Before restoring "${label}"` }),
        after: () => {
          setPreview(null);
          versionsSaved();
          setNotice(`Restored "${label}". Press Ctrl+Z to undo. Today's word count hasn't changed.`);
        },
      });
    } catch (err) {
      setNotice(`Couldn't restore that version, so your document hasn't changed. ${message(err)}`);
    }
  };

  /**
   * Applies a finished composition the way a restore is applied. A saved version on each side
   * of it means the writer can always find both. If it fails before the text is replaced, the
   * document is unchanged and the composition stays.
   */
  const applyComposed = async (e: Editor, content: JSONContent) => {
    try {
      await replaceDocument(e, {
        saveNow,
        forgetChanges,
        read: async () => content,
        keepFirst: () => actions.saveVersion(docId, { name: 'Before composing' }),
        after: async () => {
          saveNow();
          versionsSaved();
          await actions.endCompose(docId).catch(() => {});
          try {
            await actions.saveVersion(docId, { name: 'After composing' });
            versionsSaved();
            setNotice("Your new draft is ready. Press Ctrl+Z to undo. Today's word count hasn't changed. Read it through, and use Find and replace for any names that changed.");
          } catch (err) {
            setNotice(`Your new draft is ready, but the version "After composing" couldn't be saved. ${message(err)}`);
          }
        },
      });
    } catch (err) {
      setNotice(`Couldn't apply your new draft, so your document hasn't changed. Your choices are still saved. ${message(err)}`);
    }
  };

  useEffect(() => {
    if (!editor) return;
    const composed = takeFromCompose(docId);
    if (composed) void applyComposed(editor, composed);
    // Once, when the editor is ready: this takes the draft, so there's nothing to do on later renders.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  return {
    versionsOpen, setVersionsOpen, preview, setPreview, namingVersion,
    openSaveVersion, closeSaveVersion, saveVersion, previewVersion, restoreVersion,
  };
}
