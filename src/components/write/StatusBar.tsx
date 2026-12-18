import { useEditorState, type Editor } from '@tiptap/react';
import { SprintControl } from '../SprintControl';
import { countWords } from '../../lib/wordcount';
import { goalFor, owedCredit, useAppStore } from '../../lib/store';
import { useStore, type Store } from '../../lib/createStore';
import { daysInMonth, fmtNum, todayKey } from '../../lib/dates';

/** The words in a document and those not yet saved, which change with every keystroke. */
export interface LiveCount { words: number; pending: number }

/**
 * Word counts for the active side. It reads them itself, so that typing redraws
 * this and not the whole editor page.
 */
export function StatusBar({ title, editor, live }: { title: string | null; editor: Editor | null; live: Store<LiveCount> }) {
  const words = useStore(live, (s) => s.words);
  const pending = useStore(live, (s) => s.pending);
  const saved = useAppStore((s) => s.daily[todayKey()] ?? 0);
  // Words in text that is still being saved count already.
  const owed = useStore(owedCredit, (s) => s.total);
  const settings = useAppStore((s) => s.settings);
  // Words in the current selection, or null when nothing is selected.
  const selectedWords = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e || e.state.selection.empty) return null;
      const { from, to } = e.state.selection;
      return countWords(e.state.doc.textBetween(from, to, '\n', '\n'));
    },
  });
  // Show today's total including credit not yet saved.
  const todayWords = Math.max(0, saved + owed + pending);
  // oxlint-disable-next-line react/purity -- "today" has to be worked out afresh, or the page goes stale overnight.
  const target = Math.ceil(goalFor(settings) / daysInMonth(new Date()));

  return (
    <footer className="status-bar" aria-live="polite">
      <span>
        {title !== null && <span className="status-doc">{title}</span>}
        {selectedWords != null ? (
          <><strong>{fmtNum(selectedWords)}</strong> of {fmtNum(words)} {words === 1 ? 'word' : 'words'} selected</>
        ) : (
          <><strong>{fmtNum(words)}</strong> {words === 1 ? 'word' : 'words'} in document</>
        )}
      </span>
      {/* The clock changes every second, so it's kept out of what the status bar announces. */}
      <span aria-live="off"><SprintControl placement="up" /></span>
      <span>
        <strong>{fmtNum(todayWords)}</strong> written today
        <span className="progress inline" aria-hidden="true">
          <span style={{ width: `${Math.min(100, Math.max(0, (todayWords / target) * 100))}%` }} />
        </span>
        <span className="muted">{fmtNum(target)} target</span>
      </span>
    </footer>
  );
}
