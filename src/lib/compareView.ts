import { Extension, getSchema, Mark, mergeAttributes, type JSONContent } from '@tiptap/core';
import { DOMSerializer, type Node as PMNode } from '@tiptap/pm/model';
import type { ChangeKind, Comparison } from './compare';
import { formatAttributes } from './docFormats';
import { baseExtensions } from './extensions';

/**
 * Runs a comparison and draws its result. compare.ts marks up a document with
 * what differs, and this gives those marks their HTML. Only comparisons use them,
 * so they never reach the writing editor or a saved document.
 */

const changeAttribute = {
  change: {
    default: null,
    renderHTML: (attrs: Record<string, unknown>) => ({ 'data-change': attrs.change }),
  },
};

const diffMark = (name: string, kind: ChangeKind, title: string) => Mark.create({
  name,
  // Ahead of bold and the rest, so a change that crosses formatting is one element with one label.
  priority: 1000,
  addAttributes: () => changeAttribute,
  renderHTML: ({ HTMLAttributes }) => ['span', mergeAttributes({ class: `diff-${kind}`, title }, HTMLAttributes), 0],
});

const diffBlock = Extension.create({
  name: 'diffBlock',
  addGlobalAttributes: () => [{
    types: ['paragraph', 'heading', 'codeBlock', 'horizontalRule'],
    attributes: {
      diffBlock: { default: null, renderHTML: (attrs) => (attrs.diffBlock ? { 'data-diff-block': attrs.diffBlock } : {}) },
      diffChange: { default: null, renderHTML: (attrs) => (attrs.diffChange ? { 'data-change': attrs.diffChange } : {}) },
    },
  }],
});

const schema = getSchema([
  ...baseExtensions,
  diffMark('diffAdded', 'added', 'Added'),
  diffMark('diffRemoved', 'removed', 'Removed'),
  diffBlock,
]);

/** How long to draw for before giving the interface a turn, in milliseconds. */
const DRAW_SLICE_MS = 12;

/**
 * Draws the merged document into an element, and returns the elements of each
 * change, in order. It's plain HTML and not an editor, since nothing here can be
 * edited and a long document draws much faster this way. It's built out of sight,
 * a slice at a time so the interface stays free, then swapped in all at once. If
 * it's no longer wanted by then, it returns null and the element hasn't changed.
 */
export async function renderComparison(doc: JSONContent, target: HTMLElement, isStale = () => false): Promise<HTMLElement[][] | null> {
  const serializer = DOMSerializer.fromSchema(schema);
  const fragment = document.createDocumentFragment();
  let sliceStart = performance.now();
  for (const block of doc.content ?? []) {
    fragment.append(serializer.serializeNode(schema.nodeFromJSON(block), { document }));
    if (performance.now() - sliceStart > DRAW_SLICE_MS) {
      await new Promise((resolve) => { setTimeout(resolve); });
      if (isStale()) return null;
      sliceStart = performance.now();
    }
  }

  const stops: HTMLElement[][] = [];
  for (const el of fragment.querySelectorAll<HTMLElement>('[data-change]')) {
    (stops[Number(el.dataset.change) - 1] ??= []).push(el);
  }
  target.replaceChildren(fragment);
  target.removeAttribute('data-format');
  target.removeAttribute('data-flush');
  target.removeAttribute('style');
  const page: PMNode = schema.nodeFromJSON({ ...doc, content: [] });
  for (const [name, value] of Object.entries(formatAttributes(page))) target.setAttribute(name, value);
  return stops;
}

export interface RunningComparison {
  result: Promise<Comparison>;
  /** Stops work on a comparison that's no longer wanted. Its result then never arrives. */
  cancel: () => void;
}

const onThisThread = (older: JSONContent, newer: JSONContent) =>
  import('./compare').then(({ compareDocs }) => compareDocs(older, newer));

/** Compares in a Web Worker. Where one can't start, it's done here instead: slower to respond, but it still works. */
export function runComparison(older: JSONContent, newer: JSONContent): RunningComparison {
  let worker: Worker;
  try {
    worker = new Worker(new URL('./compare.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return { result: onThisThread(older, newer), cancel: () => {} };
  }
  const result = new Promise<Comparison>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Comparison>) => {
      worker.terminate();
      resolve(data);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      worker.terminate();
      onThisThread(older, newer).then(resolve, reject);
    };
  });
  worker.postMessage({ older, newer });
  return { result, cancel: () => worker.terminate() };
}
