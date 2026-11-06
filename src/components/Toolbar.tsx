import { useEditorState, type Editor } from '@tiptap/react';
import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { applyFanficFormat, describeFanfic } from '../lib/fanficFormat';

const FONTS = [
  { label: 'Default', value: '' },
  { label: 'Times New Roman', value: '"Times New Roman", serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Garamond', value: 'Garamond, "EB Garamond", serif' },
  { label: 'Arial', value: 'Arial, sans-serif' },
  { label: 'Verdana', value: 'Verdana, sans-serif' },
  { label: 'Courier New', value: '"Courier New", monospace' },
];

const SIZES = ['10', '11', '12', '14', '16', '18', '24', '30', '36'];

const HIGHLIGHTS = ['#fff59d', '#c8e6c9', '#bbdefb', '#f8bbd0', '#ffe0b2'];

function Btn({ onClick, active, disabled, title, children }: {
  onClick: () => void; active?: boolean; disabled?: boolean; title: string; children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`tb-btn${active ? ' active' : ''}`}
      onMouseDown={(e) => e.preventDefault()} // keep the editor selection
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}

const Sep = () => <span className="tb-sep" aria-hidden="true" />;

export function Toolbar({ editor, onNotice, onFind }: {
  editor: Editor;
  onNotice: (message: string) => void;
  onFind: () => void;
}) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const style = e.getAttributes('textStyle');
      return {
        block: e.isActive('heading', { level: 1 }) ? 'h1'
          : e.isActive('heading', { level: 2 }) ? 'h2'
          : e.isActive('heading', { level: 3 }) ? 'h3'
          : e.isActive('codeBlock') ? 'code' : 'p',
        font: (style.fontFamily as string | undefined) ?? '',
        size: ((style.fontSize as string | undefined) ?? '').replace(/px$/, ''),
        color: (style.color as string | undefined) ?? '#000000',
        bold: e.isActive('bold'),
        italic: e.isActive('italic'),
        underline: e.isActive('underline'),
        strike: e.isActive('strike'),
        highlight: e.isActive('highlight'),
        link: e.isActive('link'),
        left: e.isActive({ textAlign: 'left' }),
        center: e.isActive({ textAlign: 'center' }),
        right: e.isActive({ textAlign: 'right' }),
        justify: e.isActive({ textAlign: 'justify' }),
        bulletList: e.isActive('bulletList'),
        orderedList: e.isActive('orderedList'),
        blockquote: e.isActive('blockquote'),
        inTable: e.isActive('table'),
        canUndo: e.can().undo(),
        canRedo: e.can().redo(),
      };
    },
  });

  const chain = () => editor.chain().focus();

  const setBlock = (v: string) => {
    if (v === 'p') chain().setParagraph().run();
    else if (v === 'code') chain().toggleCodeBlock().run();
    else chain().setHeading({ level: Number(v[1]) as 1 | 2 | 3 }).run();
  };

  const setLink = () => {
    const prev = editor.getAttributes('link').href as string | undefined;
    const url = window.prompt('Link URL (leave empty to remove)', prev ?? 'https://');
    if (url === null) return;
    if (!url.trim()) chain().extendMarkRange('link').unsetLink().run();
    else chain().extendMarkRange('link').setLink({ href: url.trim() }).run();
  };

  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <Btn title="Undo (Ctrl+Z)" onClick={() => chain().undo().run()} disabled={!s.canUndo}><Icon name="undo" /></Btn>
      <Btn title="Redo (Ctrl+Y)" onClick={() => chain().redo().run()} disabled={!s.canRedo}><Icon name="redo" /></Btn>
      <Btn title="Print" onClick={() => window.print()}><Icon name="print" /></Btn>
      <Btn title="Find and replace (Ctrl+F)" onClick={onFind}><Icon name="search" /></Btn>
      <Sep />
      <select className="tb-select" value={s.block} onChange={(e) => setBlock(e.target.value)} aria-label="Text style">
        <option value="p">Normal text</option>
        <option value="h1">Title / Heading 1</option>
        <option value="h2">Heading 2</option>
        <option value="h3">Heading 3</option>
        <option value="code">Code</option>
      </select>
      <select
        className="tb-select"
        value={FONTS.some((f) => f.value === s.font) ? s.font : ''}
        onChange={(e) => (e.target.value ? chain().setFontFamily(e.target.value).run() : chain().unsetFontFamily().run())}
        aria-label="Font"
      >
        {FONTS.map((f) => <option key={f.label} value={f.value}>{f.label}</option>)}
      </select>
      <select
        className="tb-select narrow"
        value={SIZES.includes(s.size) ? s.size : ''}
        onChange={(e) => (e.target.value ? chain().setFontSize(`${e.target.value}px`).run() : chain().unsetFontSize().run())}
        aria-label="Font size"
      >
        <option value="">Size</option>
        {SIZES.map((v) => <option key={v} value={v}>{v}</option>)}
      </select>
      <Sep />
      <Btn title="Bold (Ctrl+B)" active={s.bold} onClick={() => chain().toggleBold().run()}><b>B</b></Btn>
      <Btn title="Italic (Ctrl+I)" active={s.italic} onClick={() => chain().toggleItalic().run()}><i>I</i></Btn>
      <Btn title="Underline (Ctrl+U)" active={s.underline} onClick={() => chain().toggleUnderline().run()}><u>U</u></Btn>
      <Btn title="Strikethrough" active={s.strike} onClick={() => chain().toggleStrike().run()}><s>S</s></Btn>
      <label className="tb-color" title="Text color">
        <span style={{ borderBottomColor: s.color }}>A</span>
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#000000'} onChange={(e) => chain().setColor(e.target.value).run()} />
      </label>
      <div className="tb-highlights" role="group" aria-label="Highlight">
        {HIGHLIGHTS.map((c) => (
          <button
            key={c} type="button" className="tb-swatch" style={{ background: c }} title={`Highlight ${c}`}
            aria-label={`Highlight ${c}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => chain().toggleHighlight({ color: c }).run()}
          />
        ))}
      </div>
      <Btn title="Link" active={s.link} onClick={setLink}><Icon name="link" /></Btn>
      <Btn title="Clear formatting" onClick={() => chain().unsetAllMarks().clearNodes().run()}><Icon name="clear" /></Btn>
      <Btn
        title="Fanfiction format: no indents, one blank line between paragraphs"
        onClick={() => {
          onNotice(describeFanfic(applyFanficFormat(editor)));
          editor.commands.focus();
        }}
      >
        <Icon name="fanfic" /> <span className="tb-label">Fanfic format</span>
      </Btn>
      <Sep />
      <Btn title="Align left" active={s.left} onClick={() => chain().setTextAlign('left').run()}><Icon name="alignLeft" /></Btn>
      <Btn title="Align center" active={s.center} onClick={() => chain().setTextAlign('center').run()}><Icon name="alignCenter" /></Btn>
      <Btn title="Align right" active={s.right} onClick={() => chain().setTextAlign('right').run()}><Icon name="alignRight" /></Btn>
      <Btn title="Justify" active={s.justify} onClick={() => chain().setTextAlign('justify').run()}><Icon name="alignJustify" /></Btn>
      <Sep />
      <Btn title="Bulleted list" active={s.bulletList} onClick={() => chain().toggleBulletList().run()}><Icon name="bulletList" /></Btn>
      <Btn title="Numbered list" active={s.orderedList} onClick={() => chain().toggleOrderedList().run()}><Icon name="orderedList" /></Btn>
      <Btn title="Quote" active={s.blockquote} onClick={() => chain().toggleBlockquote().run()}><Icon name="quote" /></Btn>
      <Btn title="Divider / scene break" onClick={() => chain().setHorizontalRule().run()}><Icon name="hr" /></Btn>
      <Btn title="Insert table" onClick={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><Icon name="table" /></Btn>
      {s.inTable && (
        <span className="tb-table-ops">
          <button type="button" onClick={() => chain().addRowAfter().run()}>+ Row</button>
          <button type="button" onClick={() => chain().addColumnAfter().run()}>+ Col</button>
          <button type="button" onClick={() => chain().deleteRow().run()}>− Row</button>
          <button type="button" onClick={() => chain().deleteColumn().run()}>− Col</button>
          <button type="button" onClick={() => chain().deleteTable().run()}>Delete table</button>
        </span>
      )}
    </div>
  );
}
