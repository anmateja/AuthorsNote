import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/react';
import { sprintActions } from '../../lib/sprint';
import { countWordsInNode } from '../../lib/wordcount';
import { CreditTracker } from '../../lib/credit';
import { actions, getSaveState, getState, owedCredit } from '../../lib/store';
import { createStore } from '../../lib/createStore';
import { todayKey } from '../../lib/dates';
import { desktop } from '../../lib/desktop';
import type { LiveCount } from './StatusBar';

const SAVE_DELAY_MS = 400;

/**
 * Saves an editor's text a moment after each change, with the words it has earned
 * (see CreditTracker). The editor calls `track` on each transaction and `edited` on
 * each update, and `start` once it's on the page.
 */
export function useAutosave(docId: string, initialWords: number) {
  // Whether everything typed has been handed to the store. See WriteHeader for what reaches storage.
  const [saved, setSaved] = useState(true);
  const timer = useRef<number | undefined>(undefined);
  const editorRef = useRef<Editor | null>(null);
  const tracker = useRef<CreditTracker | null>(null);
  // Credit earned (or lost) since the last save; added to today's total on save.
  const pendingCredit = useRef(0);
  // Changes with every keystroke, so it's kept out of React state. Only the status bar reads it.
  const [live] = useState(() => createStore<LiveCount>({ words: initialWords, pending: 0 }));

  /** Saves now. */
  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const editor = editorRef.current;
    if (!editor) return;
    const json = editor.state.doc.toJSON();
    actions.saveContent(docId, json, countWordsInNode(editor.state.doc), pendingCredit.current);
    pendingCredit.current = 0;
    live.set({ pending: 0 });
    setSaved(true);
  }, [docId, live]);

  /** Saves now if a save is waiting. */
  const saveNow = useCallback(() => { if (timer.current !== undefined) flush(); }, [flush]);

  /**
   * The editor is on the page. Gives its word count, which becomes the document's: content may
   * be normalised on load, and re-baselining means that isn't counted as writing.
   */
  const start = useCallback((editor: Editor) => {
    editorRef.current = editor;
    tracker.current = new CreditTracker(editor.state);
    actions.rebaseline(docId, tracker.current.words);
    live.set({ words: tracker.current.words, pending: 0 });
    return tracker.current.words;
  }, [docId, live]);

  /** Credits a change to the text. Gives the word count before and after it, or null if the text didn't change. */
  const track = useCallback((transaction: Transaction, state: EditorState) => {
    const t = tracker.current;
    if (!t || !transaction.docChanged) return null;
    const today = (getState().daily[todayKey()] ?? 0) + owedCredit.get().total + pendingCredit.current;
    const wordsBefore = t.words;
    const credit = t.apply(transaction, state, today);
    pendingCredit.current += credit;
    sprintActions.record(credit);
    live.set({ words: t.words, pending: pendingCredit.current });
    return { wordsBefore, wordsAfter: t.words };
  }, [live]);

  /** The text changed: save it once typing pauses. */
  const edited = useCallback((editor: Editor) => {
    editorRef.current = editor;
    setSaved(false);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
  }, [flush]);

  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (timer.current !== undefined) flush();
      // Has the browser ask before leaving. The desktop app asks in its own way, and this would stop it closing.
      if (!desktop && getSaveState(docId) === 'failed') e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [docId, flush]);

  return { saved, live, editorRef, flush, saveNow, start, track, edited };
}
