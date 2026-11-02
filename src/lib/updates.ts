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

/** Saves every open document, then quits and runs the downloaded installer. */
export async function restartToUpdate() {
  await saveEverything();
  await desktop!.installUpdate();
}
