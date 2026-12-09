import { Fragment, useCallback, useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { JSONContent } from '@tiptap/core';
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
import { SplitMenu } from '../components/SplitMenu';
import { SplitDivider } from '../components/SplitDivider';
import { FocusBanner, FocusControls } from '../components/FocusOverlay';
import { SprintControl } from '../components/SprintControl';
import { SaveVersionDialog } from '../components/SaveVersionDialog';
import { VersionPanel } from '../components/VersionPanel';
import { VersionPreview } from '../components/VersionPreview';
import { sprintActions } from '../lib/sprint';
import { Icon } from '../components/Icon';
import { baseExtensions } from '../lib/extensions';
import { countWords, countWordsInNode } from '../lib/wordcount';
import { takeFromCompose } from '../lib/compose';
import { CreditTracker, isDeletionToKeep, KeepCreditDelete, restoreContent } from '../lib/credit';
import { FindReplace, getFind, setFind } from '../lib/findReplace';
import { contentProblem } from '../lib/contentCheck';
import { actions, getSaveState, getState, goalFor, registerFlusher, useAppStore, useSaveState, type WritingDoc } from '../lib/store';
import { createStore, useStore, type Store } from '../lib/createStore';
import type { MenuCommand } from '../lib/desktop';
import { useDocLock } from '../lib/docLock';
import { daysInMonth, fmtNum, todayKey } from '../lib/dates';
import { desktop, fileName, isDesktop } from '../lib/desktop';
import { ESC_OVERLAYS, FOCUS_SHORTCUT, typewriterDelta } from '../lib/focusMode';
import { IDLE_MS, RECOVERY_REASONS, versionLabel, type Snapshot, type VersionMeta } from '../lib/versions';

const SAVE_DELAY_MS = 400;

/**
 * The editor page. `/write/:id` shows one document. `/write/:id?with=:other`
 * shows two side by side, with `:id` on the left. One toolbar, find bar and
 * status bar are shared, and follow whichever side was last clicked or typed in.
 */
export function Write() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const withId = params.get('with');
  const doc = useAppStore((s) => s.docs[id]);
  const other = useAppStore((s) => (withId && withId !== id ? s.docs[withId] : undefined));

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
  // The second document, if it's a different one that can be opened.
  // A document still being read can join on the left of one being written in, which mustn't close that one's editor.
  if (doc.status === 'loading' && other?.status !== 'ready') {
    return <div className="page"><p className="muted">Opening {doc.title}…</p></div>;
  }
  if (doc.status === 'missing') return <MissingFile doc={doc} />;
  return <Workspace docs={other && other.status !== 'missing' ? [doc, other] : [doc]} />;
}

/** How long a notice stays up. */
const NOTICE_MS = 5000;

/** Where the active side puts the parts of the page that are shared. */
interface Slots { top: HTMLElement | null; bottom: HTMLElement | null }

function Workspace({ docs }: { docs: WritingDoc[] }) {
  const split = docs.length === 2;
  // The side the toolbar, status bar and File menu act on.
  const [activeId, setActiveId] = useState(docs[0].id);
  const active = docs.some((d) => d.id === activeId) ? activeId : docs[0].id;
  const [top, setTop] = useState<HTMLElement | null>(null);
  const [bottom, setBottom] = useState<HTMLElement | null>(null);

  // The left side's share of the width. It follows the divider while dragging, and is saved when let go.
  const [ratio, setRatio] = useState(() => getState().settings.splitRatio);
  const panes = useRef<HTMLDivElement>(null);

  // Focus mode shows only the active side's page. The other editor stays alive, just hidden.
  const [focus, setFocus] = useState(false);
  const typewriter = useAppStore((s) => s.settings.typewriterMode);

  return (
    <div className={`write-page${split ? ' split' : ''}${focus ? ' focus' : ''}${focus && typewriter ? ' typewriter' : ''}`}>
      <div className="write-slot" ref={setTop} />
      <div className="panes" ref={panes} style={split ? { '--split': ratio } as CSSProperties : undefined}>
        {docs.map((doc, i) => (
          // Keyed by document, so an editor keeps its undo history when the other side opens or closes.
          <Fragment key={doc.id}>
            {i === 1 && (
              <SplitDivider ratio={ratio} container={panes} onChange={setRatio} onCommit={(r) => { setRatio(r); actions.setSplitRatio(r); }} />
            )}
            <section
              className={`pane${active === doc.id ? ' active' : ''}`}
              aria-label={split ? `${i === 0 ? 'Left' : 'Right'} document` : undefined}
              onFocusCapture={() => setActiveId(doc.id)}
              onMouseDownCapture={() => setActiveId(doc.id)}
            >
              {doc.status === 'loading' ? (
                <p className="muted pane-loading">Opening {doc.title}…</p>
              ) : (
                <DocPane
                  doc={doc}
                  active={active === doc.id}
                  partnerId={split ? docs[1 - i].id : null}
                  slots={{ top, bottom }}
                  focus={focus}
                  typewriter={typewriter}
                  onFocusMode={setFocus}
                />
              )}
            </section>
          </Fragment>
        ))}
      </div>
      <div className="write-slot" ref={setBottom} />
      {focus && (
        <>
          <FocusBanner />
          <FocusControls typewriter={typewriter} onTypewriter={actions.setTypewriterMode} onExit={() => setFocus(false)} />
        </>
      )}
    </div>
  );
}

/** One side of the page: the editor, once it's safe to open one. */
function DocPane(props: Parameters<typeof DocEditor>[0]) {
  const { doc } = props;
  const lock = useDocLock(doc.id);
  if (lock === 'checking') return <p className="muted pane-loading">Opening {doc.title}…</p>;
  if (lock === 'elsewhere') {
    return (
      <div className="page">
        <div className="card">
          <h1 className="page-title">"{doc.title}" is open in another tab</h1>
          <p className="muted">
            It will open here as soon as you close it there. Keeping it to one tab at a time stops the two
            overwriting each other's work.
          </p>
          <Link className="btn" to="/">Back to home</Link>
        </div>
      </div>
    );
  }
  return <CheckedEditor {...props} />;
}

/** Won't open an editor on text it would show as an empty page, as saving that would lose the real text. */
function CheckedEditor(props: Parameters<typeof DocEditor>[0]) {
  const { doc } = props;
  // Only as it opens: from then on, the text comes from the editor itself.
  const [problem] = useState(() => contentProblem(doc.content));
  if (!problem) return <DocEditor {...props} />;
  return (
    <div className="page">
      <div className="card">
        <h1 className="page-title">Can't open "{doc.title}"</h1>
        <p className="muted">
          It holds something this copy of AuthorsNote doesn't understand, perhaps because it was saved by a newer
          copy. It hasn't been changed. If there's an update, try again after installing it.
        </p>
        <Link className="btn" to="/">Back to home</Link>
      </div>
    </div>
  );
}

/** Desktop: the document's file was moved, renamed or deleted outside the app, or can't be read. */
function MissingFile({ doc }: { doc: WritingDoc }) {
  const navigate = useNavigate();
  const report = (e: unknown) => alert(e instanceof Error ? e.message : String(e));
  if (doc.unreadable) {
    return (
      <div className="page">
        <div className="card">
          <h1 className="page-title">Can't open "{doc.title}"</h1>
          <p className="muted">The file is there, but it couldn't be read. It hasn't been changed.</p>
          <p className="muted">{doc.unreadable}</p>
          <div className="path-box"><Icon name="file" /> <span>{doc.filePath}</span></div>
          <div className="setting-actions">
            <button className="btn primary" onClick={() => actions.reopenDoc(doc.id).catch(report)}>Try again</button>
            <button
              className="btn"
              onClick={() => {
                if (confirm(`Remove "${doc.title}" from your document list? The file stays where it is.`)) actions.removeFromList(doc.id).then(() => navigate('/'), report);
              }}
            >
              Remove from list
            </button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="page">
      <div className="card">
        <h1 className="page-title">Can't find "{doc.title}"</h1>
        <p className="muted">
          The file was moved, renamed or deleted outside AuthorsNote. It was last saved at:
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

/** The words in a document and those not yet saved, which change with every keystroke. */
interface LiveCount { words: number; pending: number }

/**
 * Word counts for the active side. It reads them itself, so that typing redraws
 * this and not the whole editor page.
 */
function StatusBar({ title, editor, live }: { title: string | null; editor: Editor | null; live: Store<LiveCount> }) {
  const words = useStore(live, (s) => s.words);
  const pending = useStore(live, (s) => s.pending);
  const saved = useAppStore((s) => s.daily[todayKey()] ?? 0);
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
  const todayWords = Math.max(0, saved + pending);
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

/**
 * One document: its editor, saving and word credit. While it's the active side
 * it also fills the shared toolbar, find bar, notice and status bar.
 */
function DocEditor({ doc, active, partnerId, slots, focus, typewriter, onFocusMode }: {
  doc: WritingDoc;
  active: boolean;
  /** The document on the other side, when two are showing. */
  partnerId: string | null;
  slots: Slots;
  /** Focus mode is on: only the active side's page shows. */
  focus: boolean;
  /** Typewriter mode, which applies inside focus mode. */
  typewriter: boolean;
  onFocusMode: (on: boolean) => void;
}) {
  const split = partnerId !== null;
  const navigate = useNavigate();
  const location = useLocation();
  const [notice, setNotice] = useState<string | null>((location.state as { notice?: string } | null)?.notice ?? null);
  const [saved, setSaved] = useState(true);
  const saveState = useSaveState(doc.id);
  const [findOpened, setFindOpened] = useState(0); // 0 is closed; goes up each time it's asked for
  const timer = useRef<number | undefined>(undefined);
  const editorRef = useRef<Editor | null>(null);
  const tracker = useRef<CreditTracker | null>(null);
  // Credit earned (or lost) since the last save; added to today's total on save.
  const pendingCredit = useRef(0);
  // Changes with every keystroke, so it's kept out of this component's state. Only the status bar reads it.
  const [live] = useState(() => createStore<LiveCount>({ words: doc.wordCount, pending: 0 }));
  const [versionsChanged, setVersionsChanged] = useState(0);
  // The text has changed since the last recovery point, and the timer for the next.
  const changedSincePoint = useRef(false);
  const idleTimer = useRef<number | undefined>(undefined);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const editor = editorRef.current;
    if (!editor) return;
    const json = editor.state.doc.toJSON();
    actions.saveContent(doc.id, json, countWordsInNode(editor.state.doc), pendingCredit.current);
    pendingCredit.current = 0;
    live.set({ pending: 0 });
    setSaved(true);
  }, [doc.id, live]);

  /** Saves a recovery point, in the background, and shows it if the list is open. */
  const keepRecoveryPoint = useCallback((name: string, kept?: { content: JSONContent; wordCount: number }) => {
    void actions.saveRecoveryPoint(doc.id, name, kept).then((version) => {
      if (version) setVersionsChanged((n) => n + 1);
    });
  }, [doc.id]);

  /** The writer has stopped for now. If they've changed anything, it's kept. */
  const endOfWriting = useCallback((name: string) => {
    window.clearTimeout(idleTimer.current);
    if (timer.current !== undefined) flush();
    if (!changedSincePoint.current) return;
    changedSincePoint.current = false;
    keepRecoveryPoint(name);
  }, [flush, keepRecoveryPoint]);

  const editor = useEditor({
    extensions: [
      ...baseExtensions,
      KeepCreditDelete,
      FindReplace,
      Placeholder.configure({ placeholder: 'Once upon a time…' }),
    ],
    content: doc.content,
    // A document takes the cursor when it opens as the active side, not when it joins on the other one.
    autofocus: active ? 'end' : false,
    editorProps: { attributes: { class: 'prose', spellcheck: 'true' } },
    onTransaction: ({ editor: e, transaction }) => {
      const t = tracker.current;
      if (!t || !transaction.docChanged) return;
      const today = (getState().daily[todayKey()] ?? 0) + pendingCredit.current;
      const wordsBefore = t.words;
      const credit = t.apply(transaction, e.state, today);
      if (isDeletionToKeep(transaction, wordsBefore, t.words)) {
        keepRecoveryPoint(RECOVERY_REASONS.deletion, { content: transaction.before.toJSON(), wordCount: wordsBefore });
      }
      pendingCredit.current += credit;
      sprintActions.record(credit);
      live.set({ words: t.words, pending: pendingCredit.current });
    },
    onUpdate: ({ editor: e }) => {
      editorRef.current = e;
      setSaved(false);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
      changedSincePoint.current = true;
      window.clearTimeout(idleTimer.current);
      idleTimer.current = window.setTimeout(() => endOfWriting(RECOVERY_REASONS.idle), IDLE_MS);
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
    live.set({ words: tracker.current.words, pending: 0 });
    // Catches what a crash, or a browser tab closing, left no time to keep. In the editor's
    // form, not the stored one, so it matches this text if the writer later returns to it.
    keepRecoveryPoint(RECOVERY_REASONS.opened, { content: editor.getJSON(), wordCount: tracker.current.words });
  }, [editor, doc.id, keepRecoveryPoint, live]);

  // Lets the desktop app save this editor before the window closes.
  useEffect(() => registerFlusher(() => endOfWriting(RECOVERY_REASONS.closed)), [endOfWriting]);

  // The Write link in the top bar comes back to the side last worked in.
  useEffect(() => { if (active) actions.markOpened(doc.id); }, [active, doc.id]);

  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (timer.current !== undefined) flush();
      // Has the browser ask before leaving. The desktop app asks in its own way, and this would stop it closing.
      if (!desktop && getSaveState(doc.id) === 'failed') e.preventDefault();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      endOfWriting(RECOVERY_REASONS.closed);
    };
  }, [doc.id, flush, endOfWriting]);

  const openFind = useCallback(() => setFindOpened((n) => n + 1), []);

  // Leaving this side closes its find bar and clears the highlights, since the bar is shared.
  useEffect(() => {
    if (active || !editor || editor.isDestroyed) return;
    setFindOpened(0);
    if (getFind(editor.state).query) setFind(editor, { query: '' });
  }, [active, editor]);

  // If this side was chosen by clicking its background while the cursor was in
  // the other document, bring the cursor here, so typing goes where the toolbar points.
  useEffect(() => {
    if (!active || !editor || editor.isDestroyed) return;
    const focused = document.activeElement;
    if (focused?.closest('.ProseMirror') && !editor.view.dom.contains(focused)) editor.commands.focus();
  }, [active, editor]);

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
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        openFind();
      } else if (!isDesktop && (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        // The desktop app has this as View › Focus mode, whose shortcut gets here as a menu command instead.
        e.preventDefault();
        onFocusMode(!focus);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openFind, active, focus, onFocusMode]);

  // Esc leaves focus mode, unless something else is using it: the find bar, a dialog or a menu. This looks
  // as the key goes down, before those close themselves, so the same press doesn't do both.
  useEffect(() => {
    if (!active || !focus) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector(ESC_OVERLAYS)) onFocusMode(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [active, focus, onFocusMode]);

  // The cursor goes into the page as focus mode starts, and back there as it ends, since the
  // button that was clicked is gone.
  const wasFocused = useRef(focus);
  useEffect(() => {
    if (wasFocused.current === focus) return;
    wasFocused.current = focus;
    if (active && editor && !editor.isDestroyed) editor.commands.focus();
  }, [focus, active, editor]);

  // Opening or closing a side removes the button that was clicked, which would leave the
  // cursor nowhere. It goes back where it was, without moving the page. If the cursor is
  // somewhere else, such as the title, it stays there.
  const wasSplit = useRef(split);
  useEffect(() => {
    if (wasSplit.current === split) return;
    wasSplit.current = split;
    const nowhere = !document.activeElement || document.activeElement === document.body;
    if (active && nowhere && editor && !editor.isDestroyed) editor.commands.focus(null, { scrollIntoView: false });
  }, [split, active, editor]);

  // Typewriter mode: the line being written stays at one height, and the page moves instead.
  // Typing and moving with the keys do this; clicking doesn't, so the page stays where it was put.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !active || !focus || !typewriter) return;
    const scroller = editor.view.dom.closest<HTMLElement>('.paper-scroll');
    if (!scroller) return;
    let byKeyboard = false;
    const centre = () => {
      try {
        const { top, bottom } = editor.view.coordsAtPos(editor.state.selection.head);
        const box = scroller.getBoundingClientRect();
        const delta = typewriterDelta((top + bottom) / 2, box.top, box.height);
        if (delta) scroller.scrollTop += delta;
      } catch { /* the page isn't laid out yet */ }
    };
    const onKeyDown = () => { byKeyboard = true; };
    const onPointerDown = () => { byKeyboard = false; };
    const onSelection = () => { if (byKeyboard) centre(); };
    const dom = editor.view.dom;
    dom.addEventListener('keydown', onKeyDown);
    dom.addEventListener('pointerdown', onPointerDown);
    editor.on('selectionUpdate', onSelection);
    editor.on('update', centre);
    centre();
    return () => {
      dom.removeEventListener('keydown', onKeyDown);
      dom.removeEventListener('pointerdown', onPointerDown);
      editor.off('selectionUpdate', onSelection);
      editor.off('update', centre);
    };
  }, [editor, active, focus, typewriter]);

  // ---------- version history ----------
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [preview, setPreview] = useState<{ version: VersionMeta; snapshot: Snapshot; comparing: boolean } | null>(null);
  // The save dialog, when it's open, with the versions to check its name against.
  const [namingVersion, setNamingVersion] = useState<VersionMeta[] | null>(null);
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const saveNow = () => { if (timer.current !== undefined) flush(); };

  const openSaveVersion = async () => {
    // The name check is only a courtesy, so failing to list versions doesn't stop the dialog.
    setNamingVersion(await actions.listVersions(doc.id).catch(() => []));
  };

  const closeSaveVersion = useCallback(() => {
    setNamingVersion(null);
    editor?.commands.focus();
  }, [editor]);

  const saveVersion = async (details: { name: string; note: string }) => {
    closeSaveVersion();
    saveNow();
    try {
      await actions.saveVersion(doc.id, details);
      setVersionsChanged((n) => n + 1);
      setNotice(details.name ? `Saved the version "${details.name}".` : 'Saved a version.');
    } catch (e) {
      setNotice(`Couldn't save the version, but your document is still being saved as normal. ${message(e)}`);
    }
  };

  const previewVersion = async (version: VersionMeta, comparing = false) => {
    try {
      const snapshot = await actions.readVersion(doc.id, version.id);
      if (editor) editor.schema.nodeFromJSON(snapshot.content).check();
      setPreview({ version, snapshot, comparing });
    } catch (e) {
      setNotice(`Couldn't open that version: ${message(e)}`);
    }
  };

  /**
   * Keeps the current text as a recovery point, then replaces it with the version
   * in one undoable step. Typing is paused meanwhile, so nothing written during
   * the wait can fall between the recovery point and the restore.
   */
  const restoreVersion = async (version: VersionMeta) => {
    const e = editorRef.current;
    if (!e) return;
    const label = versionLabel(version);
    e.setEditable(false, false);
    try {
      saveNow();
      const snapshot = await actions.readVersion(doc.id, version.id);
      // Checked again by restoreContent, but this way a bad version is found before anything is saved.
      e.schema.nodeFromJSON(snapshot.content).check();
      await actions.saveVersion(doc.id, { kind: 'recovery', name: `Before restoring "${label}"` });
      if (e.isDestroyed) return;
      restoreContent(e, snapshot.content);
      // The restored text is already in the history, so leaving now needn't keep it again.
      changedSincePoint.current = false;
      window.clearTimeout(idleTimer.current);
      setPreview(null);
      setVersionsChanged((n) => n + 1);
      setNotice(`Restored "${label}". Press Ctrl+Z to undo. Today's word count hasn't changed.`);
    } catch (err) {
      setNotice(`Couldn't restore that version, so your document hasn't changed. ${message(err)}`);
    } finally {
      if (!e.isDestroyed) {
        e.setEditable(true, false);
        e.commands.focus();
      }
    }
  };

  /**
   * Applies a finished composition the way a restore is applied: one undoable step that
   * earns no credit. A saved version on each side of it means the writer can always find
   * both. If it fails before the step, the document is unchanged and the composition stays.
   */
  const applyComposed = async (e: Editor, content: JSONContent) => {
    e.setEditable(false, false);
    try {
      saveNow();
      e.schema.nodeFromJSON(content).check();
      await actions.saveVersion(doc.id, { name: 'Before composing' });
      if (e.isDestroyed) return;
      restoreContent(e, content);
      changedSincePoint.current = false;
      window.clearTimeout(idleTimer.current);
      saveNow();
      setVersionsChanged((n) => n + 1);
      await actions.endCompose(doc.id).catch(() => {});
      try {
        await actions.saveVersion(doc.id, { name: 'After composing' });
        setVersionsChanged((n) => n + 1);
        setNotice("Your new draft is ready. Press Ctrl+Z to undo. Today's word count hasn't changed. Read it through, and use Find and replace for any names that changed.");
      } catch (err) {
        setNotice(`Your new draft is ready, but the version "After composing" couldn't be saved. ${message(err)}`);
      }
    } catch (err) {
      setNotice(`Couldn't apply your new draft, so your document hasn't changed. Your choices are still saved. ${message(err)}`);
    } finally {
      if (!e.isDestroyed) {
        e.setEditable(true, false);
        e.commands.focus();
      }
    }
  };

  useEffect(() => {
    if (!editor) return;
    const composed = takeFromCompose(doc.id);
    if (composed) void applyComposed(editor, composed);
    // Once, when the editor is ready: this takes the draft, so there's nothing to do on later renders.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  const saveAs = async () => {
    flush();
    try {
      const path = await actions.saveAs(doc.id);
      if (path) setNotice(`Saved as ${path}`);
    } catch (e) {
      alert(`Couldn't save: ${e instanceof Error ? e.message : e}`);
    }
  };

  // Desktop File menu: Save, Save As and Export act on this document, while it's the active side.
  const onMenuCommand = useEffectEvent((command: MenuCommand) => {
    if (command === 'save') flush();
    else if (command === 'deleteSelection') editor?.chain().focus().deleteSelection().run();
    else if (command === 'deleteSelectionKeepCredit') editor?.chain().focus().deleteSelectionKeepCredit().run();
    else if (command === 'focus') onFocusMode(!focus);
    else if (command === 'saveAs') saveAs();
    else if (command === 'saveVersion') void openSaveVersion();
    else if (command === 'versions') setVersionsOpen((open) => !open);
    else if (command === 'export') exportToDisk(() => { flush(); return getState().docs[doc.id]; });
  });
  useEffect(() => {
    if (!desktop || !active) return;
    return desktop.onMenu(onMenuCommand);
  }, [active]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(t);
  }, [notice]);

  const chatTipHidden = useAppStore((s) => s.settings.chatTipHidden);
  const project = useAppStore((s) => (doc.projectId ? s.projects[doc.projectId] : undefined));

  const header = (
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
        {!saved || saveState === 'saving' ? 'Saving…' : saveState === 'failed' ? <span className="save-failed">Not saved</span> : doc.filePath ? (
          <button className="link-btn" title={`${doc.filePath}
Click to show in folder`} onClick={() => desktop!.showInFolder(doc.filePath!)}>
            Saved to {fileName(doc.filePath)}
          </button>
        ) : 'Saved to this browser'}
      </span>
      <div className="write-header-actions">
        {isDesktop && <button className="btn ghost" onClick={saveAs}>Save as…</button>}
        {!split && <ImportButton className="btn ghost"><Icon name="upload" /> Import</ImportButton>}
        <button
          className="btn ghost"
          title={`Versions: save and return to earlier versions of this document${isDesktop ? ' (F5 saves one)' : ''}`}
          aria-label={split ? 'Versions' : undefined}
          aria-pressed={versionsOpen}
          onClick={() => setVersionsOpen((open) => !open)}
        >
          <Icon name="history" />{!split && ' Versions'}
        </button>
        <ExportMenu getDoc={() => { flush(); return getState().docs[doc.id]; }} label={split ? '' : undefined} className={split ? 'btn ghost' : undefined} />
        <button
          className="btn ghost"
          title={`Focus mode: hide everything but the page (${FOCUS_SHORTCUT})`}
          aria-label={split ? 'Focus mode' : undefined}
          onClick={() => onFocusMode(true)}
        >
          <Icon name="focus" />{!split && ' Focus'}
        </button>
        {split ? (
          <button
            className="btn ghost"
            title="Close this side"
            aria-label={`Close ${doc.title}`}
            onClick={() => navigate(`/write/${partnerId}`)}
          >
            <Icon name="close" />
          </button>
        ) : (
          <SplitMenu docId={doc.id} />
        )}
      </div>
    </div>
  );

  // The shared parts of the page, which the active side fills.
  const top = (
    <>
      {!split && !focus && header}
      {editor && !focus && <Toolbar editor={editor} onNotice={setNotice} onFind={openFind} onChat={openChat} />}
      {editor && findOpened > 0 && (
        <FindBar
          editor={editor}
          opened={findOpened}
          onClose={() => setFindOpened(0)}
          onNotice={setNotice}
          onBeforeReplaceAll={() => {
            if (timer.current !== undefined) flush();
            keepRecoveryPoint(RECOVERY_REASONS.replaceAll);
          }}
        />
      )}
      {/* The holder has no height, so the notice floats over the page instead of moving it down. */}
      {notice && <div className="notice-holder"><div className="notice" role="status">{notice}</div></div>}
    </>
  );

  return (
    <>
      {active && slots.top && createPortal(top, slots.top)}
      {split && !focus && header}

      {editor && active && !focus && showChatTip && !chatForm && (
        <ChatTip
          hidden={chatTipHidden}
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

      {namingVersion && (
        <SaveVersionDialog
          heading="Save version"
          saveLabel="Save version"
          existing={namingVersion}
          onSave={saveVersion}
          onClose={closeSaveVersion}
        />
      )}

      <div className="doc-body">
        {preview && !focus && (
          <VersionPreview
            key={preview.version.id}
            version={preview.version}
            snapshot={preview.snapshot}
            docId={doc.id}
            comparing={preview.comparing}
            refresh={versionsChanged}
            revision={doc.updatedAt}
            getCurrent={() => editorRef.current?.state.doc.toJSON() ?? null}
            onToggleCompare={() => setPreview({ ...preview, comparing: !preview.comparing })}
            onRestore={() => restoreVersion(preview.version)}
            onClose={() => setPreview(null)}
          />
        )}
        <div className="paper-scroll">
          <div className="paper" ref={paper}>
            <EditorContextMenu editor={editor}>
              <EditorContent editor={editor} />
            </EditorContextMenu>
          </div>
        </div>
        {versionsOpen && !focus && (
          <VersionPanel
            docId={doc.id}
            refresh={versionsChanged}
            previewingId={preview?.version.id ?? null}
            onSaveNew={openSaveVersion}
            onCompose={() => { saveNow(); navigate(`/compose/${doc.id}`); }}
            onPreview={(version) => previewVersion(version)}
            onCompare={(version) => previewVersion(version, true)}
            onRestore={restoreVersion}
            onClose={() => { setVersionsOpen(false); setPreview(null); }}
            onError={setNotice}
          />
        )}
      </div>

      {active && !focus && slots.bottom && createPortal(<StatusBar title={split ? doc.title : null} editor={editor} live={live} />, slots.bottom)}
    </>
  );
}
