import { FONTS } from './fonts';

/**
 * What a custom format is, and checking one. Apart from docFormats.ts, as the store
 * needs this at startup, and the rest of that file brings the editor's code with it.
 */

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
