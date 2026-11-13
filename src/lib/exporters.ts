import type { JSONContent } from '@tiptap/core';
import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, LevelFormat, Packer,
  Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType,
  type IParagraphOptions, type IRunOptions, type ParagraphChild,
} from 'docx';
import JSZip from 'jszip';
import { jsonToHTML } from './extensions';
import { firstFont } from './fonts';
import { AO3_WORK_SKIN, chatFromJSON, messageLine } from './chat';
import { paragraphLayout, resolveFormat, type FormatSpec } from './docFormats';
import { jsonToPlainText } from './wordcount';
import type { WritingDoc } from './store';

import { EXPORT_FORMATS, type ExportFormat } from './exportFormats';
import { desktop } from './desktop';

/**
 * Desktop: shows the Windows save dialog (every format is listed under "Save as
 * type"), then writes the chosen format there. Returns the saved path, or null if cancelled.
 */
export async function exportDocToDisk(doc: WritingDoc, startDir: string | null): Promise<string | null> {
  const formats = EXPORT_FORMATS.map((f) => ({ ext: f.format, label: f.label }));
  const path = await desktop!.chooseExportPath(startDir, doc.title, formats);
  if (!path) return null;
  const ext = path.split('.').pop()?.toLowerCase();
  const format = EXPORT_FORMATS.find((f) => f.format === ext)?.format;
  if (!format) throw new Error(`Can't export as ".${ext}". Choose one of the types in the "Save as type" list.`);
  const blob = await toBlob(doc, format);
  await desktop!.writeExport(path, new Uint8Array(await blob.arrayBuffer()));
  return path;
}

/** Web: builds the file and hands it to the browser as a download. */
export async function exportDoc(doc: WritingDoc, format: ExportFormat) {
  const blob = await toBlob(doc, format);
  const name = (doc.title.trim() || 'Untitled').replace(/[\\/:*?"<>|]+/g, '_');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function toBlob(doc: WritingDoc, format: ExportFormat): Promise<Blob> | Blob {
  switch (format) {
    case 'docx': return toDocx(doc);
    case 'odt': return toOdt(doc);
    case 'html': return new Blob([toHtmlFile(doc)], { type: 'text/html;charset=utf-8' });
    case 'md': return new Blob([toMarkdown(doc.content)], { type: 'text/markdown;charset=utf-8' });
    case 'txt': return new Blob([toPlainText(doc.content).replace(/\n{3,}/g, '\n\n')], { type: 'text/plain;charset=utf-8' });
  }
}

// ---------- shared helpers ----------

type Mark = NonNullable<JSONContent['marks']>[number];

const getMark = (n: JSONContent, type: string): Mark | undefined => n.marks?.find((m) => m.type === type);

/** Normalises "#abc", "#aabbcc" or "rgb(r, g, b)" to "AABBCC". */
function hex(color: unknown): string | undefined {
  if (typeof color !== 'string') return undefined;
  const c = color.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(c);
  if (m) return m[1].split('').map((x) => x + x).join('').toUpperCase();
  m = /^#([0-9a-f]{6})$/i.exec(c);
  if (m) return m[1].toUpperCase();
  m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(c);
  if (m) return [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('').toUpperCase();
  return undefined;
}

/** Font size attr ("16px", "12pt") → points. */
function sizePt(size: unknown): number | undefined {
  if (typeof size !== 'string') return undefined;
  const m = /^([\d.]+)\s*(px|pt)?$/.exec(size.trim());
  if (!m) return undefined;
  const n = parseFloat(m[1]);
  return m[2] === 'pt' ? n : Math.round(n * 0.75 * 2) / 2;
}

interface TextFmt {
  bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; code?: boolean;
  color?: string; highlight?: string; font?: string; sizePt?: number; href?: string;
}

function textFmt(n: JSONContent): TextFmt {
  const style = getMark(n, 'textStyle')?.attrs ?? {};
  const hl = getMark(n, 'highlight');
  return {
    bold: !!getMark(n, 'bold'),
    italic: !!getMark(n, 'italic'),
    underline: !!getMark(n, 'underline'),
    strike: !!getMark(n, 'strike'),
    code: !!getMark(n, 'code'),
    color: hex(style.color),
    highlight: hl ? hex(hl.attrs?.color) ?? 'FFF59D' : undefined,
    font: firstFont(style.fontFamily),
    sizePt: sizePt(style.fontSize),
    href: getMark(n, 'link')?.attrs?.href,
  };
}

// ---------- DOCX ----------

const DOCX_ALIGN = {
  left: AlignmentType.LEFT, center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED,
} as const;

const DOCX_HEADINGS = [
  HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6,
];

function docxRuns(nodes: JSONContent[] = [], base: Partial<IRunOptions> = {}): ParagraphChild[] {
  const out: ParagraphChild[] = [];
  for (const n of nodes) {
    if (n.type === 'hardBreak') {
      out.push(new TextRun({ ...base, break: 1 }));
      continue;
    }
    if (n.type !== 'text') continue;
    const f = textFmt(n);
    const run: IRunOptions = {
      ...base,
      text: n.text ?? '',
      bold: f.bold || base.bold,
      italics: f.italic || base.italics,
      underline: f.underline || f.href ? {} : undefined,
      strike: f.strike,
      color: f.color ?? (f.href ? '1155CC' : undefined),
      font: f.code ? 'Courier New' : f.font ?? base.font,
      size: f.sizePt ? f.sizePt * 2 : base.size,
      shading: f.highlight ? { type: ShadingType.CLEAR, fill: f.highlight, color: 'auto' } : undefined,
    };
    out.push(f.href ? new ExternalHyperlink({ link: f.href, children: [new TextRun(run)] }) : new TextRun(run));
  }
  return out;
}

interface DocxCtx { listInstance: number }

/** The document format's indent and spacing, in Word's units (twips, and 240ths of a line). */
function docxLayout(format: FormatSpec | null, n: JSONContent, previous?: JSONContent): Partial<IParagraphOptions> {
  const layout = paragraphLayout(format, n, previous);
  if (!layout) return {};
  return {
    indent: layout.indentIn ? { firstLine: Math.round(layout.indentIn * 1440) } : undefined,
    spacing: { line: Math.round(layout.lineSpacing * 240), before: Math.round(layout.spaceBeforePt * 20), after: 0 },
  };
}

/** `format` lays out paragraphs at this level only, which is the top level of the document. */
function docxBlocks(nodes: JSONContent[] = [], ctx: DocxCtx, para: Partial<IParagraphOptions> = {}, format: FormatSpec | null = null): (Paragraph | Table)[] {
  const out: (Paragraph | Table)[] = [];
  nodes.forEach((n, i) => {
    const align = DOCX_ALIGN[n.attrs?.textAlign as keyof typeof DOCX_ALIGN];
    switch (n.type) {
      case 'paragraph':
        out.push(new Paragraph({ ...para, ...docxLayout(format, n, nodes[i - 1]), alignment: align, children: docxRuns(n.content) }));
        break;
      case 'heading':
        out.push(new Paragraph({
          heading: DOCX_HEADINGS[Math.min(6, Math.max(1, n.attrs?.level ?? 1)) - 1],
          alignment: align,
          children: docxRuns(n.content),
        }));
        break;
      case 'blockquote':
        out.push(...docxBlocks(n.content, ctx, { ...para, indent: { left: 720 } }));
        break;
      case 'codeBlock': {
        const text = jsonToPlainText(n).replace(/\n$/, '');
        for (const line of text.split('\n')) {
          out.push(new Paragraph({ ...para, children: [new TextRun({ text: line, font: 'Courier New', size: 20 })] }));
        }
        break;
      }
      case 'horizontalRule':
        out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'auto', space: 1 } } }));
        break;
      case 'chat': {
        // Plain labelled lines, set in from the margin: "Mara: hi (9:41 PM)".
        const indent = { left: 720 };
        if (n.attrs?.title) out.push(new Paragraph({ indent, children: [new TextRun({ text: n.attrs.title, bold: true })] }));
        for (const m of n.content ?? []) {
          out.push(new Paragraph({
            indent,
            children: [
              ...(m.attrs?.sender ? [new TextRun({ text: `${m.attrs.sender}: `, bold: true })] : []),
              ...docxRuns(m.content),
              ...(m.attrs?.time ? [new TextRun({ text: ` (${m.attrs.time})`, italics: true })] : []),
            ],
          }));
        }
        break;
      }
      case 'bulletList':
      case 'orderedList':
        out.push(...docxList(n, ctx, 0));
        break;
      case 'table':
        out.push(docxTable(n, ctx));
        break;
      default:
        if (n.content) out.push(...docxBlocks(n.content, ctx, para));
    }
  });
  return out;
}

function docxList(list: JSONContent, ctx: DocxCtx, level: number): (Paragraph | Table)[] {
  const ordered = list.type === 'orderedList';
  const instance = ++ctx.listInstance;
  const out: (Paragraph | Table)[] = [];
  for (const item of list.content ?? []) {
    let first = true;
    for (const child of item.content ?? []) {
      if (child.type === 'bulletList' || child.type === 'orderedList') {
        out.push(...docxList(child, ctx, Math.min(level + 1, 8)));
      } else if (child.type === 'paragraph' && first) {
        out.push(new Paragraph({
          ...(ordered
            ? { numbering: { reference: 'ordered', level, instance } }
            : { bullet: { level } }),
          alignment: DOCX_ALIGN[child.attrs?.textAlign as keyof typeof DOCX_ALIGN],
          children: docxRuns(child.content),
        }));
        first = false;
      } else {
        out.push(...docxBlocks([child], ctx, { indent: { left: 720 * (level + 1) } }));
      }
    }
  }
  return out;
}

function docxTable(table: JSONContent, ctx: DocxCtx): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: (table.content ?? []).map((row) => new TableRow({
      children: (row.content ?? []).map((cell) => {
        const blocks = docxBlocks(cell.content, ctx);
        return new TableCell({
          columnSpan: cell.attrs?.colspan > 1 ? cell.attrs?.colspan : undefined,
          rowSpan: cell.attrs?.rowspan > 1 ? cell.attrs?.rowspan : undefined,
          shading: cell.type === 'tableHeader' ? { type: ShadingType.CLEAR, fill: 'F1F1EF', color: 'auto' } : undefined,
          children: blocks.length ? blocks : [new Paragraph('')],
        });
      }),
    })),
  });
}

async function toDocx(doc: WritingDoc): Promise<Blob> {
  const ctx: DocxCtx = { listInstance: 0 };
  const format = resolveFormat(doc.content);
  const children = docxBlocks(doc.content.content, ctx, {}, format);
  const d = new Document({
    title: doc.title,
    creator: 'NaNo Writer',
    styles: {
      default: { document: { run: { font: firstFont(format?.layout?.font) ?? 'Times New Roman', size: (format?.layout?.fontSizePt ?? 12) * 2 } } },
    },
    numbering: {
      config: [{
        reference: 'ordered',
        levels: Array.from({ length: 9 }, (_, level) => ({
          level,
          format: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][level % 3],
          text: `%${level + 1}.`,
          alignment: AlignmentType.START,
          style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
        })),
      }],
    },
    sections: [{ children: children.length ? children : [new Paragraph('')] }],
  });
  return Packer.toBlob(d);
}

// ---------- ODT ----------

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** ODF collapses runs of spaces, so encode them as <text:s/> and tabs as <text:tab/>. */
function odfText(s: string): string {
  return xmlEscape(s)
    .replace(/\t/g, '<text:tab/>')
    .replace(/ {2,}/g, (m) => ` <text:s text:c="${m.length - 1}"/>`)
    .replace(/^ /, '<text:s/>');
}

class OdtWriter {
  private textStyles = new Map<string, string>();
  private paraStyles = new Map<string, string>();
  private tableCount = 0;

  textStyle(f: TextFmt): string | null {
    const props: string[] = [];
    if (f.bold) props.push('fo:font-weight="bold" style:font-weight-asian="bold"');
    if (f.italic) props.push('fo:font-style="italic" style:font-style-asian="italic"');
    if (f.underline || f.href) props.push('style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"');
    if (f.strike) props.push('style:text-line-through-style="solid"');
    if (f.color || f.href) props.push(`fo:color="#${f.color ?? '1155CC'}"`);
    if (f.highlight) props.push(`fo:background-color="#${f.highlight}"`);
    if (f.code) props.push('fo:font-family="\'Courier New\'"');
    else if (f.font) props.push(`fo:font-family="${xmlEscape(`'${f.font}'`)}"`);
    if (f.sizePt) props.push(`fo:font-size="${f.sizePt}pt"`);
    if (!props.length) return null;
    const key = props.join(' ');
    if (!this.textStyles.has(key)) this.textStyles.set(key, `T${this.textStyles.size + 1}`);
    return this.textStyles.get(key)!;
  }

  paraStyle(parent: string, align?: string, extra = ''): string {
    if (!align && !extra) return parent;
    const key = `${parent}|${align ?? ''}|${extra}`;
    if (!this.paraStyles.has(key)) this.paraStyles.set(key, `P${this.paraStyles.size + 1}`);
    return this.paraStyles.get(key)!;
  }

  inline(nodes: JSONContent[] = []): string {
    return nodes.map((n) => {
      if (n.type === 'hardBreak') return '<text:line-break/>';
      if (n.type !== 'text') return '';
      const f = textFmt(n);
      const style = this.textStyle(f);
      let s = odfText(n.text ?? '');
      if (style) s = `<text:span text:style-name="${style}">${s}</text:span>`;
      if (f.href) s = `<text:a xlink:type="simple" xlink:href="${xmlEscape(f.href)}">${s}</text:a>`;
      return s;
    }).join('');
  }

  /** `format` lays out paragraphs at this level only, which is the top level of the document. */
  blocks(nodes: JSONContent[] = [], parentPara = 'Standard', format: FormatSpec | null = null): string {
    return nodes.map((n, i) => {
      const align = n.attrs?.textAlign as string | undefined;
      const fo = align === 'left' ? 'start' : align === 'right' ? 'end' : align;
      switch (n.type) {
        case 'paragraph': {
          const layout = paragraphLayout(format, n, nodes[i - 1]);
          const extra = layout ? `layout:${layout.indentIn}:${layout.lineSpacing}:${layout.spaceBeforePt}` : '';
          return `<text:p text:style-name="${this.paraStyle(parentPara, fo, extra)}">${this.inline(n.content)}</text:p>`;
        }
        case 'heading': {
          const level = Math.min(6, Math.max(1, n.attrs?.level ?? 1));
          return `<text:h text:style-name="${this.paraStyle(`Heading_20_${level}`, fo)}" text:outline-level="${level}">${this.inline(n.content)}</text:h>`;
        }
        case 'blockquote':
          return this.blocks(n.content, 'Quotations');
        case 'codeBlock': {
          const lines = jsonToPlainText(n).replace(/\n$/, '').split('\n').map(odfText).join('<text:line-break/>');
          return `<text:p text:style-name="Preformatted_20_Text">${lines}</text:p>`;
        }
        case 'horizontalRule':
          return `<text:p text:style-name="${this.paraStyle('Standard', undefined, 'hr')}"/>`;
        case 'chat': {
          // Plain labelled lines, set in from the margin: "Mara: hi (9:41 PM)".
          const bold = this.textStyle({ bold: true });
          const italic = this.textStyle({ italic: true });
          const title = n.attrs?.title ? `<text:p text:style-name="Quotations"><text:span text:style-name="${bold}">${odfText(n.attrs.title)}</text:span></text:p>` : '';
          return title + (n.content ?? []).map((m) => {
            const sender = m.attrs?.sender ? `<text:span text:style-name="${bold}">${odfText(`${m.attrs.sender}: `)}</text:span>` : '';
            const time = m.attrs?.time ? `<text:span text:style-name="${italic}">${odfText(` (${m.attrs.time})`)}</text:span>` : '';
            return `<text:p text:style-name="Quotations">${sender}${this.inline(m.content)}${time}</text:p>`;
          }).join('');
        }
        case 'bulletList':
        case 'orderedList':
          return this.list(n);
        case 'table':
          return this.table(n);
        default:
          return this.blocks(n.content, parentPara);
      }
    }).join('');
  }

  list(n: JSONContent): string {
    const style = n.type === 'orderedList' ? 'LNum' : 'LBullet';
    const items = (n.content ?? []).map((item) => `<text:list-item>${this.blocks(item.content)}</text:list-item>`).join('');
    return `<text:list text:style-name="${style}">${items}</text:list>`;
  }

  table(n: JSONContent): string {
    const rows = n.content ?? [];
    const cols = Math.max(1, ...rows.map((r) => (r.content ?? []).reduce((s, c) => s + (c.attrs?.colspan ?? 1), 0)));
    const body = rows.map((r) => `<table:table-row>${(r.content ?? []).map((c) => {
      const span = (c.attrs?.colspan ?? 1) > 1 ? ` table:number-columns-spanned="${c.attrs?.colspan}"` : '';
      const inner = this.blocks(c.content, c.type === 'tableHeader' ? 'Table_20_Heading' : 'Table_20_Contents') || '<text:p/>';
      return `<table:table-cell table:style-name="Cell" office:value-type="string"${span}>${inner}</table:table-cell>`;
    }).join('')}</table:table-row>`).join('');
    return `<table:table table:name="Table${++this.tableCount}" table:style-name="Tbl"><table:table-column table:number-columns-repeated="${cols}"/>${body}</table:table>`;
  }

  automaticStyles(): string {
    const text = [...this.textStyles].map(([props, name]) =>
      `<style:style style:name="${name}" style:family="text"><style:text-properties ${props}/></style:style>`);
    const para = [...this.paraStyles].map(([key, name]) => {
      const [parent, align, extra] = key.split('|');
      const [, indentIn, lineSpacing, spaceBeforePt] = extra.startsWith('layout:') ? extra.split(':') : [];
      const props = [
        align ? `fo:text-align="${align}"` : '',
        extra === 'hr' ? 'fo:border-bottom="0.5pt solid #000000" fo:padding-bottom="0.02in"' : '',
        lineSpacing ? `fo:text-indent="${indentIn}in" fo:line-height="${Math.round(Number(lineSpacing) * 100)}%" fo:margin-top="${spaceBeforePt}pt" fo:margin-bottom="0in"` : '',
      ].join(' ');
      return `<style:style style:name="${name}" style:family="paragraph" style:parent-style-name="${parent}"><style:paragraph-properties ${props}/></style:style>`;
    });
    const level = (i: number, inner: string) => `${inner.replace('LEVEL', String(i))}<style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" text:list-tab-stop-position="${0.25 + i * 0.25}in" fo:text-indent="-0.25in" fo:margin-left="${0.25 + i * 0.25}in"/></style:list-level-properties>`;
    const bullets = Array.from({ length: 10 }, (_, i) =>
      `${level(i + 1, '<text:list-level-style-bullet text:level="LEVEL" text:bullet-char="' + ['•', '◦', '▪'][i % 3] + '">')}</text:list-level-style-bullet>`).join('');
    const numbers = Array.from({ length: 10 }, (_, i) =>
      `${level(i + 1, `<text:list-level-style-number text:level="LEVEL" style:num-suffix="." style:num-format="${['1', 'a', 'i'][i % 3]}">`)}</text:list-level-style-number>`).join('');
    return [
      ...text, ...para,
      `<text:list-style style:name="LBullet">${bullets}</text:list-style>`,
      `<text:list-style style:name="LNum">${numbers}</text:list-style>`,
      '<style:style style:name="Tbl" style:family="table"><style:table-properties style:width="6.5in" table:align="margins"/></style:style>',
      '<style:style style:name="Cell" style:family="table-cell"><style:table-cell-properties fo:border="0.5pt solid #808080" fo:padding="0.04in"/></style:style>',
    ].join('');
  }
}

const ODF_NS = [
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"',
  'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"',
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"',
  'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"',
  'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"',
  'xmlns:xlink="http://www.w3.org/1999/xlink"',
  'xmlns:dc="http://purl.org/dc/elements/1.1/"',
  'xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"',
  'office:version="1.3"',
].join(' ');

/** styles.xml, with the document's font: Times New Roman 12pt unless its format says otherwise. */
const odfStyles = (font = 'Times New Roman', sizePt = 12) => `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles ${ODF_NS}><office:styles>
<style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.08in"/><style:text-properties fo:font-family="${xmlEscape(`'${font}'`)}" fo:font-size="${sizePt}pt"/></style:default-style>
<style:style style:name="Standard" style:family="paragraph" style:class="text"/>
${[24, 18, 14, 13, 12, 11].map((size, i) => `<style:style style:name="Heading_20_${i + 1}" style:display-name="Heading ${i + 1}" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Standard" style:default-outline-level="${i + 1}" style:class="text"><style:paragraph-properties fo:margin-top="0.17in" fo:margin-bottom="0.08in" fo:keep-with-next="always"/><style:text-properties fo:font-size="${size}pt" fo:font-weight="bold"/></style:style>`).join('\n')}
<style:style style:name="Quotations" style:family="paragraph" style:parent-style-name="Standard" style:class="html"><style:paragraph-properties fo:margin-left="0.4in" fo:margin-right="0.4in"/><style:text-properties fo:font-style="italic"/></style:style>
<style:style style:name="Preformatted_20_Text" style:display-name="Preformatted Text" style:family="paragraph" style:parent-style-name="Standard" style:class="html"><style:text-properties fo:font-family="'Courier New'" fo:font-size="10pt"/></style:style>
<style:style style:name="Table_20_Contents" style:display-name="Table Contents" style:family="paragraph" style:parent-style-name="Standard" style:class="extra"/>
<style:style style:name="Table_20_Heading" style:display-name="Table Heading" style:family="paragraph" style:parent-style-name="Table_20_Contents" style:class="extra"><style:text-properties fo:font-weight="bold"/></style:style>
</office:styles>
<office:automatic-styles><style:page-layout style:name="PL"><style:page-layout-properties fo:page-width="8.5in" fo:page-height="11in" fo:margin-top="1in" fo:margin-bottom="1in" fo:margin-left="1in" fo:margin-right="1in"/></style:page-layout></office:automatic-styles>
<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="PL"/></office:master-styles>
</office:document-styles>`;

async function toOdt(doc: WritingDoc): Promise<Blob> {
  const w = new OdtWriter();
  const format = resolveFormat(doc.content);
  const body = w.blocks(doc.content.content, 'Standard', format) || '<text:p/>';
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content ${ODF_NS}><office:automatic-styles>${w.automaticStyles()}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`;
  const meta = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta ${ODF_NS}><office:meta><dc:title>${xmlEscape(doc.title)}</dc:title><meta:generator>NaNo Writer</meta:generator><dc:date>${new Date().toISOString()}</dc:date></office:meta></office:document-meta>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">
<manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="application/vnd.oasis.opendocument.text"/>
<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>
</manifest:manifest>`;

  const zip = new JSZip();
  // The mimetype entry must come first and be stored uncompressed.
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' });
  zip.file('META-INF/manifest.xml', manifest);
  zip.file('content.xml', content);
  zip.file('styles.xml', odfStyles(firstFont(format?.layout?.font), format?.layout?.fontSizePt ?? undefined));
  zip.file('meta.xml', meta);
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.oasis.opendocument.text', compression: 'DEFLATE' });
}

// ---------- HTML ----------

/** The same layout as styles.css gives the editor, for the document's format. */
function htmlFormatCss(format: FormatSpec | null): string {
  const l = format?.layout;
  if (!l) return '';
  const font = l.font || l.fontSizePt
    ? `body{${l.font ? `font-family:${l.font};` : ''}${l.fontSizePt ? `font-size:${l.fontSizePt}pt` : ''}}` : '';
  const flush = l.flushAfterBreaks
    ? 'body>p:first-child,body>:is(h1,h2,h3,h4,h5,h6,hr,p[style*="text-align: center"])+p{text-indent:0}' : '';
  return `${font}body>p{margin:0;line-height:${l.lineSpacing};text-indent:${l.indentIn}in}body>p+p{margin-top:${l.spaceBetweenPt}pt}${flush}`;
}

function toHtmlFile(doc: WritingDoc): string {
  const title = xmlEscape(doc.title);
  const format = htmlFormatCss(resolveFormat(doc.content));
  const unindented = format ? "body>p:is([style*='text-align: center'],[style*='text-align: right']){text-indent:0}" : '';
  // The AO3 work skin's rules, so a saved web page shows chats as they'll look on AO3.
  const chats = JSON.stringify(doc.content).includes('"type":"chat"') ? `\n${AO3_WORK_SKIN}` : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{max-width:42rem;margin:3rem auto;padding:0 1rem;font:12pt/1.6 "Times New Roman",serif;color:#111}
table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 8px}blockquote{margin-left:2em;font-style:italic}${format}${unindented}${chats}</style>
</head><body>
${jsonToHTML(doc.content)}
</body></html>`;
}

// ---------- Markdown ----------

function mdInline(nodes: JSONContent[] = []): string {
  return nodes.map((n) => {
    if (n.type === 'hardBreak') return '  \n';
    if (n.type !== 'text') return '';
    const f = textFmt(n);
    let s = f.code ? `\`${n.text}\`` : (n.text ?? '').replace(/([\\`*_[\]#])/g, '\\$1');
    if (f.strike) s = `~~${s}~~`;
    if (f.italic) s = `*${s}*`;
    if (f.bold) s = `**${s}**`;
    if (f.href) s = `[${s}](${f.href})`;
    return s;
  }).join('');
}

function mdBlocks(nodes: JSONContent[] = [], indent = ''): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case 'paragraph': out.push(indent + mdInline(n.content)); break;
      case 'heading': out.push(`${indent}${'#'.repeat(n.attrs?.level ?? 1)} ${mdInline(n.content)}`); break;
      case 'blockquote': out.push(mdBlocks(n.content).map((b) => b.split('\n').map((l) => `${indent}> ${l}`).join('\n')).join(`\n${indent}>\n`)); break;
      case 'codeBlock': out.push(`${indent}\`\`\`${n.attrs?.language ?? ''}\n${jsonToPlainText(n).replace(/\n$/, '')}\n${indent}\`\`\``); break;
      case 'horizontalRule': out.push(`${indent}---`); break;
      case 'chat': {
        const title = n.attrs?.title ? [`${indent}**${n.attrs.title}**`] : [];
        const lines = (n.content ?? []).map((m) =>
          `${indent}${m.attrs?.sender ? `**${m.attrs.sender}:** ` : ''}${mdInline(m.content)}${m.attrs?.time ? ` *(${m.attrs.time})*` : ''}`);
        out.push(...title, ...lines);
        break;
      }
      case 'bulletList':
      case 'orderedList': {
        const lines = (n.content ?? []).map((item, i) => {
          const marker = n.type === 'orderedList' ? `${(n.attrs?.start ?? 1) + i}. ` : '- ';
          const [first = '', ...rest] = mdBlocks(item.content, indent + ' '.repeat(marker.length));
          return `${indent}${marker}${first.trimStart()}${rest.length ? '\n' + rest.join('\n') : ''}`;
        });
        out.push(lines.join('\n'));
        break;
      }
      case 'table': {
        const rows = (n.content ?? []).map((r) => `| ${(r.content ?? []).map((c) => mdBlocks(c.content).join(' ').replace(/\|/g, '\\|')).join(' | ')} |`);
        if (rows.length) {
          const cols = (n.content?.[0].content ?? []).length;
          rows.splice(1, 0, `| ${Array(cols).fill('---').join(' | ')} |`);
        }
        out.push(rows.join('\n'));
        break;
      }
      default: out.push(...mdBlocks(n.content, indent));
    }
  }
  return out;
}

/** Plain text, with chat messages as "Name: message (time)" lines. */
function toPlainText(doc: JSONContent): string {
  return (doc.content ?? []).map((n) => {
    if (n.type !== 'chat') return jsonToPlainText(n);
    const chat = chatFromJSON(n);
    return [chat.title, ...chat.messages.map(messageLine)].filter(Boolean).join('\n') + '\n';
  }).join('');
}

function toMarkdown(doc: JSONContent): string {
  return mdBlocks(doc.content).join('\n\n') + '\n';
}
