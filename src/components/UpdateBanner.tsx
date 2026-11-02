import { useState } from 'react';
import { restartToUpdate, useUpdateStatus } from '../lib/updates';

/** Desktop: "a new version is ready" bar under the top bar. Dismissable; the update still installs on quit. */
export function UpdateBanner() {
  const status = useUpdateStatus();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);

  if (status?.state !== 'ready' || dismissed === status.version) return null;

  return (
    <div className="banner update" role="status">
      <span>
        <strong>NaNo Writer {status.version}</strong> is ready to install. Your work is saved before restarting.
      </span>
      <span className="banner-actions">
        <button
          className="btn small primary"
          disabled={restarting}
          onClick={() => {
            setRestarting(true);
            restartToUpdate().catch((e) => {
              setRestarting(false);
              alert(`Couldn't restart: ${e instanceof Error ? e.message : e}`);
            });
          }}
        >
          {restarting ? 'Restarting…' : 'Restart now'}
        </button>
        <button className="btn small ghost" onClick={() => setDismissed(status.version)} title="It will install the next time you quit">
          Later
        </button>
      </span>
    </div>
  );
}
