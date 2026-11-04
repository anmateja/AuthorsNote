import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { toBlob } from './exporters';
import { htmlToJSON, jsonToHTML } from './extensions';
import { importFile } from './importers';
import type { ExportFormat } from './exportFormats';
import type { WritingDoc } from './store';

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
    vi.resetModules();
    const { actions, getState } = await import('./store');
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
