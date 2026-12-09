import { useSyncExternalStore } from 'react';
import { desktop, type UpdateStatus } from './desktop';
import { saveEverything } from './store';

/** Desktop only: the updater's latest status, pushed from electron/updates.mjs. */
let status: UpdateStatus | null = null;
const listeners = new Set<() => void>();
const set = (next: UpdateStatus) => {
  status = next;
  listeners.forEach((l) => l());
};

if (desktop) {
  desktop.getUpdateStatus().then(set);
  desktop.onUpdateStatus(set);
}

export function useUpdateStatus(): UpdateStatus | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => status,
  );
}

export const checkForUpdates = () => desktop!.checkForUpdates().then(set);

/** Saves every open document, then quits and runs the downloaded installer. It won't restart on unsaved work. */
export async function restartToUpdate() {
  const unsaved = await saveEverything();
  if (unsaved.length) throw new Error(`These documents couldn't be saved, so the app hasn't restarted: ${unsaved.join(', ')}`);
  await desktop!.installUpdate();
}
