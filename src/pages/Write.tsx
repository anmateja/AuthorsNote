import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { Placeholder } from '@tiptap/extensions';
import { Toolbar } from '../components/Toolbar';
import { ExportMenu } from '../components/ExportMenu';
import { ImportButton } from '../components/ImportButton';
import { Icon } from '../components/Icon';
import { baseExtensions } from '../lib/extensions';
import { countWordsInNode } from '../lib/wordcount';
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

  // Persist the editor's current content. The difference from the last saved
  // word count is added to today's tally, so deleting words subtracts from it.
  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const editor = editorRef.current;
    if (!editor) return;
    const json = editor.state.doc.toJSON();
    actions.saveContent(doc.id, json, countWordsInNode(editor.state.doc));
    setSaved(true);
  }, [doc.id]);

  const editor = useEditor({
    extensions: [
      ...baseExtensions,
      Placeholder.configure({ placeholder: 'Once upon a time…' }),
    ],
    content: doc.content,
    autofocus: 'end',
    editorProps: { attributes: { class: 'prose', spellcheck: 'true' } },
    onCreate: ({ editor: e }) => {
      editorRef.current = e;
      // Content may be normalised on load; re-baseline so that isn't counted as writing.
      actions.rebaseline(doc.id, countWordsInNode(e.state.doc));
    },
    onUpdate: ({ editor: e }) => {
      editorRef.current = e;
      setSaved(false);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
    },
  });

  // Live word count of the document (counted on every change).
  const liveCount = useEditorState({
    editor,
    selector: ({ editor: e }) => (e ? countWordsInNode(e.state.doc) : doc.wordCount),
  }) ?? doc.wordCount;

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
  // Show today's total including words typed since the last save.
  const pending = liveCount - (getState().docs[doc.id]?.wordCount ?? liveCount);
  const todayWords = (daily[todayKey()] ?? 0) + pending;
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
          <EditorContent editor={editor} />
        </div>
      </div>

      <footer className="status-bar" aria-live="polite">
        <span><strong>{fmtNum(liveCount)}</strong> words in document</span>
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
