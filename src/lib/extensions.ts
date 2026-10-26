import StarterKit from '@tiptap/starter-kit';
import { TextStyle, Color, FontFamily, FontSize } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import { TableKit } from '@tiptap/extension-table';
import { generateHTML, generateJSON, type JSONContent } from '@tiptap/core';

/** Extensions shared by the editor, the importers (HTML → JSON) and the HTML exporter. */
export const baseExtensions = [
  StarterKit.configure({
    link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
  }),
  TextStyle,
  Color,
  FontFamily,
  FontSize,
  Highlight.configure({ multicolor: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  TableKit.configure({ table: { resizable: false } }),
];

export const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };

export const htmlToJSON = (html: string): JSONContent => generateJSON(html, baseExtensions);
export const jsonToHTML = (json: JSONContent): string => generateHTML(json, baseExtensions);
