import type { JSONContent } from '@tiptap/core';
import type { Editor } from '@tiptap/react';
import { restoreContent } from '../../lib/credit';

/**
 * Replaces everything in the editor in one undoable step that earns no word credit, as
 * restoring a version and applying a composition both do.
 *
 * Typing is paused throughout, so nothing written during the wait can fall between the
 * version kept first and the replacement. In order, it:
 * 1. saves what's waiting to be saved (`saveNow`)
 * 2. reads the new text (`read`) and checks it fits the editor, so a bad one is found
 *    before anything is kept
 * 3. keeps what's there now (`keepFirst`)
 * 4. replaces the text, and forgets the changes waiting for a recovery point, as what's
 *    there now is already in the history (`forgetChanges`)
 * 5. runs `after`, still with typing paused
 *
 * Any failure is thrown for the caller to report. If it happens before step 4, the
 * document is unchanged. Gives false if the editor closed while waiting.
 */
export async function replaceDocument(editor: Editor, steps: {
  saveNow: () => void;
  read: () => Promise<JSONContent>;
  keepFirst: () => Promise<unknown>;
  forgetChanges: () => void;
  after?: () => unknown;
}): Promise<boolean> {
  editor.setEditable(false, false);
  try {
    steps.saveNow();
    const content = await steps.read();
    // Checked again by restoreContent, but this way a bad one is found before anything is kept.
    editor.schema.nodeFromJSON(content).check();
    await steps.keepFirst();
    if (editor.isDestroyed) return false;
    restoreContent(editor, content);
    steps.forgetChanges();
    await steps.after?.();
    return true;
  } finally {
    if (!editor.isDestroyed) {
      editor.setEditable(true, false);
      editor.commands.focus();
    }
  }
}
