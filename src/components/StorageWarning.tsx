import { useState } from 'react';
import { actions, useAppState } from '../lib/store';
import { Icon } from './Icon';

/** A document this long is a lot to lose, so the warning turns from amber to red. */
export const SERIOUS_WORDS = 3000;

/**
 * Warns that the browser hasn't agreed to keep this site's data. It doesn't take the
 * focus, as it can appear while the writer is typing, when a document opens.
 */
export function StorageWarning() {
  const { docs } = useAppState();
  const serious = Object.values(docs).some((doc) => doc.wordCount >= SERIOUS_WORDS);
  const [neverAgain, setNeverAgain] = useState(false);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<'kept' | 'refused' | null>(null);

  const retry = async () => {
    setAsking(true);
    setAnswer((await actions.retryPersistentStorage()) ? 'kept' : 'refused');
    setAsking(false);
  };
  const close = (
    <button
      className="btn ghost" title="Close" aria-label="Close"
      onClick={() => actions.dismissStorageWarning(answer !== 'kept' && neverAgain)}
    >
      <Icon name="close" />
    </button>
  );

  if (answer === 'kept') {
    return (
      <div className="storage-warning done" role="status">
        <div className="storage-warning-head">
          <h2>Your work is safer now</h2>
          {close}
        </div>
        <p>Your browser agreed to keep AuthorsNote's data.</p>
      </div>
    );
  }

  return (
    <div className={`storage-warning${serious ? ' serious' : ''}`} role="alert">
      <div className="storage-warning-head">
        <h2>{serious ? 'Your browser could delete your work' : 'Your browser might not keep your work'}</h2>
        {close}
      </div>
      <p>
        It hasn't agreed to keep AuthorsNote's data, so it could delete your documents and versions if this
        device runs low on space. Export anything you can't lose, or use the desktop app.
      </p>
      {answer === 'refused' && (
        <p>It still hasn't agreed. In Chrome and Edge, bookmarking this site and trying again can help.</p>
      )}
      <div className="storage-warning-actions">
        <label>
          <input type="checkbox" checked={neverAgain} onChange={(e) => setNeverAgain(e.target.checked)} />
          Don't show this again
        </label>
        <button className="btn small" disabled={asking} onClick={() => void retry()}>Try again</button>
      </div>
    </div>
  );
}
