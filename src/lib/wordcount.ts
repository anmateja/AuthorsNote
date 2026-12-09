import type { JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { countWords } from '../../electron/words.mjs';

export { countWords };

const BLOCK_TYPES = new Set([
  'paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'bulletList', 'orderedList',
  'table', 'tableRow', 'tableCell', 'tableHeader', 'horizontalRule', 'chat', 'chatMessage',
]);

/** Flattens editor JSON into plain text, with a newline after every block. */
export function jsonToPlainText(node: JSONContent): string {
  const parts: string[] = [];
  const walk = (n: JSONContent) => {
    if (n.type === 'text') parts.push(n.text ?? '');
    else if (n.type === 'hardBreak') parts.push('\n');
    else {
      n.content?.forEach(walk);
      if (n.type && BLOCK_TYPES.has(n.type)) parts.push('\n');
    }
  };
  walk(node);
  return parts.join('');
}

export function countWordsInJSON(doc: JSONContent): number {
  return countWords(jsonToPlainText(doc));
}

const countInText = (node: PMNode) => countWords(node.textBetween(0, node.content.size, '\n', '\n'));

/** Words in each top-level block seen so far. It holds them weakly, so blocks no longer in use can go. */
const blockCounts = new WeakMap<PMNode, number>();

/**
 * Fast count straight from a ProseMirror document, as this runs on every keystroke.
 * An edit makes new nodes only for what it changed and shares the rest with the old
 * document, so only the blocks it touched are counted again. A word can't cross from
 * one top-level block to the next, so adding up the blocks gives the same answer.
 */
export function countWordsInNode(node: PMNode): number {
  if (node.inlineContent) return countInText(node);
  let total = 0;
  node.forEach((block) => {
    let words = blockCounts.get(block);
    if (words === undefined) {
      words = countInText(block);
      blockCounts.set(block, words);
    }
    total += words;
  });
  return total;
}
