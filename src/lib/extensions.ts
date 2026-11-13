import StarterKit from '@tiptap/starter-kit';
import Document from '@tiptap/extension-document';
import { Plugin } from '@tiptap/pm/state';
import { formatAttributes } from './docFormats';
import { Chat, ChatMessage } from './chat';
import { TextStyle, Color, FontFamily, FontSize } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import { TableKit } from '@tiptap/extension-table';
import { generateHTML, generateJSON, type JSONContent } from '@tiptap/core';

/**
 * The document node, plus the format chosen for it (see docFormats.ts): its
 * name, and for a custom format, a copy of its settings. The format is saved
 * with the content and changed in the same undo history, and the editor shows
 * it as data-format (and CSS variables), which styles.css lays out.
 */
const FormattedDocument = Document.extend({
  addAttributes() {
    return { format: { default: null, rendered: false }, customFormat: { default: null, rendered: false } };
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        attributes: (state) => formatAttributes(state.doc),
      },
    })];
  },
});

/** Extensions shared by the editor, the importers (HTML → JSON) and the HTML exporter. */
export const baseExtensions = [
  StarterKit.configure({
    document: false,
    link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
  }),
  FormattedDocument,
  TextStyle,
  Color,
  FontFamily,
  FontSize,
  Highlight.configure({ multicolor: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  TableKit.configure({ table: { resizable: false } }),
  Chat,
  ChatMessage,
];

export const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };

export const htmlToJSON = (html: string): JSONContent => generateJSON(html, baseExtensions);
export const jsonToHTML = (json: JSONContent): string => generateHTML(json, baseExtensions);
