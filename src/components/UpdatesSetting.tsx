import { useState } from 'react';
import { checkForUpdates, restartToUpdate, useUpdateStatus } from '../lib/updates';
import type { UpdateStatus } from '../lib/desktop';

function describe(s: UpdateStatus): string {
  switch (s.state) {
    case 'unsupported': return 'Updates are only checked in the installed app.';
    case 'idle': return 'Updates are checked automatically.';
    case 'checking': return 'Checking for updates…';
    case 'up-to-date': return `You have the latest version (checked ${new Date(s.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}).`;
    case 'downloading': return `Downloading version ${s.version}… ${s.percent}%`;
    case 'ready': return `Version ${s.version} is ready. It installs when you restart, or the next time you quit.`;
    case 'error': return s.message;
  }
}

/** Settings section (desktop): current version, update status, manual check. */
export function UpdatesSetting() {
  const status = useUpdateStatus();
  const [busy, setBusy] = useState(false);
  if (!status) return null;

  return (
    <section className="card settings-section">
      <h2 className="section-title">Updates</h2>
      <div className="setting">
        <div>
          <div className="setting-label">NaNo Writer {status.currentVersion}</div>
          <p className={`setting-help ${status.state === 'error' ? 'setting-warning' : 'muted'}`} role="status">
            {describe(status)}
          </p>
        </div>
        <div className="setting-actions">
          {status.state === 'ready' ? (
            <button className="btn primary" onClick={() => restartToUpdate()}>Restart now</button>
          ) : (
            <button
              className="btn"
              disabled={busy || status.state === 'unsupported' || status.state === 'checking' || status.state === 'downloading'}
              onClick={() => {
                setBusy(true);
                checkForUpdates().finally(() => setBusy(false));
              }}
            >
              Check for updates
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
