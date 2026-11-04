import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';

/**
 * Fanfiction style: paragraphs have no indent, and one blank line between them.
 * Only top-level paragraphs change, so headings, lists, quotes, tables and code
 * blocks keep their own layout. Words are never touched, so word counts don't change.
 */
export interface FanficResult {
  indentsRemoved: number;
  blankLinesAdded: number;
  blankLinesRemoved: number;
}

// Fake indents are often non-breaking or wide spaces, which \s covers. U+200B isn't in \s.
const SPACE = /[\s​]/;

/** How many characters of white space a paragraph starts with. */
function indentLength(paragraph: PMNode): number {
  let length = 0;
  for (let i = 0; i < paragraph.childCount; i++) {
    const child = paragraph.child(i);
    if (!child.isText) break;
    for (const ch of child.text!) {
      if (!SPACE.test(ch)) return length;
      length += ch.length;
    }
  }
  return length;
}

const isParagraph = (node: PMNode) => node.type.name === 'paragraph';

/** A paragraph with nothing in it but white space, which looks like a blank line. */
const isBlank = (node: PMNode) => isParagraph(node) && indentLength(node) === node.content.size;

/** Adds the changes to `tr`, working backwards so earlier positions stay valid. */
export function formatFanfic(tr: Transaction): FanficResult {
  const result: FanficResult = { indentsRemoved: 0, blankLinesAdded: 0, blankLinesRemoved: 0 };
  const blocks: { node: PMNode; pos: number }[] = [];
  tr.doc.forEach((node, pos) => blocks.push({ node, pos }));

  let next: number | null = null; // the nearest block below this one that isn't blank
  for (let i = blocks.length - 1; i >= 0; i--) {
    const { node, pos } = blocks[i];
    if (isBlank(node)) continue;

    if (next !== null && isParagraph(node) && isParagraph(blocks[next].node)) {
      const gap = blocks.slice(i + 1, next);
      if (gap.length === 0) {
        tr.insert(blocks[next].pos, node.type.schema.nodes.paragraph.create());
        result.blankLinesAdded++;
      } else {
        for (const extra of gap.slice(1).reverse()) {
          tr.delete(extra.pos, extra.pos + extra.node.nodeSize);
          result.blankLinesRemoved++;
        }
        if (gap[0].node.content.size) tr.delete(gap[0].pos + 1, gap[0].pos + 1 + gap[0].node.content.size);
      }
    }

    if (isParagraph(node)) {
      const indent = indentLength(node);
      if (indent) {
        tr.delete(pos + 1, pos + 1 + indent);
        result.indentsRemoved++;
      }
    }
    next = i;
  }
  return result;
}

/** Formats the whole document as one undo step. */
export function applyFanficFormat(editor: Editor): FanficResult {
  const tr = editor.state.tr;
  const result = formatFanfic(tr);
  if (tr.docChanged) {
    editor.view.dispatch(closeHistory(tr));
    editor.view.dispatch(closeHistory(editor.state.tr));
  }
  return result;
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** What changed, for the notice under the toolbar. */
export function describeFanfic({ indentsRemoved, blankLinesAdded, blankLinesRemoved }: FanficResult): string {
  const parts = [
    indentsRemoved && `removed ${count(indentsRemoved, 'indent', 'indents')}`,
    blankLinesAdded && `added ${count(blankLinesAdded, 'blank line', 'blank lines')}`,
    blankLinesRemoved && `removed ${count(blankLinesRemoved, 'extra blank line', 'extra blank lines')}`,
  ].filter(Boolean);
  return parts.length
    ? `Fanfiction format: ${parts.join(', ')}. Press Ctrl+Z to undo.`
    : 'This document is already in fanfiction format.';
}
