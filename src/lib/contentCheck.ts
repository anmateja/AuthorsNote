import type { JSONContent } from '@tiptap/core';
import { getSchema } from '@tiptap/core';
import { baseExtensions } from './extensions';

/**
 * Checks against what the editor can show. Apart from the store, so that the editor's
 * code doesn't have to load with the app, just to start up.
 */
let schema: ReturnType<typeof getSchema> | undefined;
const editorSchema = () => (schema ??= getSchema(baseExtensions));

/** Checks text against what the editor can show, before it's put in a document that isn't open. */
export function checkFitsEditor(content: JSONContent) {
  editorSchema().nodeFromJSON(content).check();
}

/**
 * Why the editor can't show this text, or null if it can. Given something it can't turn
 * into a document, such as a kind of block from a newer copy of the app, the editor opens
 * empty, and the next keystroke would save that over the real text. This only asks what
 * makes it do that: text it can turn into a document but that's slightly out of order
 * opens as it is, and refusing that would shut the writer out of their work for nothing.
 */
export function contentProblem(content: JSONContent): string | null {
  try {
    editorSchema().nodeFromJSON(content);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
