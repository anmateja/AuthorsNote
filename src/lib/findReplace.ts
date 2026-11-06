import { Extension, type Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { KEEP_CREDIT_META } from './credit';

export interface FindOptions {
  matchCase: boolean;
  wholeWord: boolean;
}

export interface FindMatch {
  from: number;
  to: number;
}

export interface FindState extends FindOptions {
  query: string;
  matches: FindMatch[];
  /** Index into `matches`, or -1 when there are none. */
  current: number;
  decorations: DecorationSet;
}

interface FindUpdate extends Partial<FindOptions> {
  query?: string;
  /** Make the first match at or after this position the current one. */
  anchor?: number;
}

const LETTER = '[\\p{L}\\p{M}\\p{N}_]';

function buildPattern(query: string, { matchCase, wholeWord }: FindOptions): RegExp {
  const body = query
    .replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
    .replace(/['’]/g, "['’]"); // imported documents often have curly apostrophes
  const whole = wholeWord ? `(?<!${LETTER})${body}(?!${LETTER})` : body;
  return new RegExp(whole, matchCase ? 'gu' : 'giu');
}

/**
 * Every match in the document, in order. A match can cross bold or italic text
 * but stays inside one paragraph, heading, list item or table cell.
 */
export function findMatches(doc: PMNode, query: string, options: FindOptions): FindMatch[] {
  if (!query) return [];
  const pattern = buildPattern(query, options);
  const matches: FindMatch[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // Each character and each line break fills one position, so the text lines up with the document.
    const text = node.textBetween(0, node.content.size, undefined, '￼');
    for (const m of text.matchAll(pattern)) {
      matches.push({ from: pos + 1 + m.index, to: pos + 1 + m.index + m[0].length });
    }
    return false;
  });
  return matches;
}

const findKey = new PluginKey<FindState>('findReplace');

const CLOSED: FindState = {
  query: '', matchCase: false, wholeWord: true, matches: [], current: -1, decorations: DecorationSet.empty,
};

function paint(doc: PMNode, matches: FindMatch[], current: number) {
  return DecorationSet.create(doc, matches.map((m, i) => (
    Decoration.inline(m.from, m.to, { class: i === current ? 'find-match find-current' : 'find-match' })
  )));
}

/** Highlights matches and keeps them up to date as the document changes. */
export const FindReplace = Extension.create({
  name: 'findReplace',

  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: () => CLOSED,
          apply(tr, prev) {
            const update = tr.getMeta(findKey) as FindUpdate | undefined;
            if (!update && !tr.docChanged) return prev;
            const { anchor: asked, ...changes } = update ?? {};
            const next = { ...prev, ...changes };
            if (!next.query) return { ...CLOSED, matchCase: next.matchCase, wholeWord: next.wholeWord };
            const matches = findMatches(tr.doc, next.query, next);
            const was = prev.matches[prev.current];
            const anchor = asked ?? (was ? tr.mapping.map(was.from) : tr.selection.from);
            const after = matches.findIndex((m) => m.from >= anchor);
            const current = matches.length ? Math.max(after, 0) : -1; // past the last match, wrap to the first
            return { ...next, matches, current, decorations: paint(tr.doc, matches, current) };
          },
        },
        props: { decorations: (state) => findKey.getState(state)?.decorations },
      }),
    ];
  },
});

export const getFind = (state: EditorState): FindState => findKey.getState(state) ?? CLOSED;

/** Changes what's being searched for, and how. */
export function setFind(editor: Editor, update: FindUpdate) {
  editor.view.dispatch(editor.state.tr.setMeta(findKey, update));
}

/** Moves to the next (1) or previous (-1) match, wrapping round at either end. */
export function stepFind(editor: Editor, direction: 1 | -1) {
  const { matches, current } = getFind(editor.state);
  if (!matches.length) return;
  setFind(editor, { anchor: matches[(current + direction + matches.length) % matches.length].from });
}

/** Keeps the formatting of the text it replaces, links included. */
function writeMatch(tr: Transaction, { from, to }: FindMatch, text: string) {
  if (!text) return tr.delete(from, to);
  return tr.replaceWith(from, to, tr.doc.type.schema.text(text, tr.doc.nodeAt(from)?.marks));
}

/**
 * Applies a replacement as its own undo step. It's marked to keep credit
 * because renaming a character isn't writing: swapping "Maya" for "Mary Jane"
 * shouldn't add to today's count, and shorter names shouldn't take away from it.
 */
function commit(editor: Editor, tr: Transaction) {
  editor.view.dispatch(closeHistory(tr).setMeta(KEEP_CREDIT_META, true));
  editor.view.dispatch(closeHistory(editor.state.tr));
}

/** Replaces the current match and moves on to the one after it. */
export function replaceCurrent(editor: Editor, text: string): boolean {
  const { matches, current } = getFind(editor.state);
  const match = matches[current];
  if (!match) return false;
  commit(editor, writeMatch(editor.state.tr, match, text).setMeta(findKey, { anchor: match.from + text.length }));
  return true;
}

/** Replaces every match as one undo step, and returns how many there were. */
export function replaceAll(editor: Editor, text: string): number {
  const { matches } = getFind(editor.state);
  if (!matches.length) return 0;
  const tr = editor.state.tr;
  // Backwards, so earlier positions stay valid.
  for (const match of [...matches].reverse()) writeMatch(tr, match, text);
  commit(editor, tr);
  return matches.length;
}

/** Stops searching and leaves the cursor on the match the writer was looking at. */
export function closeFind(editor: Editor) {
  const { matches, current } = getFind(editor.state);
  const tr = editor.state.tr.setMeta(findKey, { query: '' });
  const match = matches[current];
  if (match) tr.setSelection(TextSelection.create(tr.doc, match.from, match.to));
  editor.view.dispatch(tr);
  editor.view.focus();
}

/** What Replace all did, for the notice under the toolbar. */
export function describeReplaceAll(count: number): string {
  return `Replaced ${count.toLocaleString()} ${count === 1 ? 'match' : 'matches'}. `
    + "Today's word count doesn't change. Use Undo to reverse this.";
}
