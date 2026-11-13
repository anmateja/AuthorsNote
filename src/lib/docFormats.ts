import type { Editor, JSONContent } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';

/**
 * Document formats. Each one tidies the paragraphs (fake indents, blank lines)
 * and is saved on the document, so the editor and the exports lay it out the
 * same way. Only top-level paragraphs change: headings, lists, quotes, tables
 * and code blocks keep their own layout. Words are never touched, so word
 * counts don't change.
 */
export type DocFormat = 'fanfic' | 'manuscript' | 'book';

/** How a format lays out its paragraphs. Fanfic uses the editor's normal layout. */
export interface Layout {
  /** First-line indent, in inches. */
  indentIn: number;
  /** 1 is single spacing, 2 is double. */
  lineSpacing: number;
  /** Book style: no indent on the first paragraph, or after a heading or scene break. */
  flushAfterBreaks: boolean;
}

interface FormatInfo {
  label: string;
  /** One line for the menu. */
  summary: string;
  /** Blank lines kept between paragraphs. */
  blankLines: 0 | 1;
  layout: Layout | null;
}

export const DOC_FORMATS: Record<DocFormat, FormatInfo> = {
  fanfic: {
    label: 'Fanfic format',
    summary: 'No indents, one blank line between paragraphs',
    blankLines: 1,
    layout: null,
  },
  manuscript: {
    label: 'Manuscript format',
    summary: 'Standard for submissions: half-inch indents, double-spaced',
    blankLines: 0,
    layout: { indentIn: 0.5, lineSpacing: 2, flushAfterBreaks: false },
  },
  book: {
    label: 'Book format',
    summary: 'Like a printed novel: small indents, no indent after a heading or break',
    blankLines: 0,
    layout: { indentIn: 0.25, lineSpacing: 1.5, flushAfterBreaks: true },
  },
};

export const FORMAT_IDS = Object.keys(DOC_FORMATS) as DocFormat[];

const isFormat = (value: unknown): value is DocFormat => typeof value === 'string' && value in DOC_FORMATS;

/** The format saved on a document, from its JSON or the editor's document. */
export function getDocFormat(doc: JSONContent | PMNode | undefined): DocFormat | null {
  const format = doc?.attrs?.format;
  return isFormat(format) ? format : null;
}

/**
 * How to lay out one top-level paragraph, given the block before it, or null to
 * leave it as it is. Centred and right-aligned paragraphs, like scene break
 * markers, are never indented. The exporters use this; styles.css does the same
 * for the editor.
 */
export function paragraphLayout(format: DocFormat | null, paragraph: JSONContent, previous?: JSONContent):
  { indentIn: number; lineSpacing: number } | null {
  const layout = format ? DOC_FORMATS[format].layout : null;
  if (!layout || paragraph.type !== 'paragraph') return null;
  const align = paragraph.attrs?.textAlign;
  const flush = align === 'center' || align === 'right' || (layout.flushAfterBreaks && isBreak(previous));
  return { indentIn: flush ? 0 : layout.indentIn, lineSpacing: layout.lineSpacing };
}

/** The start of the document, a heading, or a scene break: a divider or a centred line like "#". */
const isBreak = (block?: JSONContent) => !block || block.type === 'heading' || block.type === 'horizontalRule'
  || (block.type === 'paragraph' && block.attrs?.textAlign === 'center');

// ---------- tidying the paragraphs ----------

export interface FormatResult {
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

/**
 * Removes typed indents, and leaves `blankLines` blank lines (0 or 1) between
 * paragraphs. Adds the changes to `tr`, working backwards so earlier positions stay valid.
 */
export function tidyParagraphs(tr: Transaction, blankLines: 0 | 1): FormatResult {
  const result: FormatResult = { indentsRemoved: 0, blankLinesAdded: 0, blankLinesRemoved: 0 };
  const blocks: { node: PMNode; pos: number }[] = [];
  tr.doc.forEach((node, pos) => blocks.push({ node, pos }));

  let next: number | null = null; // the nearest block below this one that isn't blank
  for (let i = blocks.length - 1; i >= 0; i--) {
    const { node, pos } = blocks[i];
    if (isBlank(node)) continue;

    if (next !== null && isParagraph(node) && isParagraph(blocks[next].node)) {
      const gap = blocks.slice(i + 1, next);
      if (gap.length < blankLines) {
        tr.insert(blocks[next].pos, node.type.schema.nodes.paragraph.create());
        result.blankLinesAdded++;
      } else {
        for (const extra of gap.slice(blankLines).reverse()) {
          tr.delete(extra.pos, extra.pos + extra.node.nodeSize);
          result.blankLinesRemoved++;
        }
        // A kept blank line that holds only spaces is emptied.
        if (blankLines && gap[0].node.content.size) tr.delete(gap[0].pos + 1, gap[0].pos + 1 + gap[0].node.content.size);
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

export interface ApplyResult extends FormatResult {
  format: DocFormat;
  /** The document had a different format before. */
  switched: boolean;
}

/** Tidies the document into `format` and saves the format on it, as one undo step. */
export function applyDocFormat(editor: Editor, format: DocFormat): ApplyResult {
  const switched = getDocFormat(editor.state.doc) !== format;
  const tr = editor.state.tr;
  const result = tidyParagraphs(tr, DOC_FORMATS[format].blankLines);
  if (switched) tr.setDocAttribute('format', format);
  if (tr.docChanged) {
    editor.view.dispatch(closeHistory(tr));
    editor.view.dispatch(closeHistory(editor.state.tr));
  }
  return { ...result, format, switched };
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** What changed, for the notice under the toolbar. */
export function describeFormat({ format, switched, indentsRemoved, blankLinesAdded, blankLinesRemoved }: ApplyResult): string {
  const name = DOC_FORMATS[format].label;
  const tidied = [
    indentsRemoved && `removed ${count(indentsRemoved, 'typed indent', 'typed indents')}`,
    blankLinesAdded && `added ${count(blankLinesAdded, 'blank line', 'blank lines')}`,
    blankLinesRemoved && `removed ${count(blankLinesRemoved, format === 'fanfic' ? 'extra blank line' : 'blank line', format === 'fanfic' ? 'extra blank lines' : 'blank lines')}`,
  ].filter(Boolean);
  if (!switched && !tidied.length) return `This document is already in ${name.toLowerCase()}.`;
  const lead = switched ? `Changed to ${name.toLowerCase()}` : name;
  return `${lead}${tidied.length ? `: ${tidied.join(', ')}` : ''}. Press Ctrl+Z to undo.`;
}
