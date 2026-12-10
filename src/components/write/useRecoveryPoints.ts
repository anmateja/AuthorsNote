import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/core';
import { actions, registerFlusher } from '../../lib/store';
import { IDLE_MS, RECOVERY_REASONS } from '../../lib/versions';

/**
 * Recovery points: versions saved without being asked for, when the writer stops for a
 * while, leaves the document, or is about to lose a lot of text. `saveNow` saves the text
 * first, so a point holds what's on the page. `versionsChanged` goes up whenever a version
 * is saved, so lists of versions know to look again.
 */
export function useRecoveryPoints(docId: string, saveNow: () => void) {
  const [versionsChanged, setVersionsChanged] = useState(0);
  // The text has changed since the last recovery point, and the timer for the next.
  const changedSincePoint = useRef(false);
  const idleTimer = useRef<number | undefined>(undefined);

  /** A version was saved some other way. */
  const versionsSaved = useCallback(() => setVersionsChanged((n) => n + 1), []);

  /** Saves a recovery point, in the background, and shows it if the list is open. */
  const keepRecoveryPoint = useCallback((name: string, kept?: { content: JSONContent; wordCount: number }) => {
    void actions.saveRecoveryPoint(docId, name, kept).then((version) => {
      if (version) setVersionsChanged((n) => n + 1);
    });
  }, [docId]);

  /** The writer has stopped for now. If they've changed anything, it's kept. */
  const endOfWriting = useCallback((name: string) => {
    window.clearTimeout(idleTimer.current);
    saveNow();
    if (!changedSincePoint.current) return;
    changedSincePoint.current = false;
    keepRecoveryPoint(name);
  }, [saveNow, keepRecoveryPoint]);

  /** The text changed. If nothing else changes for a while, that's kept. */
  const noteChange = useCallback(() => {
    changedSincePoint.current = true;
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => endOfWriting(RECOVERY_REASONS.idle), IDLE_MS);
  }, [endOfWriting]);

  /** The text as it is now is already in the history, as after a restore, so leaving needn't keep it again. */
  const forgetChanges = useCallback(() => {
    changedSincePoint.current = false;
    window.clearTimeout(idleTimer.current);
  }, []);

  // Lets the desktop app save this editor before the window closes.
  useEffect(() => registerFlusher(() => endOfWriting(RECOVERY_REASONS.closed)), [endOfWriting]);

  // Leaving the document.
  useEffect(() => () => endOfWriting(RECOVERY_REASONS.closed), [endOfWriting]);

  return { versionsChanged, versionsSaved, keepRecoveryPoint, noteChange, forgetChanges };
}
