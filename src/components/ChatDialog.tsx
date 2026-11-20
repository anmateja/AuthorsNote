import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AO3_WORK_SKIN, keptMessages, type ChatData, type ChatMessageData } from '../lib/chat';
import { Icon } from './Icon';

/**
 * The form for a text message conversation: who's talking, whose phone it is,
 * and each message with an optional time.
 */
export function ChatDialog({ initial, editing, onSave, onDelete, onClose }: {
  initial: ChatData;
  /** Editing a chat that's already in the document, rather than making one. */
  editing: boolean;
  onSave: (chat: ChatData) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [chat, setChat] = useState<ChatData>(initial);
  const [copied, setCopied] = useState<string | null>(null);
  const firstInput = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const namesId = useId();

  useEffect(() => {
    firstInput.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const names = [...new Set(chat.messages.map((m) => m.sender.trim()).filter(Boolean))];
  const canSave = keptMessages(chat).length > 0;

  const setMessage = (i: number, patch: Partial<ChatMessageData>) =>
    setChat((c) => ({ ...c, messages: c.messages.map((m, j) => (j === i ? { ...m, ...patch } : m)) }));

  const move = (i: number, by: -1 | 1) => setChat((c) => {
    const messages = [...c.messages];
    [messages[i], messages[i + by]] = [messages[i + by], messages[i]];
    return { ...c, messages };
  });

  const remove = (i: number) => setChat((c) => ({ ...c, messages: c.messages.filter((_, j) => j !== i) }));

  // A new message is usually a reply: from whoever didn't send the last one.
  const add = () => {
    setChat((c) => {
      const last = c.messages.at(-1)?.sender.trim() ?? '';
      const other = names.find((n) => n !== last) ?? '';
      return { ...c, messages: [...c.messages, { sender: other, text: '', time: '' }] };
    });
    requestAnimationFrame(() => {
      const boxes = listRef.current?.querySelectorAll('textarea');
      boxes?.[boxes.length - 1]?.focus();
    });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (canSave) onSave(chat);
  };

  const copySkin = async () => {
    try {
      await navigator.clipboard.writeText(AO3_WORK_SKIN);
      setCopied('Copied. On AO3, paste it into a new work skin, then choose that skin when posting.');
    } catch {
      setCopied("Couldn't copy. The CSS is in the README under Text message conversations.");
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="modal card chat-form" role="dialog" aria-modal="true" aria-labelledby="chat-form-title" onSubmit={submit}>
        <h2 id="chat-form-title" className="section-title">{editing ? 'Edit text messages' : 'Text messages'}</h2>
        <datalist id={namesId}>{names.map((n) => <option key={n} value={n} />)}</datalist>
        <div className="field-row">
          <label className="field">
            <span>Shown at the top (optional)</span>
            <input ref={firstInput} value={chat.title} placeholder="A contact or group name" maxLength={80}
              onChange={(e) => setChat({ ...chat, title: e.target.value })} />
          </label>
          <label className="field">
            <span>Whose phone? Their messages go on the right</span>
            <select className="setting-select" aria-describedby="chat-side-help" value={names.includes(chat.owner) ? chat.owner : ''}
              onChange={(e) => setChat({ ...chat, owner: e.target.value })}>
              <option value="">No one: all on the left</option>
              {names.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
        <p className="muted setting-help" id="chat-side-help">
          To put messages on the right, type the sender's name on each message below, then choose that name under "Whose phone?".
        </p>

        <ol className="chat-rows" ref={listRef}>
          {chat.messages.map((m, i) => (
            <li key={i} className={`chat-row${m.sender.trim() && m.sender.trim() === chat.owner ? ' sent' : ''}`}>
              <div className="field-row">
                <label className="field">
                  <span>Sender</span>
                  <input value={m.sender} list={namesId} maxLength={40} placeholder="Name"
                    aria-label={`Sender of message ${i + 1}`}
                    onChange={(e) => setMessage(i, { sender: e.target.value })} />
                </label>
                <label className="field chat-time-field">
                  <span>Time (optional)</span>
                  <input value={m.time} maxLength={40} placeholder="9:41 PM"
                    aria-label={`Time of message ${i + 1}`}
                    onChange={(e) => setMessage(i, { time: e.target.value })} />
                </label>
                <div className="chat-row-actions">
                  <button type="button" className="icon-btn" title="Move up" aria-label={`Move message ${i + 1} up`}
                    disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button type="button" className="icon-btn" title="Move down" aria-label={`Move message ${i + 1} down`}
                    disabled={i === chat.messages.length - 1} onClick={() => move(i, 1)}>↓</button>
                  <button type="button" className="icon-btn" title="Remove" aria-label={`Remove message ${i + 1}`}
                    disabled={chat.messages.length === 1} onClick={() => remove(i)}><Icon name="close" /></button>
                </div>
              </div>
              <textarea value={m.text} rows={2} placeholder="Message"
                aria-label={`Message ${i + 1}`}
                onChange={(e) => setMessage(i, { text: e.target.value })} />
            </li>
          ))}
        </ol>
        <button type="button" className="btn" onClick={add}><Icon name="plus" /> Add message</button>

        <div className="chat-skin">
          <p className="muted setting-help">
            Posting on AO3? It removes inline styles, so chats need a work skin to look like a phone.
            Without one they read as "Name: message (time)".
          </p>
          <button type="button" className="btn ghost" onClick={copySkin}>Copy AO3 work skin CSS</button>
          {copied && <p className="setting-help" role="status">{copied}</p>}
        </div>

        <div className="modal-actions">
          {editing && onDelete && (
            <button type="button" className="btn ghost chat-delete" onClick={onDelete}>Delete chat</button>
          )}
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!canSave}>{editing ? 'Save' : 'Insert'}</button>
        </div>
      </form>
    </div>
  );
}
