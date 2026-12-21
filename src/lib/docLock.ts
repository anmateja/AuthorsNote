import { useEffect, useState } from 'react';
import { actions } from './store';
import { desktop } from './desktop';

export type DocLock = 'checking' | 'owned' | 'elsewhere';

/** Web Locks need a secure context, and the desktop app only ever runs once. */
const canLock = () => !desktop && !!navigator.locks;

/**
 * Keeps a document to one browser tab at a time. Each tab saves the whole document, so two
 * editing it would silently overwrite each other. The lock goes when the editor closes, or
 * the tab does, however that happens, and a tab that's waiting then gets it.
 *
 * Where locks aren't available or they fail, the document simply opens, as it did before.
 */
export function useDocLock(id: string): DocLock {
  const [lock, setLock] = useState<DocLock>(() => (canLock() ? 'checking' : 'owned'));

  useEffect(() => {
    if (!canLock()) return;
    const name = `authorsnote-doc:${id}`;
    const stop = new AbortController();
    let release = () => {};
    const hold = () => new Promise<void>((resolve) => {
      release = resolve;
      setLock('owned');
    });
    const fail = () => { if (!stop.signal.aborted) setLock('owned'); };

    navigator.locks.request(name, { ifAvailable: true }, (free) => {
      if (stop.signal.aborted) return undefined;
      if (free) return hold();
      setLock('elsewhere');
      void navigator.locks.request(name, { signal: stop.signal }, async () => {
        // The other tab's last save may be newer than the last this tab heard about. It's read before the editor opens.
        await actions.refreshDoc(id).catch(() => {});
        return hold();
      }).catch(fail);
      return undefined;
    }).catch(fail);

    return () => {
      stop.abort();
      release();
    };
  }, [id]);

  return lock;
}
