import { describe, expect, it } from 'vitest';
import { countWords, countWordsInJSON, countWordsInNode, jsonToPlainText } from './wordcount';
import { htmlToJSON } from './extensions';
import { Schema } from '@tiptap/pm/model';
import { getSchema, type JSONContent } from '@tiptap/core';
import { baseExtensions } from './extensions';
import { ferry1, ferry2 } from '../../test/fixtures/ferry';
import longestNight from '../../test/fixtures/longest-night.json';

describe('countWords', () => {
  it.each([
    ['', 0],
    ['   ', 0],
    ['one', 1],
    ['one two  three', 3],
    ['line one\nline two', 4],
    ["don't", 1],
    ['don’t', 1],
    ['well-known', 1],
    ['word -- word', 2],
    ['...!?', 0],
    ['2026 was 50,000 words', 5],
    ['café naïve', 2],
  ])('%j has %i words', (text, expected) => {
    expect(countWords(text)).toBe(expected);
  });
});

describe('jsonToPlainText', () => {
  it('keeps words in separate paragraphs apart', () => {
    expect(countWords(jsonToPlainText(htmlToJSON('<p>end</p><p>start</p>')))).toBe(2);
  });

  it('treats a line break as a word break', () => {
    expect(countWords(jsonToPlainText(htmlToJSON('<p>one<br>two</p>')))).toBe(2);
  });
});

describe('countWordsInJSON', () => {
  it('counts headings, lists and tables', () => {
    const doc = htmlToJSON(`
      <h1>Title here</h1>
      <ul><li><p>one</p></li><li><p>two</p></li></ul>
      <table><tr><td><p>a</p></td><td><p>b</p></td></tr></table>`);
    expect(countWordsInJSON(doc)).toBe(6);
  });

  it('does not join words across formatting', () => {
    expect(countWordsInJSON(htmlToJSON('<p>a <strong>bold</strong> word</p>'))).toBe(3);
  });
});

describe('countWordsInNode', () => {
  it('agrees with countWordsInJSON (typing and importing must count the same)', () => {
    const schema = new Schema({
      nodes: { doc: { content: 'block+' }, paragraph: { group: 'block', content: 'text*' }, text: {} },
    });
    const node = schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('one two')]),
      schema.node('paragraph', null, [schema.text('three')]),
    ]);
    expect(countWordsInNode(node)).toBe(countWordsInJSON(node.toJSON()));
  });
});

describe('the two ways of counting a document', () => {
  const text = (words: string): JSONContent => ({ type: 'text', text: words });
  const para = (words: string): JSONContent => ({ type: 'paragraph', content: [text(words)] });
  const doc = (content: JSONContent[]): JSONContent => ({ type: 'doc', content });
  /** Every kind of block the editor has, each ending right against the next. */
  const everyBlock = doc([
    { type: 'heading', attrs: { level: 1 }, content: [text('heading words')] },
    para('paragraph'),
    { type: 'paragraph', content: [text('before'), { type: 'hardBreak' }, text('after')] },
    { type: 'blockquote', content: [para('quoted'), para('lines')] },
    { type: 'codeBlock', content: [text('code')] },
    { type: 'horizontalRule' },
    { type: 'bulletList', content: [{ type: 'listItem', content: [para('first')] }, { type: 'listItem', content: [para('second')] }] },
    { type: 'orderedList', content: [{ type: 'listItem', content: [para('third')] }] },
    { type: 'table', content: [{ type: 'tableRow', content: [
      { type: 'tableHeader', content: [para('head')] },
      { type: 'tableCell', content: [para('cell')] },
    ] }] },
    { type: 'chat', content: [
      { type: 'chatMessage', content: [text('hello')] },
      { type: 'chatMessage', content: [text('there')] },
    ] },
    para('end'),
  ]);

  const schema = getSchema(baseExtensions);

  it.each<[string, JSONContent]>([
    ['every kind of block', everyBlock],
    ['the Ferry draft 1', doc(ferry1)],
    ['the Ferry draft 2', doc(ferry2)],
    ['the Longest Night draft 1', doc(longestNight.draft1 as JSONContent[])],
    ['the Longest Night draft 2', doc(longestNight.draft2 as JSONContent[])],
  ])('agree on %s', (_name, json) => {
    expect(countWordsInJSON(json)).toBe(countWordsInNode(schema.nodeFromJSON(json)));
  });

  it.each<[string, JSONContent]>([
    ['every kind of block', everyBlock],
    ['the Longest Night draft 1', doc(longestNight.draft1 as JSONContent[])],
  ])('adding up the blocks matches counting the whole text of %s', (_name, json) => {
    const node = schema.nodeFromJSON(json);
    expect(countWordsInNode(node)).toBe(countWords(node.textBetween(0, node.content.size, '\n', '\n')));
  });

  it('count a block inside a document by itself too', () => {
    const block = schema.nodeFromJSON(para('three little words'));
    expect(countWordsInNode(block)).toBe(3);
  });

  it('count the expected words across every kind of block', () => {
    expect(countWordsInJSON(everyBlock)).toBe(16);
  });
});
