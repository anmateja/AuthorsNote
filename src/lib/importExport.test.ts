import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { toBlob } from './exporters';
import { htmlToJSON, jsonToHTML } from './extensions';
import { importFile } from './importers';
import type { ExportFormat } from './exportFormats';
import type { WritingDoc } from './store';
import { freshStore } from '../../test/freshStore';

// Under Node, mammoth loads its Node build, which takes `buffer`. The browser build
// the app ships with takes `arrayBuffer`. This adapts between them for tests.
vi.mock('mammoth', async (importOriginal) => {
  const mammoth = await importOriginal<typeof import('mammoth')>();
  return { ...mammoth, convertToHtml: ({ arrayBuffer }: { arrayBuffer: ArrayBuffer }) => mammoth.convertToHtml({ buffer: Buffer.from(arrayBuffer) }) };
});

const html = `<h1>Chapter One</h1>
  <p style="text-align:center">It was a <strong>dark</strong> and <em>stormy</em> night, said <a href="https://example.com">the narrator</a>.</p>
  <ul><li><p>First item</p><ul><li><p>nested one</p></li></ul></li><li><p>Second item</p></li></ul>
  <ol><li><p>Numbered one</p></li></ol>
  <blockquote><p>A quoted line</p></blockquote>
  <table><tr><th><p>Name</p></th></tr><tr><td><p>Ada</p></td></tr></table>`;

const content = htmlToJSON(html);
const doc: WritingDoc = { id: 'x', title: 'Test', content, wordCount: 0, createdAt: 0, updatedAt: 0 };
const WORDS = 25;

const text = (name: string, body: string, type = 'text/plain') => new File([body], name, { type });

describe('exporting and importing back', () => {
  it.each<ExportFormat>(['docx', 'odt', 'html', 'md', 'txt'])('%s keeps every word', async (format) => {
    const blob = await toBlob(doc, format);
    const back = await importFile(new File([blob], `Test.${format}`));
    expect(back.wordCount).toBe(WORDS);
    expect(back.title).toBe('Test');
  });

  it.each<ExportFormat>(['docx', 'odt', 'html'])('%s keeps bold, headings and links', async (format) => {
    const back = jsonToHTML((await importFile(new File([await toBlob(doc, format)], `Test.${format}`))).content);
    expect(back).toContain('<h1>Chapter One</h1>');
    expect(back).toContain('<strong>dark</strong>');
    expect(back).toContain('href="https://example.com"');
  });
});

describe('document formats in exports', () => {
  const formatted = (format: string | null): WritingDoc => ({
    ...doc,
    content: {
      ...htmlToJSON('<h2>One</h2><p>First para</p><p>Second para</p><p style="text-align:center">#</p><p>Third para</p><ul><li><p>item</p></li></ul>'),
      attrs: { format },
    },
  });
  const docxXml = async (d: WritingDoc) =>
    (await JSZip.loadAsync(await (await toBlob(d, 'docx')).arrayBuffer())).file('word/document.xml')!.async('string');
  const odtXml = async (d: WritingDoc) =>
    (await JSZip.loadAsync(await (await toBlob(d, 'odt')).arrayBuffer())).file('content.xml')!.async('string');
  const htmlText = async (d: WritingDoc) => (await toBlob(d, 'html')).text();
  const count = (s: string, part: string) => s.split(part).length - 1;

  it('.docx: manuscript indents every body paragraph half an inch, double-spaced', async () => {
    const xml = await docxXml(formatted('manuscript'));
    expect(count(xml, 'w:firstLine="720"')).toBe(3); // not the heading, the centred #, or the list item
    expect(count(xml, 'w:line="480"')).toBe(4);
  });

  it('.docx: book leaves paragraphs after a heading or scene break unindented, at one and a half spacing', async () => {
    const xml = await docxXml(formatted('book'));
    expect(count(xml, 'w:firstLine="360"')).toBe(1); // Second; First follows the heading and Third the #
    expect(count(xml, 'w:line="360"')).toBe(4);
  });

  it.each([null, 'fanfic'])('.docx: %s changes nothing', async (format) => {
    const xml = await docxXml(formatted(format));
    expect(xml).not.toContain('w:firstLine');
    expect(xml).not.toContain('w:line=');
  });

  it('.odt: indents and line spacing', async () => {
    const xml = await odtXml(formatted('manuscript'));
    expect(xml).toContain('fo:text-indent="0.5in" fo:line-height="200%"');
    expect(xml).toContain('fo:text-indent="0in" fo:line-height="200%"'); // the centred #
    expect(new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror')).toBeNull();
    expect(await odtXml(formatted(null))).not.toContain('fo:line-height');
  });

  it('.html: the same layout as the editor', async () => {
    expect(await htmlText(formatted('manuscript'))).toContain('body>p{margin:0;line-height:2;text-indent:0.5in}');
    expect(await htmlText(formatted('book'))).toContain('text-indent:0.25in');
    expect(await htmlText(formatted(null))).not.toContain('text-indent');
  });

  describe('a custom format', () => {
    const custom = (): WritingDoc => {
      const d = formatted('custom');
      d.content.attrs = {
        format: 'custom',
        customFormat: {
          id: 'f1', name: 'Mine', indentIn: 0.3, lineSpacing: 1.15, spaceBetweenPt: 6,
          blankLine: false, flushAfterBreaks: true, font: 'Georgia, serif', fontSizePt: 14,
        },
      };
      return d;
    };
    const zipFile = async (format: 'docx' | 'odt', name: string) =>
      (await JSZip.loadAsync(await (await toBlob(custom(), format)).arrayBuffer())).file(name)!.async('string');

    it('.docx: its indent, spacing and font', async () => {
      const xml = await docxXml(custom());
      expect(count(xml, 'w:firstLine="432"')).toBe(1); // 0.3in; First follows the heading, Third the #
      expect(count(xml, 'w:line="276"')).toBe(4); // 1.15 lines
      expect(count(xml, 'w:before="120"')).toBe(3); // 6pt between paragraphs, not after the heading
      const styles = await zipFile('docx', 'word/styles.xml');
      expect(styles).toContain('w:ascii="Georgia"');
      expect(styles).toContain('<w:sz w:val="28"/>');
    });

    it('.odt: its indent, spacing and font', async () => {
      const xml = await zipFile('odt', 'content.xml');
      expect(xml).toContain('fo:text-indent="0.3in" fo:line-height="115%" fo:margin-top="6pt"');
      const styles = await zipFile('odt', 'styles.xml');
      expect(styles).toContain('fo:font-family="\'Georgia\'" fo:font-size="14pt"');
    });

    it('.html: its indent, spacing and font', async () => {
      const html = await htmlText(custom());
      expect(html).toContain('body{font-family:Georgia, serif;font-size:14pt}');
      expect(html).toContain('body>p{margin:0;line-height:1.15;text-indent:0.3in}body>p+p{margin-top:6pt}');
      expect(html).toContain('body>p:first-child');
    });

    it('built-in formats keep the default font', async () => {
      expect(await (async () => (await JSZip.loadAsync(await (await toBlob(formatted('manuscript'), 'docx')).arrayBuffer())).file('word/styles.xml')!.async('string'))())
        .toContain('w:ascii="Times New Roman"');
    });
  });

  it.each<ExportFormat>(['docx', 'odt', 'html', 'md', 'txt'])('%s keeps every word of a formatted document', async (format) => {
    const back = await importFile(new File([await toBlob(formatted('manuscript'), format)], `Test.${format}`));
    expect(back.wordCount).toBe(8);
  });
});

describe('text message conversations in exports', () => {
  const chatHtml = '<p>Before.</p><div class="chat"><p class="chat-title">Reiya</p><div class="chat-messages">'
    + '<p class="chat-msg chat-received"><span class="chat-sender">Reiya</span><span class="chat-text">are you <em>there</em>?</span><span class="chat-time">11:52 PM</span></p>'
    + '<p class="chat-msg chat-sent"><span class="chat-sender">Mara</span><span class="chat-text">yes</span></p>'
    + '</div></div><p>After.</p>';
  const chatDoc: WritingDoc = { ...doc, content: htmlToJSON(chatHtml) };
  const text = async (format: ExportFormat) => (await toBlob(chatDoc, format)).text();
  const unzip = async (format: 'docx' | 'odt', name: string) =>
    (await JSZip.loadAsync(await (await toBlob(chatDoc, format)).arrayBuffer())).file(name)!.async('string');

  it('read in as a chat', () => {
    expect(chatDoc.content.content!.map((n) => n.type)).toEqual(['paragraph', 'chat', 'paragraph']);
  });

  it('.txt: "Name: message (time)" lines', async () => {
    expect(await text('txt')).toBe('Before.\nReiya\nReiya: are you there? (11:52 PM)\nMara: yes\nAfter.\n');
  });

  it('.md: bold names, and formatting kept', async () => {
    const md = await text('md');
    expect(md).toContain('**Reiya**\n\n**Reiya:** are you *there*? *(11:52 PM)*\n\n**Mara:** yes');
  });

  it('.docx: labelled lines, set in from the margin', async () => {
    const xml = await unzip('docx', 'word/document.xml');
    const plain = xml.replace(/<[^>]+>/g, '');
    expect(plain).toContain('Reiya: are you there? (11:52 PM)');
    expect(plain).toContain('Mara: yes');
    expect(xml.split('w:left="720"').length - 1).toBe(3); // title and two messages
  });

  it('.odt: labelled lines', async () => {
    const xml = await unzip('odt', 'content.xml');
    expect(xml.replace(/<text:s\/>/g, ' ').replace(/<[^>]+>/g, '')).toContain('Reiya: are you there? (11:52 PM)Mara: yes'); // <text:s/> is a space
    expect(new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror')).toBeNull();
  });

  it('.html: the chat classes, styled like the AO3 work skin, and read back in as a chat', async () => {
    const html = await text('html');
    expect(html).toContain('<p class="chat-msg chat-sent"><span class="chat-sender">Mara');
    expect(html).toContain('.chat-sent .chat-text { background: #a949d6;');
    const back = await importFile(new File([html], 'Test.html'));
    expect(back.content.content!.map((n) => n.type)).toEqual(['paragraph', 'chat', 'paragraph']);
    expect(back.wordCount).toBe(6);
  });

  it('.html without a chat has no chat styles', async () => {
    expect(await (await toBlob(doc, 'html')).text()).not.toContain('.chat-sent');
  });
});

describe('.odt files', () => {
  it('put the mimetype first and uncompressed, as the format requires', async () => {
    const zip = await JSZip.loadAsync(await (await toBlob(doc, 'odt')).arrayBuffer());
    const names = Object.keys(zip.files);
    expect(names[0]).toBe('mimetype');
    expect(await zip.file('mimetype')!.async('string')).toBe('application/vnd.oasis.opendocument.text');
    expect(names).toContain('content.xml');
  });

  it('escape special characters', async () => {
    const tricky = { ...doc, title: 'A & B', content: htmlToJSON('<p>x &lt; y &amp; z</p>') };
    const zip = await JSZip.loadAsync(await (await toBlob(tricky, 'odt')).arrayBuffer());
    const xml = await zip.file('content.xml')!.async('string');
    expect(xml).toContain('x &lt; y &amp; z');
    expect(new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror')).toBeNull();
  });
});

describe('importing', () => {
  it('names the document after the file', async () => {
    expect((await importFile(text('My Story.final.txt', 'hi'))).title).toBe('My Story.final');
  });

  it('turns each line of a text file into a paragraph', async () => {
    const { content: c, wordCount } = await importFile(text('a.txt', 'one two\r\n\r\nthree'));
    expect(c.content).toHaveLength(2);
    expect(wordCount).toBe(3);
  });

  it('treats markup in a text file as text', async () => {
    expect(jsonToHTML((await importFile(text('a.txt', '<b>not bold</b>'))).content)).toContain('&lt;b&gt;');
  });

  it('reads Markdown formatting', async () => {
    const out = jsonToHTML((await importFile(text('a.md', '# Title\n\nSome **bold** text'))).content);
    expect(out).toContain('<h1>Title</h1>');
    expect(out).toContain('<strong>bold</strong>');
  });

  it('removes scripts from HTML', async () => {
    const out = jsonToHTML((await importFile(text('a.html', '<p>safe</p><script>alert(1)</script>'))).content);
    expect(out).toContain('safe');
    expect(out).not.toContain('alert');
  });

  it('reads the text of an RTF file, skipping its tables of fonts and colours', async () => {
    const rtf = String.raw`{\rtf1\ansi{\fonttbl{\f0 Times;}}{\colortbl;\red0;}\f0 Hello \b world\b0\par Next caf\'e9 line舒?\par}`;
    const { content: c, wordCount } = await importFile(text('a.rtf', rtf));
    const out = jsonToHTML(c);
    expect(out).not.toContain('Times');
    expect(out).toContain('Hello world');
    expect(out).toContain('café');
    expect(wordCount).toBe(5);
  });

  it.each([
    ['old.doc', '.doc files'],
    ['book.pages', 'Pages files'],
  ])('explains why %s is refused', async (name, message) => {
    await expect(importFile(text(name, 'x'))).rejects.toThrow(message);
  });

  it('refuses a binary file with an unknown extension', async () => {
    await expect(importFile(text('photo.png', 'x', 'image/png'))).rejects.toThrow("doesn't look like a text document");
  });
});

describe('exporting a project', () => {
  async function setupProject() {
    const { actions, getState } = await freshStore();
    const { exportProject } = await import('./projectExport');
    const p = await actions.createProject('My Novel', '');
    await actions.createDoc('Chapter', htmlToJSON('<p>first text</p>'), 2, p);
    await actions.createDoc('Chapter', htmlToJSON('<p>second text</p>'), 2, p);
    await actions.createDoc('Elsewhere');
    let blob: Blob | undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b as Blob; return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    return { run: () => exportProject(getState().projects[p], 'txt', 'zip'), zip: () => JSZip.loadAsync(blob!) };
  }

  it('zips a folder holding only that project, keeping same-titled documents apart', async () => {
    const { run, zip } = await setupProject();
    expect(await run()).toBe('Exported 2 documents to My Novel.zip.');
    const z = await zip();
    expect(Object.keys(z.files).filter((n) => !n.endsWith('/')).sort()).toEqual([
      'My Novel/Chapter (2).txt', 'My Novel/Chapter.txt',
    ]);
    expect((await z.file('My Novel/Chapter.txt')!.async('string')).trim()).toMatch(/first|second/);
  });
});
