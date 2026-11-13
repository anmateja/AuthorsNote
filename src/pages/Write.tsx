import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { Placeholder } from '@tiptap/extensions';
import { Toolbar } from '../components/Toolbar';
import { FindBar } from '../components/FindBar';
import { ChatDialog } from '../components/ChatDialog';
import { ChatTip } from '../components/ChatTip';
import { CHAT_EDIT_EVENT, chatRequest, deleteChat, editRequest, saveChat, type ChatRequest } from '../lib/chat';
import { EditorContextMenu } from '../components/EditorContextMenu';
import { ExportMenu, exportToDisk } from '../components/ExportMenu';
import { ImportButton } from '../components/ImportButton';
import { Icon } from '../components/Icon';
import { baseExtensions } from '../lib/extensions';
import { countWords, countWordsInNode } from '../lib/wordcount';
import { CreditTracker, KeepCreditDelete } from '../lib/credit';
import { FindReplace } from '../lib/findReplace';
import { actions, getState, goalFor, registerFlusher, useAppState, type WritingDoc } from '../lib/store';
import { daysInMonth, fmtNum, todayKey } from '../lib/dates';
import { desktop, fileName, isDesktop } from '../lib/desktop';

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
  if (doc.status === 'loading') {
    return <div className="page"><p className="muted">Opening {doc.title}…</p></div>;
  }
  if (doc.status === 'missing') return <MissingFile doc={doc} />;
  // Remount the editor whenever the document changes.
  return <DocEditor key={doc.id} doc={doc} />;
}

/** Desktop: the document's file was moved, renamed or deleted outside the app. */
function MissingFile({ doc }: { doc: WritingDoc }) {
  const navigate = useNavigate();
  const report = (e: unknown) => alert(e instanceof Error ? e.message : String(e));
  return (
    <div className="page">
      <div className="card">
        <h1 className="page-title">Can't find "{doc.title}"</h1>
        <p className="muted">
          The file was moved, renamed or deleted outside NaNo Writer. It was last saved at:
        </p>
        <div className="path-box"><Icon name="file" /> <span>{doc.filePath}</span></div>
        <div className="setting-actions">
          <button className="btn primary" onClick={() => actions.relocate(doc.id).catch(report)}>Find the file…</button>
          <button
            className="btn"
            onClick={() => {
              if (confirm(`Remove "${doc.title}" from your document list?`)) actions.removeFromList(doc.id).then(() => navigate('/'), report);
            }}
          >
            Remove from list
          </button>
        </div>
      </div>
    </div>
  );
}

function DocEditor({ doc }: { doc: WritingDoc }) {
  const location = useLocation();
  const [notice, setNotice] = useState<string | null>((location.state as { notice?: string } | null)?.notice ?? null);
  const [saved, setSaved] = useState(true);
  const [findOpened, setFindOpened] = useState(0); // 0 is closed; goes up each time it's asked for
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
      FindReplace,
      Placeholder.configure({ placeholder: 'Once upon a time…' }),
    ],
    content: doc.content,
    autofocus: 'end',
    editorProps: { attributes: { class: 'prose', spellcheck: 'true' } },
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

  // Set up once the page has mounted, not in onCreate: in development React renders
  // twice and discards one editor, whose onCreate would update a page that never mounted.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editorRef.current = editor;
    tracker.current = new CreditTracker(editor.state);
    // Content may be normalised on load; re-baseline so that isn't counted as writing.
    actions.rebaseline(doc.id, tracker.current.words);
    setLive({ words: tracker.current.words, pending: 0 });
  }, [editor, doc.id]);

  // Lets the desktop app save this editor before the window closes.
  useEffect(() => registerFlusher(() => { if (timer.current !== undefined) flush(); }), [flush]);

  useEffect(() => {
    actions.markOpened(doc.id);
    const onUnload = () => { if (timer.current !== undefined) flush(); };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      if (timer.current !== undefined) flush();
    };
  }, [doc.id, flush]);

  const openFind = useCallback(() => setFindOpened((n) => n + 1), []);

  // The text message form, when it's open, and what it's for.
  const [chatForm, setChatForm] = useState<ChatRequest | null>(null);
  const openChat = useCallback(() => { if (editor) setChatForm(chatRequest(editor)); }, [editor]);
  const closeChat = useCallback(() => { setChatForm(null); editor?.commands.focus(); }, [editor]);

  // The typing tip shows each time the cursor goes into a chat, until the writer
  // ticks "Don't show this again". Closing it hides it until the next time.
  const inChat = useEditorState({ editor, selector: ({ editor: e }) => !!e && e.isActive('chat') });
  const [showChatTip, setShowChatTip] = useState(false);
  useEffect(() => {
    setShowChatTip(!!inChat && !getState().settings.chatTipHidden);
  }, [inChat]);

  // Clicking a chat's sender, time or title opens the form for it. The event
  // bubbles up from the editor to the page, which exists before the editor does.
  const paper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = paper.current;
    if (!editor || !el) return;
    const onEdit = (e: Event) => setChatForm(editRequest(editor, (e as CustomEvent<number>).detail));
    el.addEventListener(CHAT_EDIT_EVENT, onEdit);
    return () => el.removeEventListener(CHAT_EDIT_EVENT, onEdit);
  }, [editor]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        openFind();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openFind]);

  // Desktop File menu: Save, Save As and Export act on this document.
  useEffect(() => {
    if (!desktop) return;
    return desktop.onMenu((command) => {
      if (command === 'save') flush();
      else if (command === 'deleteSelection') editor?.chain().focus().deleteSelection().run();
      else if (command === 'deleteSelectionKeepCredit') editor?.chain().focus().deleteSelectionKeepCredit().run();
      else if (command === 'saveAs') saveAs();
      else if (command === 'export') exportToDisk(() => { flush(); return getState().docs[doc.id]; });
    });
  });

  const saveAs = async () => {
    flush();
    try {
      const path = await actions.saveAs(doc.id);
      if (path) setNotice(`Saved as ${path}`);
    } catch (e) {
      alert(`Couldn't save: ${e instanceof Error ? e.message : e}`);
    }
  };

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);

  // Words in the current selection, or null when nothing is selected.
  const selectedWords = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e || e.state.selection.empty) return null;
      const { from, to } = e.state.selection;
      return countWords(e.state.doc.textBetween(from, to, '\n', '\n'));
    },
  });

  const { daily, settings, projects } = useAppState();
  const project = doc.projectId ? projects[doc.projectId] : undefined;
  // Show today's total including credit not yet saved.
  const todayWords = Math.max(0, (daily[todayKey()] ?? 0) + live.pending);
  const target = Math.ceil(goalFor(settings) / daysInMonth(new Date()));

  return (
    <div className="write-page">
      <div className="write-header">
        {project && <Link className="crumb" to={`/projects/${project.id}`}>{project.name} ›</Link>}
        <input
          className="title-input"
          defaultValue={doc.title}
          aria-label="Document title"
          onBlur={(e) => actions.renameDoc(doc.id, e.target.value.trim() || 'Untitled document')}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); editor?.commands.focus(); } }}
        />
        <span className={`save-state ${saved ? '' : 'pending'}`}>
          {!saved ? 'Saving…' : doc.filePath ? (
            <button className="link-btn" title={`${doc.filePath}
Click to show in folder`} onClick={() => desktop!.showInFolder(doc.filePath!)}>
              Saved to {fileName(doc.filePath)}
            </button>
          ) : 'Saved to this browser'}
        </span>
        <div className="write-header-actions">
          {isDesktop && <button className="btn ghost" onClick={saveAs}>Save as…</button>}
          <ImportButton className="btn ghost"><Icon name="upload" /> Import</ImportButton>
          <ExportMenu getDoc={() => { flush(); return getState().docs[doc.id]; }} />
        </div>
      </div>

      {editor && <Toolbar editor={editor} onNotice={setNotice} onFind={openFind} onChat={openChat} />}

      {editor && findOpened > 0 && (
        <FindBar editor={editor} opened={findOpened} onClose={() => setFindOpened(0)} onNotice={setNotice} />
      )}

      {notice && <div className="notice" role="status">{notice}</div>}

      {editor && showChatTip && !chatForm && (
        <ChatTip
          hidden={settings.chatTipHidden}
          onHiddenChange={actions.setChatTipHidden}
          onClose={() => { setShowChatTip(false); editor.commands.focus(); }}
        />
      )}

      {editor && chatForm && (
        <ChatDialog
          initial={chatForm.initial}
          editing={chatForm.target.kind === 'edit'}
          onClose={closeChat}
          onSave={(chat) => {
            saveChat(editor, chatForm, chat);
            setChatForm(null);
          }}
          onDelete={() => {
            if (chatForm.target.kind === 'edit') deleteChat(editor, chatForm.target.pos);
            setChatForm(null);
            setNotice('Deleted the chat. Press Ctrl+Z to undo.');
          }}
        />
      )}

      <div className="paper-scroll">
        <div className="paper" ref={paper}>
          <EditorContextMenu editor={editor}>
            <EditorContent editor={editor} />
          </EditorContextMenu>
        </div>
      </div>

      <footer className="status-bar" aria-live="polite">
        <span>
          {selectedWords != null ? (
            <><strong>{fmtNum(selectedWords)}</strong> of {fmtNum(live.words)} {live.words === 1 ? 'word' : 'words'} selected</>
          ) : (
            <><strong>{fmtNum(live.words)}</strong> {live.words === 1 ? 'word' : 'words'} in document</>
          )}
        </span>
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
