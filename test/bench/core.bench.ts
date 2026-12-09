// How long the work behind typing, saving and comparing takes on a novel (`npm run bench`).
// Compare results before and after a change. Timings aren't checked, as they vary by machine.
import { getSchema, type JSONContent } from '@tiptap/core';
import { bench, describe } from 'vitest';
import { alignDrafts } from '../../src/lib/align';
import { compareDocs } from '../../src/lib/compare';
import { baseExtensions } from '../../src/lib/extensions';
import { encodeSnapshot } from '../../src/lib/versions';
import { countWordsInJSON, countWordsInNode } from '../../src/lib/wordcount';

const WORDS = 100_000;
const SENTENCES = [
  'The lighthouse keeper did not look up when the stranger came in from the rain.',
  "She shook out her coat by the door and said nothing for a long time, which wasn't like her.",
  'Outside, the well-known bell at the harbour rang twice and then stopped altogether.',
  'He counted the steps to the top again, as he had every evening for forty years.',
  'Nobody in the village could say when the ferry had last come in on time.',
];

const paragraph = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });

/** A novel with no two paragraphs the same, as real ones mostly aren't, and a heading every so often. */
function novel(): JSONContent {
  const content: JSONContent[] = [];
  let words = 0;
  for (let i = 0; words < WORDS; i++) {
    if (i % 40 === 0) content.push({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: `Chapter ${i / 40 + 1}` }] });
    const text = `${SENTENCES[i % 5]} ${SENTENCES[(i * 3 + 1) % 5]} Paragraph ${i} ends here, more or less.`;
    content.push(paragraph(text));
    words += text.split(' ').length;
  }
  return { type: 'doc', content };
}

/** A second draft: about one paragraph in ten reworded, and a few removed. */
function revised(doc: JSONContent): JSONContent {
  const content = (doc.content ?? []).flatMap((block, i) => {
    if (block.type !== 'paragraph' || i % 10) return [block];
    if (i % 70 === 0) return [];
    return [paragraph(`${block.content?.[0].text} A sentence added in the second draft, number ${i}.`)];
  });
  return { ...doc, content };
}

const draft = novel();
const nextDraft = revised(draft);
const schema = getSchema(baseExtensions);
const node = schema.nodeFromJSON(draft);

describe('typing', () => {
  bench('count the words in a document', () => { countWordsInNode(node); });
});

describe('saving', () => {
  bench('editor document to JSON', () => { node.toJSON(); });
  bench('JSON to text for storage', () => { JSON.stringify(draft); });
  bench('read stored text back', () => { schema.nodeFromJSON(JSON.parse(JSON.stringify(draft))); });
  bench('compress a version', async () => { await encodeSnapshot('Novel', draft); }, { iterations: 5 });
});

describe('comparing drafts', () => {
  bench('count the words in stored JSON', () => { countWordsInJSON(draft); });
  bench('compare two versions', () => { compareDocs(draft, nextDraft); }, { iterations: 5 });
  bench('match passages for composing', () => { alignDrafts(draft.content ?? [], nextDraft.content ?? []); }, { iterations: 5 });
});
