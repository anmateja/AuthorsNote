import type { JSONContent } from '@tiptap/core';

/**
 * Two drafts written to trap a matcher, using revisions that fool simple rules: repeated
 * lines, near-identical paragraphs, unrelated text in the same place, a full paraphrase.
 */
const p = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const h = (text: string): JSONContent => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] });
const hr: JSONContent = { type: 'horizontalRule' };
const table = (rows: string[][]): JSONContent => ({
  type: 'table',
  content: rows.map((row) => ({ type: 'tableRow', content: row.map((cell) => ({ type: 'tableCell', content: [p(cell)] })) })),
});

export const ferry1: JSONContent[] = [
  h('Chapter One'), // 0
  p('The ferry left Dunmore at six, as it had every morning for forty years, and Ines was the only passenger aboard.'), // 1
  p('The bell rang.'), // 2
  p('She counted the gulls following the wake and lost count somewhere past thirty, which annoyed her more than it should have.'), // 3
  p('The captain had a grey beard and a habit of whistling hymns off key whenever the water turned rough near the point.'), // 4
  p('The mate had a grey beard and a habit of whistling reels off key whenever the water turned calm near the harbour.'), // 5
  p('"Is it far?"'), // 6
  p('"No."'), // 7
  p('The bell rang.'), // 8
  hr, // 9
  p('Ines opened the letter again.'), // 10
  p('It was only four lines long.'), // 11
  p('She had read them so often that the paper had worn through at the fold.'), // 12
  p('Her brother had always written like that, as though ink were rationed and every word had to be paid for in advance.'), // 13
  p('He had left the island the year the cannery closed, and he had not once come back for a funeral or a wedding.'), // 14
  p('Anger had kept her warm for a long while afterwards, but lately it felt thin, like a coat bought for a smaller woman.'), // 15
  table([['Port', 'Hours'], ['Dunmore', 'Six'], ['Skerry', 'Nine']]), // 16
  p('The bell rang.'), // 17
  hr, // 18
  p('At the Skerry pier a boy was selling mackerel from a bucket, shouting a price nobody on the island would ever pay.'), // 19
  p('She bought two anyway, because she could not think what else to do with her hands.'), // 20
  p('"You came," said a voice behind her.'), // 21
  p('"No," she said, without turning round.'), // 22
  p('The tide was going out, and it took the whole of the harbour smell with it.'), // 23
  p('The tide was coming in, and it brought the whole of the harbour smell back up the slip.'), // 24
];

export const ferry2: JSONContent[] = [
  h('Chapter 1: The Ferry'), // 0
  p('The ferry left Dunmore at six, as it had every morning for forty years, and Ines was the only passenger aboard.'), // 1
  p('The bell rang.'), // 2
  p('Rain had got into the wheelhouse overnight and a smell of diesel and wet rope hung over the deck like a bad mood.'), // 3
  p('The captain had a grey beard and a habit of whistling hymns off key whenever the water turned rough near the point.'), // 4
  p('The mate had a red beard and a habit of whistling reels badly whenever the water turned calm near the harbour wall.'), // 5
  p('"Is it far?"'), // 6
  p('"No."'), // 7
  hr, // 8
  p('Ines opened the letter again. It was only four lines long. She had read them so often that the paper had worn through at the fold.'), // 9
  p('He had left the island the year the cannery closed, and he had not once come back for a funeral or a wedding.'), // 10
  p('Her brother had always written like that, as though ink were rationed and every word had to be paid for in advance.'), // 11
  p('For years her fury had been a kind of shelter, yet these days it no longer fitted, a jacket from some earlier life.'), // 12
  table([['Port', 'Hours'], ['Dunmore', 'Six'], ['Skerry', 'Ten']]), // 13
  p('The bell rang.'), // 14
  hr, // 15
  p('She bought two anyway, because she could not think what else to do with her hands.'), // 16
  p('"You came," said a voice behind her.'), // 17
  p('"No," she said, without turning round.'), // 18
  p('The tide was coming in, and it brought the whole of the harbour smell back up the slip.'), // 19
  p('On the pier a boy sold mackerel from a bucket, shouting a price that nobody on the island would ever pay him.'), // 20
];
