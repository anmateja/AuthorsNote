import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { Placeholder } from '@tiptap/extensions';
import { Toolbar } from '../components/Toolbar';
import { EditorContextMenu } from '../components/EditorContextMenu';
import { ExportMenu } from '../components/ExportMenu';
import { ImportButton } from '../components/ImportButton';
import { Icon } from '../components/Icon';
import { baseExtensions } from '../lib/extensions';
import { countWordsInNode } from '../lib/wordcount';
import { CreditTracker, KeepCreditDelete } from '../lib/credit';
import { actions, getState, goalFor, useAppState, type WritingDoc } from '../lib/store';
import { daysInMonth, fmtNum, todayKey } from '../lib/dates';

const SAVE_DELAY_MS = 400;

export function Write() {
  const { id = '' } = useParams();
  const doc = useAppState().docs[id];

  if (!doc) {
    return (
      <div className="page">
        <div className="card">
          <h1 className="page-title">Document not found</h1>
          <p className="muted">It may have been deleted, or it was saved in a different browser.</p>
          <Link className="btn" to="/">Back to home</Link>
        </div>
      </div>
    );
  }
  // Remount the editor whenever the document changes.
  return <DocEditor key={doc.id} doc={doc} />;
}

function DocEditor({ doc }: { doc: WritingDoc }) {
  const location = useLocation();
  const [notice, setNotice] = useState<string | null>((location.state as { notice?: string } | null)?.notice ?? null);
  const [saved, setSaved] = useState(true);
  const timer = useRef<number | undefined>(undefined);
  const editorRef = useRef<Editor | null>(null);
  const tracker = useRef<CreditTracker | null>(null);
  // Credit earned (or lost) since the last save; added to today's total on save.
  const pendingCredit = useRef(0);
  const [live, setLive] = useState({ words: doc.wordCount, pending: 0 });

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const editor = editorRef.current;
    if (!editor) return;
    const json = editor.state.doc.toJSON();
    actions.saveContent(doc.id, json, countWordsInNode(editor.state.doc), pendingCredit.current);
    pendingCredit.current = 0;
    setLive((l) => ({ ...l, pending: 0 }));
    setSaved(true);
  }, [doc.id]);

  const editor = useEditor({
    extensions: [
      ...baseExtensions,
      KeepCreditDelete,
      Placeholder.configure({ placeholder: 'Once upon a time…' }),
    ],
    content: doc.content,
    autofocus: 'end',
    editorProps: { attributes: { class: 'prose', spellcheck: 'true' } },
    onCreate: ({ editor: e }) => {
      editorRef.current = e;
      tracker.current = new CreditTracker(e.state);
      // Content may be normalised on load; re-baseline so that isn't counted as writing.
      actions.rebaseline(doc.id, tracker.current.words);
      setLive({ words: tracker.current.words, pending: 0 });
    },
    onTransaction: ({ editor: e, transaction }) => {
      const t = tracker.current;
      if (!t || !transaction.docChanged) return;
      const today = (getState().daily[todayKey()] ?? 0) + pendingCredit.current;
      pendingCredit.current += t.apply(transaction, e.state, today);
      setLive({ words: t.words, pending: pendingCredit.current });
    },
    onUpdate: ({ editor: e }) => {
      editorRef.current = e;
      setSaved(false);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
    },
  });

  useEffect(() => {
    actions.markOpened(doc.id);
    const onUnload = () => { if (timer.current !== undefined) flush(); };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      if (timer.current !== undefined) flush();
    };
  }, [doc.id, flush]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const { daily, settings } = useAppState();
  // Show today's total including credit not yet saved.
  const todayWords = Math.max(0, (daily[todayKey()] ?? 0) + live.pending);
  const target = Math.ceil(goalFor(settings) / daysInMonth(new Date()));

  return (
    <div className="write-page">
      <div className="write-header">
        <input
          className="title-input"
          defaultValue={doc.title}
          aria-label="Document title"
          onBlur={(e) => actions.renameDoc(doc.id, e.target.value.trim() || 'Untitled document')}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); editor?.commands.focus(); } }}
        />
        <span className={`save-state ${saved ? '' : 'pending'}`}>{saved ? 'Saved to this browser' : 'Saving…'}</span>
        <div className="write-header-actions">
          <ImportButton className="btn ghost"><Icon name="upload" /> Import</ImportButton>
          <ExportMenu getDoc={() => { flush(); return getState().docs[doc.id]; }} />
        </div>
      </div>

      {editor && <Toolbar editor={editor} />}

      {notice && <div className="notice" role="status">{notice}</div>}

      <div className="paper-scroll">
        <div className="paper">
          <EditorContextMenu editor={editor}>
            <EditorContent editor={editor} />
          </EditorContextMenu>
        </div>
      </div>

      <footer className="status-bar" aria-live="polite">
        <span><strong>{fmtNum(live.words)}</strong> words in document</span>
        <span>
          <strong>{fmtNum(todayWords)}</strong> written today
          <span className="progress inline" aria-hidden="true">
            <span style={{ width: `${Math.min(100, Math.max(0, (todayWords / target) * 100))}%` }} />
          </span>
          <span className="muted">{fmtNum(target)} target</span>
        </span>
      </footer>
    </div>
  );
}
