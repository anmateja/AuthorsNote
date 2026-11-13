import type { Editor, JSONContent } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { FONTS } from './fonts';

/**
 * Document formats. Each one tidies the paragraphs (fake indents, blank lines)
 * and is saved on the document, so the editor and the exports lay it out the
 * same way. Only top-level paragraphs change: headings, lists, quotes, tables
 * and code blocks keep their own layout. Words are never touched, so word
 * counts don't change.
 *
 * Besides the built-in formats, writers can save their own (custom formats).
 * A document keeps its own copy of the custom format it was given, so it looks
 * the same on another computer, and after the saved one is changed or deleted.
 */
export type BuiltInFormat = 'fanfic' | 'manuscript' | 'book';
export type DocFormat = BuiltInFormat | 'custom';

/** How a format lays out its paragraphs. Fanfic uses the editor's normal layout. */
export interface Layout {
  /** First-line indent, in inches. */
  indentIn: number;
  /** 1 is single spacing, 2 is double. */
  lineSpacing: number;
  /** Space between one paragraph and the next, in points. */
  spaceBetweenPt: number;
  /** No indent on the first paragraph, or after a heading or scene break, as in printed books. */
  flushAfterBreaks: boolean;
  /** CSS font family for the whole document, from FONTS; null keeps the default. */
  font: string | null;
  /** Font size for the whole document, in points; null keeps the default. */
  fontSizePt: number | null;
}

/** A format a writer made and saved. */
export interface CustomFormat extends Layout {
  id: string;
  name: string;
  /** Keep one blank line between paragraphs, as fanfic format does. */
  blankLine: boolean;
}

/** Everything needed to apply or lay out a format, whichever kind it is. */
export interface FormatSpec {
  format: DocFormat;
  name: string;
  /** Blank lines kept between paragraphs. */
  blankLines: 0 | 1;
  layout: Layout | null;
  /** The saved format's id, for custom formats. */
  customId?: string;
}

const PLAIN = { spaceBetweenPt: 0, font: null, fontSizePt: null };

export const DOC_FORMATS: Record<BuiltInFormat, FormatSpec & { label: string; summary: string }> = {
  fanfic: {
    format: 'fanfic',
    name: 'Fanfic format',
    label: 'Fanfic format',
    summary: 'No indents, one blank line between paragraphs',
    blankLines: 1,
    layout: null,
  },
  manuscript: {
    format: 'manuscript',
    name: 'Manuscript format',
    label: 'Manuscript format',
    summary: 'Standard for submissions: half-inch indents, double-spaced',
    blankLines: 0,
    layout: { ...PLAIN, indentIn: 0.5, lineSpacing: 2, flushAfterBreaks: false },
  },
  book: {
    format: 'book',
    name: 'Book format',
    label: 'Book format',
    summary: 'Like a printed novel: small indents, no indent after a heading or break',
    blankLines: 0,
    layout: { ...PLAIN, indentIn: 0.25, lineSpacing: 1.5, flushAfterBreaks: true },
  },
};

export const FORMAT_IDS = Object.keys(DOC_FORMATS) as BuiltInFormat[];

const isBuiltIn = (value: unknown): value is BuiltInFormat => typeof value === 'string' && value in DOC_FORMATS;

// ---------- custom formats ----------

export const LINE_SPACINGS = [1, 1.15, 1.5, 2, 2.5, 3];
export const LIMITS = {
  indentIn: { min: 0, max: 1.5 },
  spaceBetweenPt: { min: 0, max: 48 },
  fontSizePt: { min: 8, max: 36 },
  name: 60,
};

const clamp = (n: unknown, { min, max }: { min: number; max: number }, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;

/** A new custom format's starting values: Times New Roman 12pt, half-inch indents, single-spaced. */
export const newCustomFormat = (id: string): CustomFormat => ({
  id,
  name: '',
  indentIn: 0.5,
  lineSpacing: 1.15,
  spaceBetweenPt: 0,
  blankLine: false,
  flushAfterBreaks: false,
  font: FONTS[1].value,
  fontSizePt: 12,
});

/**
 * A custom format with every value checked and kept in range, or null if it isn't
 * one. Used on anything read back from storage or a document file.
 */
export function cleanCustomFormat(value: unknown): CustomFormat | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !v.id || typeof v.name !== 'string' || !v.name.trim()) return null;
  return {
    id: v.id,
    name: v.name.trim().slice(0, LIMITS.name),
    indentIn: Math.round(clamp(v.indentIn, LIMITS.indentIn, 0) * 100) / 100,
    lineSpacing: LINE_SPACINGS.includes(v.lineSpacing as number) ? (v.lineSpacing as number) : 1,
    spaceBetweenPt: Math.round(clamp(v.spaceBetweenPt, LIMITS.spaceBetweenPt, 0)),
    blankLine: v.blankLine === true,
    flushAfterBreaks: v.flushAfterBreaks === true,
    font: FONTS.some((f) => f.value && f.value === v.font) ? (v.font as string) : null,
    fontSizePt: v.fontSizePt == null ? null : Math.round(clamp(v.fontSizePt, LIMITS.fontSizePt, 12)),
  };
}

/** A custom format as a FormatSpec. */
export const customSpec = (f: CustomFormat): FormatSpec => ({
  format: 'custom',
  name: f.name,
  blankLines: f.blankLine ? 1 : 0,
  layout: {
    indentIn: f.indentIn, lineSpacing: f.lineSpacing, spaceBetweenPt: f.spaceBetweenPt,
    flushAfterBreaks: f.flushAfterBreaks, font: f.font, fontSizePt: f.fontSizePt,
  },
  customId: f.id,
});

/** The custom format saved on a document, if it has one. */
const docCustomFormat = (doc: JSONContent | PMNode | undefined) => cleanCustomFormat(doc?.attrs?.customFormat);

// ---------- reading a document's format ----------

/** The format saved on a document, from its JSON or the editor's document. */
export function getDocFormat(doc: JSONContent | PMNode | undefined): DocFormat | null {
  const format = doc?.attrs?.format;
  if (format === 'custom') return docCustomFormat(doc) ? 'custom' : null;
  return isBuiltIn(format) ? format : null;
}

/** Everything about a document's format, or null if it has none. */
export function resolveFormat(doc: JSONContent | PMNode | undefined): FormatSpec | null {
  const format = getDocFormat(doc);
  if (format === 'custom') return customSpec(docCustomFormat(doc)!);
  return format ? DOC_FORMATS[format] : null;
}

/** The editor's attributes for a format, which styles.css lays out. */
export function formatAttributes(doc: PMNode): Record<string, string> {
  const spec = resolveFormat(doc);
  if (!spec) return {};
  const attrs: Record<string, string> = { 'data-format': spec.format };
  const layout = spec.layout;
  if (spec.format === 'custom' && layout) {
    if (layout.flushAfterBreaks) attrs['data-flush'] = '';
    attrs.style = [
      `--fmt-indent: ${layout.indentIn}in`,
      `--fmt-line: ${layout.lineSpacing}`,
      `--fmt-gap: ${layout.spaceBetweenPt}pt`,
      layout.font ? `--fmt-font: ${layout.font}` : '',
      layout.fontSizePt ? `--fmt-size: ${layout.fontSizePt}pt` : '',
    ].filter(Boolean).join('; ');
  }
  return attrs;
}

export interface ParagraphLayout {
  indentIn: number;
  lineSpacing: number;
  /** Space above this paragraph, when the block before it is a paragraph too. */
  spaceBeforePt: number;
}

/**
 * How to lay out one top-level paragraph, given the block before it, or null to
 * leave it as it is. Centred and right-aligned paragraphs, like scene break
 * markers, are never indented. The exporters use this; styles.css does the same
 * for the editor.
 */
export function paragraphLayout(format: FormatSpec | BuiltInFormat | null, paragraph: JSONContent, previous?: JSONContent): ParagraphLayout | null {
  const spec = typeof format === 'string' ? DOC_FORMATS[format] : format;
  const layout = spec?.layout;
  if (!layout || paragraph.type !== 'paragraph') return null;
  const align = paragraph.attrs?.textAlign;
  const flush = align === 'center' || align === 'right' || (layout.flushAfterBreaks && isBreak(previous));
  return {
    indentIn: flush ? 0 : layout.indentIn,
    lineSpacing: layout.lineSpacing,
    spaceBeforePt: previous?.type === 'paragraph' ? layout.spaceBetweenPt : 0,
  };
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
  /** The custom format's name; built-in formats use their label. */
  name?: string;
  /** The document had a different format before, or a different version of this custom one. */
  switched: boolean;
}

/** Tidies the document into a format and saves the format on it, as one undo step. */
export function applyDocFormat(editor: Editor, format: BuiltInFormat | CustomFormat): ApplyResult {
  const spec = typeof format === 'string' ? DOC_FORMATS[format] : customSpec(format);
  const custom = typeof format === 'string' ? null : cleanCustomFormat(format);
  const doc = editor.state.doc;
  const switched = getDocFormat(doc) !== spec.format
    || JSON.stringify(docCustomFormat(doc)) !== JSON.stringify(custom);
  const tr = editor.state.tr;
  const result = tidyParagraphs(tr, spec.blankLines);
  if (switched) {
    tr.setDocAttribute('format', spec.format);
    tr.setDocAttribute('customFormat', custom);
  }
  if (tr.docChanged) {
    editor.view.dispatch(closeHistory(tr));
    editor.view.dispatch(closeHistory(editor.state.tr));
  }
  return { ...result, format: spec.format, name: spec.name, switched };
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** What changed, for the notice under the toolbar. */
export function describeFormat({ format, name, switched, indentsRemoved, blankLinesAdded, blankLinesRemoved }: ApplyResult): string {
  const title = format === 'custom' ? `“${name}”` : DOC_FORMATS[format].label;
  const inSentence = format === 'custom' ? title : title.toLowerCase();
  const extra = format === 'fanfic' ? 'extra ' : '';
  const tidied = [
    indentsRemoved && `removed ${count(indentsRemoved, 'typed indent', 'typed indents')}`,
    blankLinesAdded && `added ${count(blankLinesAdded, 'blank line', 'blank lines')}`,
    blankLinesRemoved && `removed ${count(blankLinesRemoved, `${extra}blank line`, `${extra}blank lines`)}`,
  ].filter(Boolean);
  if (!switched && !tidied.length) return `This document is already in ${inSentence}.`;
  const lead = switched ? `Changed to ${inSentence}` : title;
  return `${lead}${tidied.length ? `: ${tidied.join(', ')}` : ''}. Press Ctrl+Z to undo.`;
}
