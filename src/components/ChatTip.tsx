import { Icon } from './Icon';

/** How to type in a text message conversation, shown while the cursor is in one. */
export function ChatTip({ hidden, onHiddenChange, onClose }: {
  /** "Don't show this again" is ticked. */
  hidden: boolean;
  onHiddenChange: (hidden: boolean) => void;
  onClose: () => void;
}) {
  return (
    <aside className="chat-tip card" role="note" aria-labelledby="chat-tip-title">
      <div className="chat-tip-head">
        <h2 id="chat-tip-title">Tip: typing in text messages</h2>
        <button type="button" className="icon-btn" title="Close tip" aria-label="Close tip"
          onMouseDown={(e) => e.preventDefault()} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <ul>
        <li><kbd>Enter</kbd> starts a new message from the same person.</li>
        <li><kbd>Shift</kbd>+<kbd>Enter</kbd> starts a new line in the same message.</li>
        <li><kbd>Enter</kbd> on an empty last message leaves the chat.</li>
        <li>Click a name or time to change who's talking, add messages or set times.</li>
      </ul>
      <label className="find-option">
        <input type="checkbox" checked={hidden} onChange={(e) => onHiddenChange(e.target.checked)} />
        Don't show this again
      </label>
    </aside>
  );
}
