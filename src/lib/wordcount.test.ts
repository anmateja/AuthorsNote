import { describe, expect, it } from 'vitest';
import { countWords, countWordsInJSON, countWordsInNode, jsonToPlainText } from './wordcount';
import { htmlToJSON } from './extensions';
import { Schema } from '@tiptap/pm/model';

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
