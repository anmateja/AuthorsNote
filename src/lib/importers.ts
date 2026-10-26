import type { JSONContent } from '@tiptap/core';
import JSZip from 'jszip';
import { marked } from 'marked';
import { htmlToJSON } from './extensions';
import { countWordsInJSON } from './wordcount';

export const IMPORT_ACCEPT = '.docx,.odt,.rtf,.txt,.md,.markdown,.html,.htm,.text';

export interface ImportResult {
  title: string;
  content: JSONContent;
  wordCount: number;
}

export async function importFile(file: File): Promise<ImportResult> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const title = file.name.replace(/\.[^.]+$/, '') || 'Imported document';
  const html = await fileToHTML(file, ext);
  const content = htmlToJSON(html);
  return { title, content, wordCount: countWordsInJSON(content) };
}

async function fileToHTML(file: File, ext: string): Promise<string> {
  switch (ext) {
    case 'docx': {
      const mammoth = await import('mammoth');
      const { value } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
      return value;
    }
    case 'odt':
      return odtToHTML(await file.arrayBuffer());
    case 'rtf':
      return textToHTML(rtfToText(await file.text()));
    case 'md':
    case 'markdown':
      return marked.parse(await file.text(), { async: false });
    case 'html':
    case 'htm': {
      const doc = new DOMParser().parseFromString(await file.text(), 'text/html');
      doc.querySelectorAll('script,style').forEach((el) => el.remove());
      return doc.body.innerHTML;
    }
    case 'doc':
      throw new Error('Old .doc files aren\'t supported. Open it in Word or LibreOffice and save it as .docx, then import that.');
    case 'pages':
      throw new Error('Pages files aren\'t supported. Export it from Pages as .docx, then import that.');
    default:
      // Treat anything else as plain text, but refuse obvious binaries.
      if (file.type && !file.type.startsWith('text/')) {
        throw new Error(`"${file.name}" doesn't look like a text document.`);
      }
      return textToHTML(await file.text());
  }
}

const escapeHTML = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Each non-empty line becomes a paragraph. */
function textToHTML(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => `<p>${escapeHTML(line)}</p>`)
    .join('');
}

// ---------- RTF (text only) ----------

function rtfToText(rtf: string): string {
  let out = '';
  let depth = 0;
  const skipDepths: number[] = [];
  const skipping = () => skipDepths.length > 0;
  const DEST_SKIP = /^(fonttbl|colortbl|stylesheet|info|pict|header|footer|footnote|listtable|listoverridetable|rsidtbl|generator|xmlnstbl|themedata|colorschememapping|latentstyles|datastore)$/;
  let ucSkip = 1;
  for (let i = 0; i < rtf.length; i++) {
    const ch = rtf[i];
    if (ch === '{') { depth++; continue; }
    if (ch === '}') {
      if (skipDepths[skipDepths.length - 1] === depth) skipDepths.pop();
      depth--;
      continue;
    }
    if (ch === '\\') {
      const next = rtf[i + 1];
      if (next === '\\' || next === '{' || next === '}') { if (!skipping()) out += next; i++; continue; }
      if (next === '*') { if (!skipping()) skipDepths.push(depth); i++; continue; }
      if (next === "'") {
        if (!skipping()) out += String.fromCharCode(parseInt(rtf.substr(i + 2, 2), 16));
        i += 3;
        continue;
      }
      if (next === '~') { if (!skipping()) out += ' '; i++; continue; }
      const m = /^([a-z]+)(-?\d+)? ?/i.exec(rtf.slice(i + 1, i + 40));
      if (!m) { i++; continue; }
      i += m[0].length;
      const [, word, arg] = m;
      if (skipping()) continue;
      if (DEST_SKIP.test(word)) { skipDepths.push(depth); continue; }
      if (word === 'par' || word === 'line' || word === 'sect' || word === 'page') out += '\n';
      else if (word === 'tab') out += '\t';
      else if (word === 'uc') ucSkip = Number(arg ?? 1);
      else if (word === 'u' && arg) {
        let code = Number(arg);
        if (code < 0) code += 65536;
        out += String.fromCharCode(code);
        i += ucSkip; // skip the ANSI fallback character(s)
      }
      continue;
    }
    if (ch === '\r' || ch === '\n') continue;
    if (!skipping()) out += ch;
  }
  return out;
}

// ---------- ODT ----------

const TEXT_NS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const STYLE_NS = 'urn:oasis:names:tc:opendocument:xmlns:style:1.0';
const FO_NS = 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

interface SpanFmt { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean }

async function odtToHTML(buffer: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const contentXml = await zip.file('content.xml')?.async('string');
  if (!contentXml) throw new Error('This .odt file has no content.');
  const stylesXml = (await zip.file('styles.xml')?.async('string')) ?? '';
  const parser = new DOMParser();
  const content = parser.parseFromString(contentXml, 'application/xml');
  const styles = parser.parseFromString(stylesXml || '<x/>', 'application/xml');

  // Collect text formatting and ordered-list info from both style sources.
  const fmt = new Map<string, SpanFmt>();
  const orderedLists = new Set<string>();
  for (const root of [styles, content]) {
    for (const s of Array.from(root.getElementsByTagNameNS(STYLE_NS, 'style'))) {
      const props = s.getElementsByTagNameNS(STYLE_NS, 'text-properties')[0];
      if (!props) continue;
      const underline = props.getAttributeNS(STYLE_NS, 'text-underline-style');
      const strike = props.getAttributeNS(STYLE_NS, 'text-line-through-style');
      fmt.set(s.getAttributeNS(STYLE_NS, 'name') ?? '', {
        bold: props.getAttributeNS(FO_NS, 'font-weight') === 'bold',
        italic: props.getAttributeNS(FO_NS, 'font-style') === 'italic',
        underline: !!underline && underline !== 'none',
        strike: !!strike && strike !== 'none',
      });
    }
    for (const ls of Array.from(root.getElementsByTagNameNS(TEXT_NS, 'list-style'))) {
      if (ls.firstElementChild?.localName === 'list-level-style-number') {
        orderedLists.add(ls.getAttributeNS(STYLE_NS, 'name') ?? '');
      }
    }
  }

  const textAttr = (el: Element, name: string) => el.getAttributeNS(TEXT_NS, name) ?? '';

  const inline = (el: Element): string => {
    let html = '';
    el.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) { html += escapeHTML(child.textContent ?? ''); return; }
      if (!(child instanceof Element)) return;
      switch (child.localName) {
        case 's': html += ' '.repeat(Number(textAttr(child, 'c') || 1)); break;
        case 'tab': html += '\t'; break;
        case 'line-break': html += '<br>'; break;
        case 'a': html += `<a href="${escapeHTML(child.getAttributeNS(XLINK_NS, 'href') ?? '')}">${inline(child)}</a>`; break;
        case 'span': {
          let inner = inline(child);
          const f = fmt.get(textAttr(child, 'style-name'));
          if (f?.bold) inner = `<strong>${inner}</strong>`;
          if (f?.italic) inner = `<em>${inner}</em>`;
          if (f?.underline) inner = `<u>${inner}</u>`;
          if (f?.strike) inner = `<s>${inner}</s>`;
          html += inner;
          break;
        }
        case 'note': case 'bookmark': case 'bookmark-start': case 'bookmark-end': case 'soft-page-break': break;
        default: html += inline(child);
      }
    });
    return html;
  };

  const blocks = (el: Element): string => {
    let html = '';
    for (const child of Array.from(el.children)) {
      switch (child.localName) {
        case 'p': html += `<p>${inline(child)}</p>`; break;
        case 'h': {
          const level = Math.min(6, Number(textAttr(child, 'outline-level') || 1));
          html += `<h${level}>${inline(child)}</h${level}>`;
          break;
        }
        case 'list': {
          const tag = orderedLists.has(textAttr(child, 'style-name')) ? 'ol' : 'ul';
          const items = Array.from(child.children).filter((c) => c.localName === 'list-item' || c.localName === 'list-header');
          html += `<${tag}>${items.map((li) => `<li>${blocks(li)}</li>`).join('')}</${tag}>`;
          break;
        }
        case 'table': {
          const rows = Array.from(child.getElementsByTagNameNS(child.namespaceURI, 'table-row'));
          html += `<table>${rows.map((r) => `<tr>${Array.from(r.children)
            .filter((c) => c.localName === 'table-cell')
            .map((c) => `<td>${blocks(c)}</td>`).join('')}</tr>`).join('')}</table>`;
          break;
        }
        case 'section': case 'table-of-content': case 'index-body':
          html += blocks(child);
          break;
        default: break;
      }
    }
    return html;
  };

  const text = content.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:office:1.0', 'text')[0];
  if (!text) throw new Error('This .odt file has no text body.');
  return blocks(text);
}
