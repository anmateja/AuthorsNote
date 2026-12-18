import { Node, type Editor, type JSONContent } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { DOMSerializer, Fragment, type DOMOutputSpec, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { KEEP_CREDIT_META } from './credit';

/**
 * Text message conversations: a chat block holding messages, each one real text
 * in the document, so it counts towards the word goal and works with find and
 * replace, spellcheck and undo. Who sent a message, and when, are labels on it,
 * which aren't counted as words.
 *
 * The HTML is the same in the editor and in exports, and uses only class names,
 * because AO3 removes inline styles. AO3_WORK_SKIN styles those classes into
 * bubbles. Without it, a message still reads "Mara: hi (9:41 PM)".
 */

export interface ChatMessageData {
  sender: string;
  text: string;
  time: string;
}

export interface ChatData {
  /** Shown at the top, like the contact or group name on a phone. Optional. */
  title: string;
  /** Whose phone it is: their messages sit on the right. Empty puts everyone on the left. */
  owner: string;
  messages: ChatMessageData[];
}

const label = (el: HTMLElement, selector: string) => {
  const found = el.querySelector(selector);
  if (!found) return '';
  const copy = found.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.chat-hide').forEach((h) => h.remove());
  return copy.textContent?.trim() ?? '';
};

const hide = (text: string): DOMOutputSpec => ['span', { class: 'chat-hide' }, text];

/** One message's HTML: the sender and time are labels around the text. */
function messageSpec(attrs: Record<string, unknown>): DOMOutputSpec {
  const sender = String(attrs.sender ?? '');
  const time = String(attrs.time ?? '');
  return ['p', { class: `chat-msg ${attrs.sent ? 'chat-sent' : 'chat-received'}` },
    ...(sender ? [['span', { class: 'chat-sender' }, sender, hide(': ')]] : []),
    ['span', { class: 'chat-text' }, 0],
    ...(time ? [['span', { class: 'chat-time' }, hide(' ('), time, hide(')')]] : []),
  ] as DOMOutputSpec;
}

function chatSpec(attrs: Record<string, unknown>): DOMOutputSpec {
  const title = String(attrs.title ?? '');
  return ['div', { class: 'chat' },
    ...(title ? [['p', { class: 'chat-title' }, title]] : []),
    ['div', { class: 'chat-messages' }, 0],
  ] as DOMOutputSpec;
}

/** Fired on the editor when a chat's sender, time or title is clicked; `detail` is the chat's position. */
export const CHAT_EDIT_EVENT = 'authorsnote:chat-edit';

/** In the editor the labels can't be typed into: clicking one opens the chat form instead. */
function labelledView(spec: DOMOutputSpec, chatPos: () => number | undefined) {
  const { dom, contentDOM } = DOMSerializer.renderSpec(document, spec);
  for (const el of (dom as HTMLElement).querySelectorAll('.chat-sender, .chat-time, .chat-title')) {
    el.setAttribute('contenteditable', 'false');
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const pos = chatPos();
      if (pos !== undefined) dom.dispatchEvent(new CustomEvent(CHAT_EDIT_EVENT, { bubbles: true, detail: pos }));
    });
  }
  return { dom, contentDOM };
}

export const ChatMessage = Node.create({
  name: 'chatMessage',
  content: 'inline*',
  defining: true,

  addAttributes() {
    return {
      sender: { default: '', rendered: false },
      time: { default: '', rendered: false },
      sent: { default: false, rendered: false },
    };
  },

  parseHTML() {
    return [{
      tag: 'p.chat-msg',
      priority: 100, // ahead of the ordinary paragraph rule, which would take any <p>
      contentElement: '.chat-text',
      getAttrs: (el) => ({
        sender: label(el, '.chat-sender'),
        time: label(el, '.chat-time'),
        sent: el.classList.contains('chat-sent'),
      }),
    }];
  },

  renderHTML: ({ node }) => messageSpec(node.attrs),

  addNodeView() {
    return ({ node, getPos, editor }) => labelledView(messageSpec(node.attrs), () => {
      const pos = getPos();
      if (pos === undefined) return undefined;
      const $pos = editor.state.doc.resolve(pos);
      return $pos.before($pos.depth);
    });
  },

  addKeyboardShortcuts() {
    // Browsers don't move Home and End properly inside a bubble, so the editor does
    // it: to the start or end of the message, with Shift to select.
    const jump = (toEnd: boolean, extend: boolean) => this.editor.commands.command(({ state, tr, dispatch }) => {
      const { $head, anchor } = state.selection;
      if ($head.parent.type.name !== 'chatMessage') return false;
      const to = toEnd ? $head.end() : $head.start();
      if (dispatch) tr.setSelection(TextSelection.create(tr.doc, extend ? anchor : to, to)).scrollIntoView();
      return true;
    });
    // Up and Down at a bubble's first or last line go straight to the next message
    // (or out of the chat), which browsers otherwise take two presses to do.
    const step = (dir: 1 | -1) => {
      const { view, state } = this.editor;
      const { $head, empty } = state.selection;
      if (!empty || $head.parent.type.name !== 'chatMessage' || !view.endOfTextblock(dir > 0 ? 'down' : 'up')) return false;
      const target = Selection.near(state.doc.resolve(dir > 0 ? $head.after() : $head.before()), dir);
      view.dispatch(state.tr.setSelection(target).scrollIntoView());
      return true;
    };
    return {
      ArrowDown: () => step(1),
      ArrowUp: () => step(-1),
      Home: () => jump(false, false),
      End: () => jump(true, false),
      'Shift-Home': () => jump(false, true),
      'Shift-End': () => jump(true, true),
      // A new message from the same sender, or, on an empty last message, leave the chat.
      Enter: () => this.editor.commands.command(({ state, tr, dispatch }) => {
        const { $from, empty } = state.selection;
        if ($from.parent.type.name !== 'chatMessage') return false;
        const chat = $from.node(-1);
        const isLast = $from.index(-1) === chat.childCount - 1;
        if (empty && isLast && $from.parent.content.size === 0 && chat.childCount > 1) {
          if (dispatch) {
            const after = $from.after(-1);
            tr.delete($from.before(), $from.after());
            const at = tr.mapping.map(after);
            tr.insert(at, state.schema.nodes.paragraph.create());
            tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView();
          }
          return true;
        }
        if (dispatch) {
          if (!empty) tr.deleteSelection();
          tr.split(tr.mapping.map($from.pos), 1, [{ type: $from.parent.type, attrs: $from.parent.attrs }]).scrollIntoView();
        }
        return true;
      }),
    };
  },
});

export const Chat = Node.create({
  name: 'chat',
  group: 'block',
  content: 'chatMessage+',
  defining: true,
  isolating: true,

  addAttributes() {
    return { title: { default: '', rendered: false } };
  },

  parseHTML() {
    return [{
      tag: 'div.chat',
      contentElement: (el) => (el.querySelector('.chat-messages') as HTMLElement) ?? el,
      getAttrs: (el) => ({ title: el.querySelector('.chat-title')?.textContent?.trim() ?? '' }),
    }];
  },

  renderHTML: ({ node }) => chatSpec(node.attrs),

  addNodeView() {
    return ({ node, getPos }) => labelledView(chatSpec(node.attrs), () => getPos());
  },
});

// ---------- reading and building chats ----------

/** A message's text, with line breaks as newlines. */
const messageText = (message: PMNode) => message.textBetween(0, message.content.size, undefined, '\n');

/** What's in a chat block, for the form. */
export function readChat(chat: PMNode): ChatData {
  const messages: ChatMessageData[] = [];
  let owner = '';
  chat.forEach((m) => {
    messages.push({ sender: m.attrs.sender, text: messageText(m), time: m.attrs.time });
    if (m.attrs.sent && !owner) owner = m.attrs.sender;
  });
  return { title: chat.attrs.title, owner, messages };
}

/**
 * The messages in some plain text: one per line, and "Name: text" sets the
 * sender. Blank lines are skipped.
 */
export function messagesFromText(text: string): ChatMessageData[] {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const named = /^([^:\n]{1,40}?):\s+(.+)$/.exec(line);
    return named && !/^https?$/i.test(named[1])
      ? { sender: named[1].trim(), text: named[2], time: '' }
      : { sender: '', text: line, time: '' };
  });
}

/** The messages that will be kept: those with some text. */
export const keptMessages = (data: ChatData) => data.messages.filter((m) => m.text.trim());

/**
 * Builds a chat block. `originals` are the messages' existing contents, by
 * index: a message whose text hasn't changed keeps its own, so italics and
 * other formatting typed in the editor survive the form.
 */
export function buildChat(schema: Schema, data: ChatData, originals: (Fragment | null)[] = []): PMNode {
  const owner = data.owner.trim();
  const messages = data.messages.flatMap((m, i) => {
    if (!m.text.trim()) return [];
    const original = originals[i];
    const sameText = original && original.textBetween(0, original.size, undefined, '\n') === m.text;
    const content = sameText ? original : Fragment.fromArray(m.text.split('\n').flatMap((line, j) => [
      ...(j ? [schema.nodes.hardBreak.create()] : []),
      ...(line ? [schema.text(line)] : []),
    ]));
    const sender = m.sender.trim();
    return [schema.nodes.chatMessage.create({ sender, time: m.time.trim(), sent: !!owner && sender === owner }, content)];
  });
  return schema.nodes.chat.create({ title: data.title.trim() }, messages);
}

/** Where the form's result goes: an existing chat, a stretch of paragraphs to turn into one, or a new spot. */
export type ChatTarget =
  | { kind: 'edit'; pos: number }
  | { kind: 'convert'; from: number; to: number }
  | { kind: 'insert'; pos: number };

export interface ChatRequest {
  target: ChatTarget;
  initial: ChatData;
  /** The existing messages' contents, for buildChat. */
  originals: (Fragment | null)[];
}

const blankChat = (): ChatData => ({ title: '', owner: '', messages: [{ sender: '', text: '', time: '' }] });

/** The chat at `pos`, ready for the form. */
export function editRequest(editor: Editor, pos: number): ChatRequest | null {
  const chat = editor.state.doc.nodeAt(pos);
  if (chat?.type.name !== 'chat') return null;
  const originals: Fragment[] = [];
  chat.forEach((m) => originals.push(m.content));
  return { target: { kind: 'edit', pos }, initial: readChat(chat), originals };
}

/**
 * What the toolbar's chat button should open, from the selection: the chat the
 * cursor is in; selected paragraphs, to become one; or a new chat at the cursor.
 */
export function chatRequest(editor: Editor): ChatRequest {
  const { doc, selection } = editor.state;
  const { $from, $to, empty } = selection;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'chat') return editRequest(editor, $from.before(d))!;
  }
  // A cursor between blocks has nowhere better to go. Select All also sits
  // outside the blocks, at the very start and end, so it's handled below.
  if (empty && $from.depth === 0) return { target: { kind: 'insert', pos: $from.pos }, initial: blankChat(), originals: [] };

  const from = $from.depth ? $from.before(1) : $from.pos;
  const to = $to.depth ? $to.after(1) : $to.pos;
  let allParagraphs = true;
  doc.nodesBetween(from, to, (node, pos) => {
    if (pos >= from && node.type.name !== 'paragraph' && doc.resolve(pos).depth === 0) allParagraphs = false;
    return false;
  });
  if (!empty) {
    // Whole paragraphs are replaced, so the form starts with all of their text, not just what's selected.
    const messages = messagesFromText(allParagraphs
      ? doc.textBetween(from, to, '\n', '\n')
      : doc.textBetween(selection.from, selection.to, '\n', '\n'));
    const initial = { ...blankChat(), messages: messages.length ? messages : blankChat().messages };
    const named = [...new Set(messages.map((m) => m.sender).filter(Boolean))];
    if (named.length) initial.owner = named[0];
    return allParagraphs
      ? { target: { kind: 'convert', from, to }, initial, originals: [] }
      : { target: { kind: 'insert', pos: to }, initial, originals: [] };
  }
  const block = $from.node(1);
  if (block.type.name === 'paragraph' && block.content.size === 0) {
    return { target: { kind: 'convert', from, to }, initial: blankChat(), originals: [] };
  }
  return { target: { kind: 'insert', pos: to }, initial: blankChat(), originals: [] };
}

/**
 * Puts the form's chat into the document as one undo step, and returns the
 * chat's position. New and edited messages count as writing, and removed ones
 * come off today's count, as with any edit.
 *
 * Turning existing text into a chat is done in two parts, so the names don't
 * cost anything. First the text becomes a chat exactly as the form first showed
 * it, keeping its credit: "Reiya: hi" was 2 words and is now 1, but "Reiya" was
 * already counted when it was typed. Then whatever was changed in the form is
 * applied as an ordinary edit, so new words count in full. Both parts are one
 * undo step.
 */
export function saveChat(editor: Editor, request: ChatRequest, data: ChatData): number {
  const { schema } = editor.state;
  const { target } = request;
  const replace = (tr: Transaction, from: number, to: number, chat: PMNode) => {
    tr.replaceWith(from, to, chat);
    tr.setSelection(TextSelection.create(tr.doc, from + chat.nodeSize - 2)).scrollIntoView(); // end of the last message
    return tr;
  };

  let at: number;
  let originals = request.originals;
  if (target.kind === 'convert' && keptMessages(request.initial).length) {
    // Part one: the text as it was, now a chat.
    const asWritten = buildChat(schema, request.initial);
    const first = replace(editor.state.tr, target.from, target.to, asWritten).setMeta(KEEP_CREDIT_META, true);
    editor.view.dispatch(closeHistory(first));
    at = target.from;
    originals = [];
    asWritten.forEach((m) => originals.push(m.content));
    // Part two: the form's changes, joined to the same undo step.
    const chat = buildChat(schema, data, originals);
    if (!chat.eq(asWritten)) {
      editor.view.dispatch(replace(editor.state.tr, at, at + asWritten.nodeSize, chat).setMeta('appendedTransaction', first));
    }
  } else {
    const chat = buildChat(schema, data, originals);
    const tr = editor.state.tr;
    if (target.kind === 'edit') {
      replace(tr, target.pos, target.pos + editor.state.doc.nodeAt(target.pos)!.nodeSize, chat);
      at = target.pos;
    } else if (target.kind === 'convert') {
      replace(tr, target.from, target.to, chat); // an empty paragraph, with no words to keep
      at = target.from;
    } else {
      tr.insert(target.pos, chat);
      tr.setSelection(TextSelection.create(tr.doc, target.pos + chat.nodeSize - 2)).scrollIntoView();
      at = target.pos;
    }
    editor.view.dispatch(closeHistory(tr));
  }
  editor.view.dispatch(closeHistory(editor.state.tr));
  editor.commands.focus();
  return at;
}

/** Removes the chat at `pos`, as one undo step. */
export function deleteChat(editor: Editor, pos: number) {
  const chat = editor.state.doc.nodeAt(pos);
  if (chat?.type.name !== 'chat') return;
  editor.view.dispatch(closeHistory(editor.state.tr.delete(pos, pos + chat.nodeSize)));
  editor.view.dispatch(closeHistory(editor.state.tr));
  editor.commands.focus();
}

// ---------- exports ----------

/** One message as a line of text: "Mara: hi (9:41 PM)". */
export const messageLine = (m: ChatMessageData) =>
  `${m.sender ? `${m.sender}: ` : ''}${m.text}${m.time ? ` (${m.time})` : ''}`;

/** A chat block in editor JSON, as data. */
export function chatFromJSON(node: JSONContent): ChatData {
  const textOf = (n: JSONContent): string =>
    n.type === 'text' ? n.text ?? '' : n.type === 'hardBreak' ? '\n' : (n.content ?? []).map(textOf).join('');
  const messages = (node.content ?? []).map((m) => ({
    sender: String(m.attrs?.sender ?? ''), text: textOf(m), time: String(m.attrs?.time ?? ''),
  }));
  const owner = (node.content ?? []).find((m) => m.attrs?.sent)?.attrs?.sender ?? '';
  return { title: String(node.attrs?.title ?? ''), owner, messages };
}

/**
 * CSS for an AO3 work skin. AO3 strips inline styles from chapter text, so the
 * look comes from these classes. Create a work skin once, paste this in, and
 * choose the skin when posting a work.
 */
export const AO3_WORK_SKIN = `/* Text message conversations, from AuthorsNote */
.chat { max-width: 26em; margin: 1.5em auto; padding: 0.75em 0.9em; border: 1px solid #d9d9de; border-radius: 1.2em; background: #f7f7f9; font-family: -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; font-size: 0.95em; line-height: 1.35; }
.chat-title { margin: 0 0 0.6em; text-align: center; font-size: 0.85em; font-weight: bold; color: #666; }
.chat-messages { margin: 0; }
.chat-msg { margin: 0.25em 0; text-align: left; text-indent: 0; }
.chat-sent { text-align: right; }
.chat-sender { display: block; margin: 0.4em 0.9em 0.1em; font-size: 0.75em; color: #777; }
.chat-sent .chat-sender { display: none; }
.chat-text { display: inline-block; max-width: 78%; padding: 0.45em 0.8em; border-radius: 1.1em; background: #e6e6eb; color: #111; text-align: left; }
.chat-sent .chat-text { background: #a949d6; color: #fff; }
.chat-time { display: block; margin: 0.1em 0.9em 0; font-size: 0.7em; color: #888; }
.chat-hide { display: none; }
`;
