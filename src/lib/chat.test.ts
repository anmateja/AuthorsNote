import { Editor } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AO3_WORK_SKIN, buildChat, chatFromJSON, chatRequest, deleteChat, editRequest, messageLine, messagesFromText, readChat, saveChat,
  type ChatData,
} from './chat';
import { CreditTracker } from './credit';
import { applyDocFormat } from './docFormats';
import { baseExtensions, htmlToJSON, jsonToHTML } from './extensions';
import { findMatches } from './findReplace';
import { countWordsInJSON, countWordsInNode } from './wordcount';

const editors: Editor[] = [];
afterEach(() => { editors.splice(0).forEach((e) => e.destroy()); });

function setup(html: string) {
  const editor = new Editor({ extensions: baseExtensions, content: html });
  editors.push(editor);
  return editor;
}

const chatData = (overrides: Partial<ChatData> = {}): ChatData => ({
  title: 'Reiya',
  owner: 'Mara',
  messages: [
    { sender: 'Reiya', text: 'are you coming back?', time: '11:52 PM' },
    { sender: 'Mara', text: "I don't know", time: '' },
  ],
  ...overrides,
});

/** Each top-level block, as `type:text`. */
const blocks = (e: Editor) => {
  const out: string[] = [];
  e.state.doc.forEach((n) => out.push(`${n.type.name}:${n.textContent}`));
  return out;
};

const firstChat = (e: Editor) => {
  let pos = -1;
  e.state.doc.forEach((n, p) => { if (pos < 0 && n.type.name === 'chat') pos = p; });
  return pos;
};

/** Tracks today's credit the way the Write page does. */
function trackCredit(e: Editor) {
  const tracker = new CreditTracker(e.state);
  const credit = { total: 0 };
  e.on('transaction', ({ transaction }) => {
    if (transaction.docChanged) credit.total += tracker.apply(transaction, e.state, 100);
  });
  return credit;
}

describe('messagesFromText', () => {
  it('makes one message per line, with "Name:" as the sender', () => {
    expect(messagesFromText('Reiya: are you there?\nMara: yes\njust a line')).toEqual([
      { sender: 'Reiya', text: 'are you there?', time: '' },
      { sender: 'Mara', text: 'yes', time: '' },
      { sender: '', text: 'just a line', time: '' },
    ]);
  });

  it('skips blank lines and trims spaces', () => {
    expect(messagesFromText('\n  Mara:   hi  \n\n')).toEqual([{ sender: 'Mara', text: 'hi', time: '' }]);
  });

  it("doesn't take a link or a long sentence for a name", () => {
    expect(messagesFromText('https://example.com')[0].sender).toBe('');
    expect(messagesFromText('This sentence is far too long to be anyone\'s name: really')[0].sender).toBe('');
    expect(messagesFromText('Note: the colon comes later: here')[0]).toEqual({ sender: 'Note', text: 'the colon comes later: here', time: '' });
  });
});

describe('the chat block', () => {
  it('puts the phone owner\'s messages on the right', () => {
    const e = setup('');
    const chat = buildChat(e.schema, chatData());
    expect(readChat(chat)).toEqual(chatData());
    expect(chat.child(0).attrs.sent).toBe(false);
    expect(chat.child(1).attrs.sent).toBe(true);
  });

  it('with no owner, everyone is on the left', () => {
    const chat = buildChat(setup('').schema, chatData({ owner: '' }));
    expect([chat.child(0).attrs.sent, chat.child(1).attrs.sent]).toEqual([false, false]);
  });

  it('drops empty messages, and keeps line breaks inside one', () => {
    const chat = buildChat(setup('').schema, chatData({
      messages: [{ sender: 'A', text: '   ', time: '' }, { sender: 'B', text: 'one\ntwo', time: '' }],
    }));
    expect(chat.childCount).toBe(1);
    expect(chat.child(0).child(1).type.name).toBe('hardBreak');
    expect(readChat(chat).messages[0].text).toBe('one\ntwo');
  });

  it('keeps formatting in a message whose text the form didn\'t change', () => {
    const e = setup('');
    const italic = Fragment.from(e.schema.text('soft', [e.schema.marks.italic.create()]));
    const chat = buildChat(e.schema, chatData({ messages: [{ sender: 'A', text: 'soft', time: '' }, { sender: 'B', text: 'new', time: '' }] }), [italic, italic]);
    expect(chat.child(0).firstChild!.marks.map((m) => m.type.name)).toEqual(['italic']);
    expect(chat.child(1).firstChild!.marks).toEqual([]);
  });

  it('round-trips through HTML, as in exports and pasting', () => {
    const e = setup('');
    const json = { type: 'doc', content: [buildChat(e.schema, chatData()).toJSON()] };
    const html = jsonToHTML(json);
    expect(html).toContain('<p class="chat-title">Reiya</p>');
    expect(html).toContain('<p class="chat-msg chat-sent"><span class="chat-sender">Mara<span class="chat-hide">: </span></span><span class="chat-text">I don\'t know</span></p>');
    expect(html).not.toContain('style=');
    expect(chatFromJSON(htmlToJSON(html).content![0])).toEqual(chatData());
  });

  it('reads as "Name: message (time)" without styles', () => {
    const el = document.createElement('div');
    el.innerHTML = jsonToHTML({ type: 'doc', content: [buildChat(setup('').schema, chatData()).toJSON()] });
    const lines = [...el.querySelectorAll('p')].map((p) => p.textContent);
    expect(lines).toEqual(['Reiya', 'Reiya: are you coming back? (11:52 PM)', "Mara: I don't know"]);
    expect(messageLine(chatData().messages[0])).toBe('Reiya: are you coming back? (11:52 PM)');
  });

  it('counts the messages as words, but not the names, times or title', () => {
    const e = setup('');
    const json = { type: 'doc', content: [buildChat(e.schema, chatData()).toJSON()] };
    expect(countWordsInJSON(json)).toBe(7); // are you coming back + I don't know
    e.commands.setContent(json);
    expect(countWordsInNode(e.state.doc)).toBe(7);
  });

  it('find and replace sees the messages', () => {
    const e = setup('');
    e.commands.setContent({ type: 'doc', content: [buildChat(e.schema, chatData()).toJSON()] });
    expect(findMatches(e.state.doc, 'coming', { wholeWord: true, matchCase: false })).toHaveLength(1);
  });

  it('formats leave chats alone', () => {
    const e = setup('<p>One</p>');
    saveChat(e, chatRequest(e), chatData());
    const before = JSON.stringify(e.getJSON().content!.find((n) => n.type === 'chat'));
    applyDocFormat(e, 'manuscript');
    expect(JSON.stringify(e.getJSON().content!.find((n) => n.type === 'chat'))).toBe(before);
  });
});

describe('what the chat button opens', () => {
  it('a new chat, after the paragraph the cursor is in', () => {
    const e = setup('<p>Before</p><p>After</p>');
    e.commands.setTextSelection(3);
    const request = chatRequest(e);
    expect(request.target).toEqual({ kind: 'insert', pos: 8 });
    expect(request.initial.messages).toEqual([{ sender: '', text: '', time: '' }]);
  });

  it('a new chat in place of an empty paragraph', () => {
    const e = setup('<p>Before</p><p></p>');
    e.commands.setTextSelection(9);
    expect(chatRequest(e).target).toEqual({ kind: 'convert', from: 8, to: 10 });
  });

  it('selected paragraphs, to become a chat, with every word of them', () => {
    const e = setup('<p>Intro</p><p>Reiya: are you there?</p><p>Mara: yes</p><p>After</p>');
    e.commands.setTextSelection({ from: 12, to: 33 }); // from inside the first message to inside the second
    const request = chatRequest(e);
    expect(request.target).toEqual({ kind: 'convert', from: 7, to: 41 });
    expect(request.initial.messages.map((m) => m.text)).toEqual(['are you there?', 'yes']);
    expect(request.initial.owner).toBe('Reiya');
  });

  it('everything, after Select All', () => {
    const e = setup('<p>Reiya: hi</p><p>Mara: hey</p>');
    e.commands.selectAll();
    const request = chatRequest(e);
    expect(request.target).toEqual({ kind: 'convert', from: 0, to: e.state.doc.content.size });
    expect(request.initial.messages.map((m) => m.sender)).toEqual(['Reiya', 'Mara']);
  });

  it("a new chat after the selection, when it isn't all paragraphs", () => {
    const e = setup('<h2>Title</h2><p>Mara: hi</p>');
    e.commands.setTextSelection({ from: 2, to: 16 }); // from the heading into the paragraph
    const request = chatRequest(e);
    expect(request.target.kind).toBe('insert');
    expect(request.initial.messages.at(-1)).toEqual({ sender: 'Mara', text: 'hi', time: '' });
  });

  it('the chat the cursor is in', () => {
    const e = setup('<p>One</p>');
    saveChat(e, chatRequest(e), chatData());
    const pos = firstChat(e);
    e.commands.setTextSelection(pos + 3);
    const request = chatRequest(e);
    expect(request.target).toEqual({ kind: 'edit', pos });
    expect(request.initial).toEqual(chatData());
    expect(editRequest(e, pos)).toEqual(request);
    expect(editRequest(e, 0)).toBeNull();
  });
});

describe('saving a chat', () => {
  it('inserts a new one as one undo step, and counts its words as writing', () => {
    const e = setup('<p>One</p>');
    const credit = trackCredit(e);
    e.commands.setTextSelection(2);
    saveChat(e, chatRequest(e), chatData());
    expect(blocks(e)).toEqual(['paragraph:One', "chat:are you coming back?I don't know", 'paragraph:']);
    expect(credit.total).toBe(7);
    e.commands.undo();
    expect(blocks(e)).toEqual(['paragraph:One']);
    expect(credit.total).toBe(0);
  });

  it('leaves the cursor at the end of the last message', () => {
    const e = setup('<p>One</p>');
    saveChat(e, chatRequest(e), chatData());
    const { $from } = e.state.selection;
    expect($from.parent.type.name).toBe('chatMessage');
    expect($from.parent.textContent).toBe("I don't know");
    expect($from.parentOffset).toBe($from.parent.content.size);
  });

  it('turning text into a chat never takes words off today\'s count', () => {
    const e = setup('<p>Reiya: are you there?</p><p>Mara: yes</p>');
    const credit = trackCredit(e);
    e.commands.setTextSelection({ from: 1, to: 30 });
    const request = chatRequest(e);
    saveChat(e, request, request.initial);
    expect(blocks(e)[0]).toBe('chat:are you there?yes');
    expect(credit.total).toBe(0); // "Reiya" and "Mara" became names, which don't count
  });

  describe('turning text into a chat while changing it in the form', () => {
    // "Reiya: hi" and "Mara: hey" are 4 words; as a chat they're 2, with the names as labels.
    const convert = (change: (initial: ChatData) => ChatData) => {
      const e = setup('<p>Reiya: hi</p><p>Mara: hey</p>');
      const credit = trackCredit(e);
      e.commands.setTextSelection({ from: 1, to: 22 });
      const request = chatRequest(e);
      saveChat(e, request, change(request.initial));
      return { e, credit };
    };
    const add = (text: string) => (initial: ChatData) => ({ ...initial, messages: [...initial.messages, { sender: 'Reiya', text, time: '' }] });

    it('counts every word of a new message', () => {
      expect(convert(add('how are you')).credit.total).toBe(3);
    });

    it('counts a one-word message too, though it leaves fewer words than before', () => {
      const { e, credit } = convert(add('ok'));
      expect(countWordsInNode(e.state.doc)).toBe(3); // fewer than the 4 there were
      expect(credit.total).toBe(1);
    });

    it('takes off the words of a message removed in the form', () => {
      expect(convert((initial) => ({ ...initial, messages: initial.messages.slice(0, 1) })).credit.total).toBe(-1);
    });

    it('counts a change to a message by its difference', () => {
      expect(convert((initial) => ({
        ...initial, messages: [{ ...initial.messages[0], text: 'hi there you' }, initial.messages[1]],
      })).credit.total).toBe(2);
    });

    it('changes only the names into labels when nothing else changes', () => {
      expect(convert((initial) => initial).credit.total).toBe(0);
    });

    it('both parts undo and redo as one step, with their credit', () => {
      const { e, credit } = convert(add('how are you'));
      e.commands.undo();
      expect(blocks(e)).toEqual(['paragraph:Reiya: hi', 'paragraph:Mara: hey']);
      expect(credit.total).toBe(0);
      e.commands.redo();
      expect(blocks(e)[0]).toBe('chat:hiheyhow are you');
      expect(credit.total).toBe(3);
    });
  });

  it('editing keeps formatting in messages the form didn\'t change', () => {
    const e = setup('<p>One</p>');
    saveChat(e, chatRequest(e), chatData());
    const pos = firstChat(e);
    const first = e.state.doc.nodeAt(pos)!.child(0);
    // Make the first message italic in the editor.
    e.view.dispatch(e.state.tr.addMark(pos + 2, pos + 2 + first.content.size, e.schema.marks.italic.create()));
    const request = editRequest(e, pos)!;
    saveChat(e, request, { ...request.initial, title: 'Group', messages: [...request.initial.messages, { sender: 'Reiya', text: 'ok', time: '' }] });
    const chat = e.state.doc.nodeAt(pos)!;
    expect(chat.attrs.title).toBe('Group');
    expect(chat.childCount).toBe(3);
    expect(chat.child(0).firstChild!.marks[0].type.name).toBe('italic');
  });

  it('deletes a chat as one undo step', () => {
    const e = setup('<p>One</p>');
    saveChat(e, chatRequest(e), chatData());
    deleteChat(e, firstChat(e));
    expect(blocks(e)).not.toContain("chat:are you coming back?I don't know");
    e.commands.undo();
    expect(firstChat(e)).toBeGreaterThan(0);
  });
});

describe('typing in a chat', () => {
  const inLastMessage = (e: Editor) => {
    const pos = firstChat(e);
    const chat = e.state.doc.nodeAt(pos)!;
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, pos + chat.nodeSize - 2)));
  };
  const enter = (e: Editor) => e.view.someProp('handleKeyDown', (f) => f(e.view, new KeyboardEvent('keydown', { key: 'Enter' })));

  it('Enter starts a new message from the same sender', () => {
    const e = setup('<p>One</p>');
    saveChat(e, chatRequest(e), chatData());
    inLastMessage(e);
    enter(e);
    e.commands.insertContent('later');
    const chat = readChat(e.state.doc.nodeAt(firstChat(e))!);
    expect(chat.messages.at(-1)).toEqual({ sender: 'Mara', text: 'later', time: '' });
    expect(e.state.doc.nodeAt(firstChat(e))!.lastChild!.attrs.sent).toBe(true);
  });

  it('Home and End go to the start and end of the message, and Shift selects', () => {
    const e = setup('<p>One</p>');
    saveChat(e, chatRequest(e), chatData());
    const pos = firstChat(e);
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, pos + 5))); // inside "are you coming back?"
    const key = (k: string, shiftKey = false) => e.view.someProp('handleKeyDown', (f) => f(e.view, new KeyboardEvent('keydown', { key: k, shiftKey })));
    key('End');
    expect(e.state.selection.$head.parentOffset).toBe('are you coming back?'.length);
    key('Home', true);
    expect(e.state.doc.textBetween(e.state.selection.from, e.state.selection.to)).toBe('are you coming back?');
    key('Home');
    expect(e.state.selection.$head.parentOffset).toBe(0);
    expect(e.state.selection.empty).toBe(true);
  });

  it('Home and End outside a chat are left to the browser', () => {
    const e = setup('<p>One two</p>');
    e.commands.setTextSelection(3);
    expect(e.view.someProp('handleKeyDown', (f) => f(e.view, new KeyboardEvent('keydown', { key: 'End' })))).toBeFalsy();
  });

  it('Enter on an empty last message leaves the chat', () => {
    const e = setup('<p>One</p>');
    saveChat(e, chatRequest(e), chatData());
    inLastMessage(e);
    enter(e);
    enter(e);
    e.commands.insertContent('After');
    expect(readChat(e.state.doc.nodeAt(firstChat(e))!).messages).toHaveLength(2);
    expect(e.state.selection.$from.parent.type.name).toBe('paragraph');
    expect(blocks(e)).toContain('paragraph:After');
  });
});

describe('the AO3 work skin', () => {
  it('styles every class a chat uses, and the README shows the same CSS', () => {
    for (const cls of ['chat', 'chat-title', 'chat-msg', 'chat-sent', 'chat-sender', 'chat-text', 'chat-time', 'chat-hide']) {
      expect(AO3_WORK_SKIN).toContain(`.${cls}`);
    }
    expect(AO3_WORK_SKIN).not.toMatch(/@import|url\(/); // AO3 rejects these
    // Compared without Windows line endings, which the README may have on disk.
    expect(readFileSync('README.md', 'utf8').replace(/\r\n/g, '\n')).toContain(AO3_WORK_SKIN);
  });
});
