import type { JSONContent } from '@tiptap/core';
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

/** Fast count straight from a ProseMirror document (used while typing). */
export function countWordsInNode(node: { content: { size: number }; textBetween: (from: number, to: number, blockSep?: string, leafText?: string) => string }): number {
  return countWords(node.textBetween(0, node.content.size, '\n', '\n'));
}
