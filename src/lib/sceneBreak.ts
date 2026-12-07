import type { JSONContent } from '@tiptap/core';

/** The start of the document, a heading, or a scene break: a divider or a centred line like "#". */
export const isBreak = (block?: JSONContent) => !block || block.type === 'heading' || block.type === 'horizontalRule'
  || (block.type === 'paragraph' && block.attrs?.textAlign === 'center');
