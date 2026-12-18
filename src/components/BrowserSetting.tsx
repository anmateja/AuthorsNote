import { useCallback, useEffect, useState } from 'react';
import { actions, useAppStore } from '../lib/store';
import { Icon } from './Icon';

/** Settings, in the browser only: whether the browser will keep the writer's work, and which browsers are supported. */
export function BrowserSetting() {
  const settings = useAppStore((s) => s.settings);
  // null until known, or when this browser can't say.
  const [kept, setKept] = useState<boolean | null>(null);
  const [refused, setRefused] = useState(false);
  const [asking, setAsking] = useState(false);
  const [showBrowsers, setShowBrowsers] = useState(false);
  const closeBrowsers = useCallback(() => setShowBrowsers(false), []);

  useEffect(() => {
    let stale = false;
    navigator.storage?.persisted?.().then((answer) => { if (!stale) setKept(answer); }, () => {});
    return () => { stale = true; };
  }, []);

  useEffect(() => {
    if (!showBrowsers) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeBrowsers(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showBrowsers, closeBrowsers]);

  const retry = async () => {
    setAsking(true);
    const answer = await actions.retryPersistentStorage();
    setKept(answer);
    setRefused(!answer);
    setAsking(false);
    if (answer) actions.dismissStorageWarning();
  };

  return (
    <section className="card settings-section browser-setting">
      <h2 className="section-title">Your browser</h2>
      <div className="setting">
        <div>
          <div className="setting-label">Keeping your work</div>
          <p className="muted setting-help" aria-live="polite">
            {kept
              ? "Your browser has agreed to keep AuthorsNote's data."
              : "Your browser hasn't agreed to keep AuthorsNote's data, so it could delete your documents and versions if this device runs low on space."}
            {refused && ' It still hasn\'t agreed. In Chrome and Edge, bookmarking this site and trying again can help.'}
          </p>
          <label className="find-option">
            <input
              type="checkbox"
              checked={!settings.storageWarningHidden}
              onChange={(e) => actions.setStorageWarningHidden(!e.target.checked)}
            />
            Warn me if my browser hasn't agreed
          </label>
        </div>
        {!kept && (
          <div className="setting-actions">
            <button className="btn" disabled={asking} onClick={() => void retry()}>Try again</button>
          </div>
        )}
      </div>
      <div className="setting">
        <div>
          <div className="setting-label">Supported browsers</div>
          <p className="muted setting-help">Which browsers AuthorsNote works in, and which can delete your work.</p>
        </div>
        <button className="btn" onClick={() => setShowBrowsers(true)}>View browsers</button>
      </div>
      {showBrowsers && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) closeBrowsers(); }}>
          <div className="modal card browsers" role="dialog" aria-modal="true" aria-labelledby="browsers-title">
            <div className="licences-head">
              <h2 id="browsers-title" className="section-title">Supported browsers</h2>
              <button className="icon-btn" title="Close" aria-label="Close" onClick={closeBrowsers} autoFocus><Icon name="close" /></button>
            </div>
            <p>AuthorsNote needs one of these, or newer:</p>
            <ul>
              <li>Chrome 111</li>
              <li>Edge 111</li>
              <li>Firefox 121</li>
              <li>Safari 16.4</li>
            </ul>
            <p>
              <strong>DuckDuckGo</strong> should work, but its Fire Button can delete your documents. To keep them,
              Fireproof this site first, and don't write in a Fire Window.
            </p>
            <p><strong>Private windows</strong> usually delete your work when they close, in any browser.</p>
            <p>The desktop app keeps your documents as files, so none of this applies to it.</p>
          </div>
        </div>
      )}
    </section>
  );
}
