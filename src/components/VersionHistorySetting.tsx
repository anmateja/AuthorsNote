import { useEffect, useState } from 'react';
import { actions } from '../lib/store';
import { fmtNum } from '../lib/dates';
import { bytesLabel } from '../lib/versions';

const plural = (n: number, word: string) => `${fmtNum(n)} ${word}${n === 1 ? '' : 's'}`;

/** Settings: how much room version history is using, and a way to clear the versions the app saved. */
export function VersionHistorySetting() {
  const [usage, setUsage] = useState<{ saved: number; recovery: number; bytes: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    let stale = false;
    actions.versionHistoryUsage().then(
      (found) => { if (!stale) setUsage(found); },
      (e) => { if (!stale) setFailed(e instanceof Error ? e.message : String(e)); },
    );
    return () => { stale = true; };
  }, [changes]);

  const clear = () => {
    if (!usage) return;
    const message = `Delete ${plural(usage.recovery, 'recovery point')} from all your documents? Saved versions and your documents won't change, and this can't be undone.`;
    if (!confirm(message)) return;
    actions.clearRecoveryPoints().then(
      () => setChanges((n) => n + 1),
      (e) => setFailed(e instanceof Error ? e.message : String(e)),
    );
  };

  return (
    <section className="card settings-section">
      <h2 className="section-title">Version history</h2>
      <div className="setting">
        <div>
          <div className="setting-label">Space used</div>
          <p className="muted setting-help" aria-live="polite">
            {failed ? `Version history isn't available: ${failed}`
              : !usage ? 'Adding it up…'
                : `${bytesLabel(usage.bytes)}: ${plural(usage.saved, 'saved version')} and ${plural(usage.recovery, 'recovery point')}.`}
          </p>
          <p className="muted setting-help">
            Saved versions stay until you delete them. Recovery points are saved automatically, and thinned
            out over 12 weeks.
          </p>
        </div>
        <div className="setting-actions">
          <button className="btn" disabled={!usage?.recovery} onClick={clear}>Clear recovery points</button>
        </div>
      </div>
    </section>
  );
}
