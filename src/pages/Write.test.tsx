import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { Route, Routes } from 'react-router-dom';
import { StrictMode, Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Write } from './Write';
import { actions, getState } from '../lib/store';
import { paragraph, renderAt, resetStore, today } from '../../test/helpers';

beforeEach(resetStore);

async function openDoc(text = '') {
  const id = await actions.createDoc('Chapter', text ? paragraph(text) : undefined, 0);
  renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${id}`);
  await waitFor(() => expect(document.querySelector('.ProseMirror')).toBeInTheDocument());
  const editor = (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
  return { id, editor };
}

const status = () => document.querySelector('.status-bar')!.textContent;
const act2 = (fn: () => void) => act(async () => { fn(); });

describe('Write page', () => {
  it("says so when the document doesn't exist", () => {
    renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, '/write/nope');
    expect(screen.getByText('Document not found')).toBeInTheDocument();
  });

  it('counts words live, and saves them after a pause', async () => {
    const { id, editor } = await openDoc();
    await act2(() => editor.commands.insertContent('one two three'));
    expect(status()).toContain('3 words in document');
    expect(status()).toContain('3 written today');
    expect(screen.getByText('Saving…')).toBeInTheDocument();
    await waitFor(() => expect(getState().docs[id].wordCount).toBe(3));
    expect(getState().daily[today()]).toBe(3);
    expect(screen.getByText('Saved to this browser')).toBeInTheDocument();
  });

  it('sets up without updating a page that has not mounted yet', async () => {
    const id = await actions.createDoc('Chapter', paragraph('words already here'), 0);
    const warnings: unknown[] = [];
    const errors = vi.spyOn(console, 'error').mockImplementation((message) => {
      if (String(message).includes("hasn't mounted")) warnings.push(message);
    });
    // The neighbour holds back the mount for a moment after the editor is made, as a
    // slow navigation does in the app. Strict mode renders twice, like the dev server.
    let ready = false;
    const wait = new Promise<void>((r) => setTimeout(() => { ready = true; r(); }, 50));
    function Slow() {
      if (!ready) throw wait;
      return null;
    }
    try {
      renderAt(
        <StrictMode>
          <Suspense fallback={null}>
            <Slow />
            <Routes><Route path="/write/:id" element={<Write />} /></Routes>
          </Suspense>
        </StrictMode>,
        `/write/${id}`,
      );
      await waitFor(() => expect(document.querySelector('.ProseMirror')).toBeInTheDocument());
    } finally {
      errors.mockRestore();
    }
    expect(warnings).toEqual([]);
    expect(status()).toContain('3 words in document');
    expect(status()).toContain('0 written today');
  });

  it('does not count opening a document as writing', async () => {
    await openDoc('words already here');
    expect(status()).toContain('3 words in document');
    expect(status()).toContain('0 written today');
  });

  it('shows the selected word count, then the total again', async () => {
    const { editor } = await openDoc('one two three four');
    await act2(() => editor.commands.setTextSelection({ from: 1, to: 8 }));
    expect(status()).toContain('2 of 4 words selected');
    await act2(() => editor.commands.setTextSelection(1));
    expect(status()).toContain('4 words in document');
  });

  it('says "1 word", not "1 words"', async () => {
    await openDoc('one');
    expect(status()).toContain('1 word in document');
  });

  it('renames the document when the title loses focus', async () => {
    const { id } = await openDoc();
    const title = screen.getByLabelText('Document title');
    await act2(() => {
      (title as HTMLInputElement).value = 'New title';
      (title as HTMLInputElement).focus();
      (title as HTMLInputElement).blur();
    });
    expect(getState().docs[id].title).toBe('New title');
  });

  const chooseFormat = async (label: string) => {
    await act2(() => screen.getByRole('button', { name: /^Document format/ }).click());
    await act2(() => screen.getByRole('menuitemradio', { name: new RegExp(`^${label}`) }).click());
  };

  it('Fanfic format reformats and says what it did', async () => {
    const { id, editor } = await openDoc();
    await act2(() => { editor.commands.setContent('<p>&nbsp;&nbsp;One</p><p>Two three</p>', { emitUpdate: true }); });
    await chooseFormat('Fanfic format');
    expect(editor.getHTML()).toBe('<p>One</p><p></p><p>Two three</p>');
    expect(screen.getByRole('status')).toHaveTextContent('Changed to fanfic format: removed 1 typed indent, added 1 blank line.');
    expect(status()).toContain('3 words in document');
    await waitFor(() => expect(JSON.stringify(getState().docs[id].content)).not.toContain('\u00a0'));
    await chooseFormat('Fanfic format');
    expect(screen.getByRole('status')).toHaveTextContent('already in fanfic format');
  });

  it('Manuscript format lays out the page, saves the format, and keeps it on reopening', async () => {
    const { id, editor } = await openDoc();
    await act2(() => { editor.commands.setContent('<p>One</p><p></p><p>Two three</p>', { emitUpdate: true }); });
    expect(screen.getByRole('button', { name: /^Document format/ })).toHaveTextContent('Format');
    expect(status()).toContain('3 written today'); // typing the text in
    await chooseFormat('Manuscript format');
    expect(editor.getHTML()).toBe('<p>One</p><p>Two three</p>');
    expect(editor.view.dom).toHaveAttribute('data-format', 'manuscript');
    expect(screen.getByRole('button', { name: /^Document format/ })).toHaveTextContent('Manuscript format');
    expect(screen.getByRole('status')).toHaveTextContent('Changed to manuscript format: removed 1 blank line.');
    expect(status()).toContain('3 written today'); // the format added nothing
    await waitFor(() => expect(getState().docs[id].content.attrs?.format).toBe('manuscript'));

    cleanup();
    renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${id}`);
    await waitFor(() => expect(document.querySelector('.ProseMirror')).toHaveAttribute('data-format', 'manuscript'));
    await act2(() => screen.getByRole('button', { name: /^Document format/ }).click());
    expect(screen.getByRole('menuitemradio', { name: /^Manuscript format/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemradio', { name: /^Book format/ })).toHaveAttribute('aria-checked', 'false');
  });

  it('Undo puts the old format back', async () => {
    const { editor } = await openDoc('Words');
    await chooseFormat('Book format');
    expect(editor.view.dom).toHaveAttribute('data-format', 'book');
    await act2(() => screen.getByRole('button', { name: /^Undo/ }).click());
    expect(editor.view.dom).not.toHaveAttribute('data-format');
    expect(screen.getByRole('button', { name: /^Document format/ })).toHaveTextContent('Format');
  });

  it('creates a custom format from the Format menu, saves it and uses it', async () => {
    const { id, editor } = await openDoc();
    await act2(() => { editor.commands.setContent('<p>One</p><p></p><p>Two</p>', { emitUpdate: true }); });
    await act2(() => screen.getByRole('button', { name: /^Document format/ }).click());
    await act2(() => screen.getByRole('menuitem', { name: 'Create custom format…' }).click());

    const dialog = screen.getByRole('dialog', { name: 'New custom format' });
    expect(screen.getByLabelText('Name')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Save and use' })).toBeDisabled(); // no name yet
    await act2(() => { fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'AO3 style' } }); });
    await act2(() => { fireEvent.change(within(dialog).getByLabelText('Font'), { target: { value: 'Georgia, serif' } }); });
    await act2(() => { fireEvent.change(screen.getByLabelText('First-line indent (inches)'), { target: { value: '0' } }); });
    await act2(() => { fireEvent.change(screen.getByLabelText('Space between paragraphs (points)'), { target: { value: '12' } }); });
    const preview = dialog.querySelector('.format-preview') as HTMLElement;
    expect(preview.style.getPropertyValue('--fmt-gap')).toBe('12pt'); // the preview follows along
    expect(preview.style.getPropertyValue('--fmt-font')).toBe('Georgia, serif');
    await act2(() => screen.getByRole('button', { name: 'Save and use' }).click());

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(getState().settings.customFormats).toMatchObject([{ name: 'AO3 style', indentIn: 0, spaceBetweenPt: 12, font: 'Georgia, serif' }]);
    expect(editor.view.dom).toHaveAttribute('data-format', 'custom');
    expect(editor.view.dom.style.getPropertyValue('--fmt-gap')).toBe('12pt');
    expect(editor.getHTML()).toBe('<p>One</p><p>Two</p>');
    expect(screen.getByRole('status')).toHaveTextContent('Changed to “AO3 style”: removed 1 blank line.');
    expect(screen.getByRole('button', { name: /^Document format/ })).toHaveTextContent('AO3 style');
    await waitFor(() => expect(getState().docs[id].content.attrs?.customFormat?.name).toBe('AO3 style'));

    await act2(() => screen.getByRole('button', { name: /^Document format/ }).click());
    expect(screen.getByRole('menuitemradio', { name: /^AO3 style/ })).toHaveAttribute('aria-checked', 'true');
  });

  describe('text messages', () => {
    const chatButton = () => screen.getByRole('button', { name: /^(Text messages|Edit text messages)/ });
    const type = (label: string, value: string) => act2(() => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); });

    it('inserts a conversation from the toolbar, and counts its words', async () => {
      const { id, editor } = await openDoc('Her phone buzzed.');
      await act2(() => editor.commands.setTextSelection(5));
      await act2(() => chatButton().click());
      const dialog = screen.getByRole('dialog', { name: 'Text messages' });
      expect(within(dialog).getByRole('button', { name: 'Insert' })).toBeDisabled(); // nothing to insert yet
      await type('Shown at the top (optional)', 'Reiya');
      await type('Sender of message 1', 'Reiya');
      await type('Message 1', 'are you coming back?');
      await type('Time of message 1', '11:52 PM');
      await act2(() => within(dialog).getByRole('button', { name: /Add message/ }).click());
      await waitFor(() => expect(screen.getByLabelText('Message 2')).toHaveFocus());
      await type('Sender of message 2', 'Mara');
      await type('Message 2', 'no');
      await act2(() => { fireEvent.change(within(dialog).getByLabelText(/Whose phone/), { target: { value: 'Mara' } }); });
      await act2(() => within(dialog).getByRole('button', { name: 'Insert' }).click());

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      const chat = editor.view.dom.querySelector('.chat')!;
      expect(chat.querySelector('.chat-title')).toHaveTextContent('Reiya');
      expect([...chat.querySelectorAll('.chat-msg')].map((m) => m.className)).toEqual(['chat-msg chat-received', 'chat-msg chat-sent']);
      expect(status()).toContain('8 words in document'); // Her phone buzzed + are you coming back + no
      expect(status()).toContain('5 written today');
      await waitFor(() => expect(JSON.stringify(getState().docs[id].content)).toContain('"type":"chat"'));
      expect(chatButton()).toHaveAttribute('aria-pressed', 'true'); // the cursor is in the chat now
    });

    it('explains how to put messages on the right', async () => {
      await openDoc();
      await act2(() => chatButton().click());
      const dialog = screen.getByRole('dialog', { name: 'Text messages' });
      const help = within(dialog).getByText(/To put messages on the right/);
      expect(help).toHaveTextContent('type the sender\'s name');
      expect(within(dialog).getByLabelText(/Whose phone/)).toHaveAccessibleDescription(help.textContent!);
    });

    it('turns selected "Name: text" lines into a chat', async () => {
      const { editor } = await openDoc();
      await act2(() => { editor.commands.setContent('<p>Reiya: hi</p><p>Mara: hey</p>', { emitUpdate: true }); });
      await act2(() => editor.commands.selectAll());
      await act2(() => chatButton().click());
      expect(screen.getByLabelText('Sender of message 1')).toHaveValue('Reiya');
      expect(screen.getByLabelText('Message 2')).toHaveValue('hey');
      await act2(() => screen.getByRole('button', { name: 'Insert' }).click());
      expect(editor.getJSON().content!.map((n) => n.type)).toEqual(['chat', 'paragraph']);
      expect(status()).toContain('2 words in document');
    });

    it('clicking a name opens the chat to edit, and Delete removes it', async () => {
      const { editor } = await openDoc('Words');
      await act2(() => editor.commands.setTextSelection(6));
      await act2(() => chatButton().click());
      await type('Sender of message 1', 'Reiya');
      await type('Message 1', 'hello');
      await act2(() => screen.getByRole('button', { name: 'Insert' }).click());

      await act2(() => { fireEvent.mouseDown(editor.view.dom.querySelector('.chat-sender')!); });
      const dialog = screen.getByRole('dialog', { name: 'Edit text messages' });
      expect(screen.getByLabelText('Message 1')).toHaveValue('hello');
      await type('Message 1', 'goodbye');
      await act2(() => within(dialog).getByRole('button', { name: 'Save' }).click());
      expect(editor.view.dom.querySelector('.chat-text')).toHaveTextContent('goodbye');

      await act2(() => { fireEvent.mouseDown(editor.view.dom.querySelector('.chat-sender')!); });
      await act2(() => screen.getByRole('button', { name: 'Delete chat' }).click());
      expect(editor.view.dom.querySelector('.chat')).toBeNull();
      expect(screen.getByRole('status')).toHaveTextContent('Deleted the chat. Press Ctrl+Z to undo.');
    });

    it('Cancel and Esc change nothing', async () => {
      const { editor } = await openDoc('Words');
      const before = editor.getHTML();
      await act2(() => chatButton().click());
      await type('Message 1', 'never mind');
      await act2(() => screen.getByRole('button', { name: 'Cancel' }).click());
      await act2(() => chatButton().click());
      await act2(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(editor.getHTML()).toBe(before);
    });

    describe('the typing tip', () => {
      const chatHtml = '<p>Before</p><div class="chat"><div class="chat-messages">'
        + '<p class="chat-msg chat-received"><span class="chat-sender">Reiya</span><span class="chat-text">hi</span></p>'
        + '</div></div><p>After</p>';
      const tip = () => screen.queryByRole('note', { name: 'Tip: typing in text messages' });
      const open = async () => {
        const { editor } = await openDoc();
        await act2(() => { editor.commands.setContent(chatHtml); });
        return editor;
      };
      const intoChat = (editor: Editor) => act2(() => editor.commands.setTextSelection(10)); // inside "hi"
      const outOfChat = (editor: Editor) => act2(() => editor.commands.setTextSelection(3)); // inside "Before"

      it('shows while the cursor is in a chat', async () => {
        const editor = await open();
        await outOfChat(editor);
        expect(tip()).toBeNull();
        await intoChat(editor);
        expect(tip()).toHaveTextContent('Enter starts a new message from the same person.');
        expect(tip()).toHaveTextContent('Shift+Enter starts a new line in the same message.');
        expect(tip()).toHaveTextContent('Enter on an empty last message leaves the chat.');
        await outOfChat(editor);
        expect(tip()).toBeNull();
      });

      it('closing it hides it until the next time the cursor goes into a chat', async () => {
        const editor = await open();
        await intoChat(editor);
        await act2(() => screen.getByRole('button', { name: 'Close tip' }).click());
        expect(tip()).toBeNull();
        await act2(() => editor.commands.setTextSelection(11)); // still in the chat
        expect(tip()).toBeNull();
        await outOfChat(editor);
        await intoChat(editor);
        expect(tip()).not.toBeNull();
        expect(getState().settings.chatTipHidden).toBe(false);
      });

      it("\"Don't show this again\" is remembered, and can be unticked", async () => {
        const editor = await open();
        await intoChat(editor);
        await act2(() => screen.getByLabelText("Don't show this again").click());
        expect(getState().settings.chatTipHidden).toBe(true);
        expect(tip()).not.toBeNull(); // it stays until closed or left
        await act2(() => screen.getByLabelText("Don't show this again").click());
        expect(getState().settings.chatTipHidden).toBe(false);
        await act2(() => screen.getByLabelText("Don't show this again").click());
        await outOfChat(editor);
        await intoChat(editor);
        expect(tip()).toBeNull();

        cleanup();
        const reopened = await open();
        await intoChat(reopened);
        expect(tip()).toBeNull();
        actions.setChatTipHidden(false);
      });

      it('makes way for the chat form', async () => {
        const editor = await open();
        await intoChat(editor);
        await act2(() => chatButton().click());
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(tip()).toBeNull();
        await act2(() => screen.getByRole('button', { name: 'Cancel' }).click());
        expect(tip()).not.toBeNull();
      });
    });

    it('copies the AO3 work skin CSS', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      await openDoc('Words');
      await act2(() => chatButton().click());
      await act(async () => { screen.getByRole('button', { name: 'Copy AO3 work skin CSS' }).click(); });
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('.chat-sent .chat-text'));
      expect(screen.getByText(/paste it into a new work skin/)).toBeInTheDocument();
    });
  });

  it('lists saved custom formats in the Format menu', async () => {
    actions.saveCustomFormat({
      id: 'f1', name: 'Wide', indentIn: 1, lineSpacing: 2, spaceBetweenPt: 0,
      blankLine: false, flushAfterBreaks: false, font: null, fontSizePt: null,
    });
    const { editor } = await openDoc('Words');
    await act2(() => screen.getByRole('button', { name: /^Document format/ }).click());
    const item = screen.getByRole('menuitemradio', { name: /^Wide/ });
    expect(item).toHaveTextContent('Default font, 1" indents, double-spaced');
    await act2(() => item.click());
    expect(editor.view.dom.style.getPropertyValue('--fmt-indent')).toBe('1in');
  });

  it('closing the new format form changes nothing', async () => {
    const { editor } = await openDoc('Words');
    await act2(() => screen.getByRole('button', { name: /^Document format/ }).click());
    await act2(() => screen.getByRole('menuitem', { name: 'Create custom format…' }).click());
    await act2(() => { fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Never mind' } }); });
    await act2(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(getState().settings.customFormats).toEqual([]);
    expect(editor.view.dom).not.toHaveAttribute('data-format');
  });

  it('opens find with Ctrl+F or the toolbar, and closes with Esc', async () => {
    const { editor } = await openDoc('Maya ran');
    await waitFor(() => expect(editor.isFocused).toBe(true)); // it takes focus a moment after opening
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    expect(screen.getByLabelText('Find')).toHaveFocus();
    await act2(() => { fireEvent.keyDown(screen.getByLabelText('Find'), { key: 'Escape' }); });
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
    expect(editor.view.dom.querySelector('.find-match')).toBeNull();
    await act2(() => screen.getByRole('button', { name: /^Find and replace/ }).click());
    expect(screen.getByRole('search')).toBeInTheDocument();
  });

  it('starts from the selected word', async () => {
    const { editor } = await openDoc('Maya ran');
    await act2(() => editor.commands.setTextSelection({ from: 1, to: 5 }));
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    const find = screen.getByLabelText('Find') as HTMLInputElement;
    expect(find).toHaveValue('Maya');
    expect(screen.getByText('1 of 1')).toBeInTheDocument();
    expect([find.selectionStart, find.selectionEnd]).toEqual([0, 4]); // selected, so typing replaces it
  });

  it('counts matches, and Enter moves through them', async () => {
    const { editor } = await openDoc('Maya and Maya');
    await act2(() => editor.commands.setTextSelection(1));
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    const find = screen.getByLabelText('Find');
    await act2(() => { fireEvent.change(find, { target: { value: 'Maya' } }); });
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    await act2(() => { fireEvent.keyDown(find, { key: 'Enter' }); });
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
    await act2(() => { fireEvent.keyDown(find, { key: 'Enter', shiftKey: true }); });
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    await act2(() => { fireEvent.change(find, { target: { value: 'Zoe' } }); });
    expect(screen.getByText('No matches')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Replace all' })).toBeDisabled();
  });

  it('the options change what matches', async () => {
    await openDoc('Al also AL');
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    await act2(() => { fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'al' } }); });
    expect(screen.getByText(/of 2$/)).toBeInTheDocument();
    await act2(() => screen.getByLabelText('Whole words').click());
    expect(screen.getByText(/of 3$/)).toBeInTheDocument();
    await act2(() => screen.getByLabelText('Match case').click());
    expect(screen.getByText(/of 1$/)).toBeInTheDocument();
  });

  it('Replace all renames, saves, and leaves today\'s count alone', async () => {
    const { id, editor } = await openDoc('Maya ran and Maya sat');
    await waitFor(() => expect(editor.isFocused).toBe(true)); // it takes focus a moment after opening
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    await act2(() => { fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'Maya' } }); });
    await act2(() => { fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'Mary Jane' } }); });
    await act2(() => screen.getByRole('button', { name: 'Replace all' }).click());
    expect(editor.getText()).toBe('Mary Jane ran and Mary Jane sat');
    expect(screen.getByRole('status')).toHaveTextContent('Replaced 2 matches.');
    expect(screen.getByLabelText('Find')).toHaveFocus();
    expect(screen.getByText('No matches')).toBeInTheDocument();
    expect(status()).toContain('7 words in document');
    expect(status()).toContain('0 written today');
    await waitFor(() => expect(getState().docs[id].wordCount).toBe(7));
    expect(JSON.stringify(getState().docs[id].content)).toContain('Mary Jane');
    expect(getState().daily[today()] ?? 0).toBe(0);
  });

  it('Enter in the Replace box replaces one match', async () => {
    const { editor } = await openDoc('Maya and Maya');
    await act2(() => editor.commands.setTextSelection(1));
    await act2(() => { fireEvent.keyDown(window, { key: 'f', ctrlKey: true }); });
    await act2(() => { fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'Maya' } }); });
    const replace = screen.getByLabelText('Replace with');
    await act2(() => { fireEvent.change(replace, { target: { value: 'Zoe' } }); });
    await act2(() => { fireEvent.keyDown(replace, { key: 'Enter' }); });
    expect(editor.getText()).toBe('Zoe and Maya');
    expect(screen.getByText('1 of 1')).toBeInTheDocument();
  });

  it('links back to its project', async () => {
    const p = await actions.createProject('Novel', '');
    const id = await actions.createDoc('Chapter', undefined, undefined, p);
    renderAt(<Routes><Route path="/write/:id" element={<Write />} /></Routes>, `/write/${id}`);
    expect(await screen.findByRole('link', { name: /Novel/ })).toHaveAttribute('href', `/projects/${p}`);
  });
});
