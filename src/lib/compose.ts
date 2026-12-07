import type { JSONContent } from '@tiptap/core';
import type { Choices, Correction } from './align';
import { gunzipJSON, gzipJSON, VERSION_SCHEMA } from './versions';

/**
 * An unfinished composition: its two drafts, and what the writer has decided so far.
 *
 * It keeps its own copies of the drafts. So nothing can change under it: not the
 * writer editing the document, not a recovery point being thinned, and not a
 * version or the other document being deleted. It's kept in two parts, so saving
 * a choice only rewrites the small one.
 */
export interface ComposeSource {
  /** How to describe this draft to the writer. */
  label: string;
  content: JSONContent;
}

export interface ComposeSources {
  schemaVersion: number;
  base: ComposeSource;
  other: ComposeSource;
  startedAt: number;
  /** When the document last changed before this started, to tell the writer if it has changed since. */
  docUpdatedAt: number;
}

export type ComposeView = 'passages' | 'scenes';

export interface ComposeWork {
  choices: Choices;
  corrections: Correction[];
  view: ComposeView;
}

export const emptyWork = (): ComposeWork => ({ choices: {}, corrections: [], view: 'passages' });

export interface ComposeSession {
  sources: ComposeSources;
  work: ComposeWork;
}

export const encodeSources = (sources: ComposeSources) => gzipJSON(sources);
export const encodeWork = (work: ComposeWork) => gzipJSON(work);

export async function decodeSources(bytes: Uint8Array): Promise<ComposeSources> {
  const sources = await gunzipJSON(bytes) as Partial<ComposeSources>;
  if (typeof sources.schemaVersion !== 'number' || sources.base?.content?.type !== 'doc' || sources.other?.content?.type !== 'doc') {
    throw new Error("This composition's drafts aren't readable.");
  }
  if (sources.schemaVersion > VERSION_SCHEMA) {
    throw new Error('This composition was started by a newer copy of AuthorsNote. Update the app to continue it.');
  }
  return sources as ComposeSources;
}

export async function decodeWork(bytes: Uint8Array): Promise<ComposeWork> {
  const work = await gunzipJSON(bytes) as Partial<ComposeWork>;
  return {
    choices: work.choices && typeof work.choices === 'object' ? work.choices : {},
    corrections: Array.isArray(work.corrections) ? work.corrections : [],
    view: work.view === 'scenes' ? 'scenes' : 'passages',
  };
}

// ---------- handing the result to the editor ----------

/**
 * The finished draft on its way to the editor, which alone can apply it as an undoable
 * step. It's only held in memory and taken once, so reloading can't apply it a second
 * time. If it never arrives, the composition is still saved and can be finished again.
 */
const onTheirWay = new Map<string, JSONContent>();

export const handToEditor = (docId: string, content: JSONContent) => { onTheirWay.set(docId, content); };

export function takeFromCompose(docId: string): JSONContent | undefined {
  const content = onTheirWay.get(docId);
  onTheirWay.delete(docId);
  return content;
}
