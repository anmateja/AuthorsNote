import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { JSONContent } from '@tiptap/core';
import {
  buildDraft, findDuplicates, isSceneBreak, scenesOf, undecided, type Alignment, type Choice, type Choices, type Correction, type Duplicate, type Row,
} from '../lib/align';
import { runAlignment } from '../lib/alignRun';
import { compareWords, nodeText } from '../lib/compare';
import { handToEditor, type ComposeSession, type ComposeView } from '../lib/compose';
import { fmtNum } from '../lib/dates';
import { actions, useAppState, type WritingDoc } from '../lib/store';
import { versionLabel, type VersionMeta } from '../lib/versions';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Builds a new draft of a document from two others, by choosing between them passage
 * by passage or scene by scene. The writer makes every choice that matters, and a
 * passage left alone counts as the base, so this helps without getting in the way.
 * Every choice is saved as it's made, against the composition's own copies of the drafts.
 */
export function Compose() {
  const { id } = useParams();
  const { docs } = useAppState();
  const doc = id ? docs[id] : undefined;
  const ready = doc && doc.status !== 'loading' && doc.status !== 'missing';
  const [session, setSession] = useState<ComposeSession | null | undefined>(undefined);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    let stale = false;
    setSession(undefined);
    setFailed(null);
    actions.readCompose(doc.id).then(
      (found) => { if (!stale) setSession(found); },
      (e) => { if (!stale) setFailed(message(e)); },
    );
    return () => { stale = true; };
  }, [ready, doc?.id]);

  if (!doc) return <div className="page"><p>This document isn't in your list. <Link to="/">Back to your documents</Link></p></div>;
  if (!ready) return <div className="page"><p className="muted">Loading…</p></div>;
  if (failed) {
    return (
      <div className="page">
        <h1 className="page-title">Compose a new draft</h1>
        <p role="alert">Couldn't open this composition: {failed}</p>
        <div className="compose-actions">
          <Link className="btn" to={`/write/${doc.id}`}>Back to writing</Link>
          <button className="btn" onClick={() => { if (confirm('Start over? The choices saved for this composition will be lost.')) actions.endCompose(doc.id).then(() => { setFailed(null); setSession(null); }, (e) => setFailed(message(e))); }}>Start over</button>
        </div>
      </div>
    );
  }
  if (session === undefined) return <div className="page"><p className="muted">Loading…</p></div>;
  if (!session) return <ComposeSetup doc={doc} onStarted={setSession} />;
  return <ComposeWorkspace key={session.sources.startedAt} doc={doc} session={session} onStartOver={() => setSession(null)} />;
}

// ---------- choosing the drafts ----------

const CURRENT = 'current';

function ComposeSetup({ doc, onStarted }: { doc: WritingDoc; onStarted: (session: ComposeSession) => void }) {
  const { docs } = useAppState();
  const [versions, setVersions] = useState<VersionMeta[] | null>(null);
  const [base, setBase] = useState(CURRENT);
  const [other, setOther] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    let stale = false;
    actions.listVersions(doc.id).then(
      (list) => { if (!stale) setVersions(list); },
      (e) => { if (!stale) { setVersions([]); setProblem(`Couldn't list this document's versions: ${message(e)}`); } },
    );
    return () => { stale = true; };
  }, [doc.id]);

  const otherDocs = Object.values(docs)
    .filter((d) => d.id !== doc.id && d.status !== 'loading' && d.status !== 'missing')
    .sort((a, b) => a.title.localeCompare(b.title));

  const describe = (choice: string) => {
    if (choice === CURRENT) return `"${doc.title}" as it is now`;
    if (choice.startsWith('doc:')) return `"${docs[choice.slice(4)]?.title}"`;
    const version = versions?.find((v) => `version:${v.id}` === choice);
    return version ? `The version "${versionLabel(version)}"` : '';
  };

  const read = async (choice: string): Promise<JSONContent> => {
    if (choice === CURRENT) return doc.content;
    if (choice.startsWith('doc:')) return docs[choice.slice(4)].content;
    return (await actions.readVersion(doc.id, choice.slice(8))).content;
  };

  const start = async () => {
    setStarting(true);
    setProblem(null);
    try {
      const [baseContent, otherContent] = await Promise.all([read(base), read(other)]);
      onStarted(await actions.startCompose(doc.id, { label: describe(base), content: baseContent }, { label: describe(other), content: otherContent }));
    } catch (e) {
      setProblem(`Couldn't start composing, so nothing has changed. ${message(e)}`);
      setStarting(false);
    }
  };

  const versionOptions = versions?.map((v) => <option key={v.id} value={`version:${v.id}`}>{versionLabel(v)} ({fmtNum(v.wordCount)} words)</option>);

  return (
    <div className="page compose-setup">
      <h1 className="page-title">Compose a new draft</h1>
      <p className="muted">
        See two drafts passage by passage, and choose what to keep from each. Your choices are saved as you go, so you can
        stop and come back. When you finish, the result replaces the text of "{doc.title}", with a saved version kept from before.
      </p>
      <div className="card compose-sources">
        <div className="field">
          <label htmlFor="compose-base">Base draft</label>
          <select id="compose-base" aria-describedby="compose-base-hint" value={base} onChange={(e) => setBase(e.target.value)}>
            <option value={CURRENT}>The document as it is now ({fmtNum(doc.wordCount)} words)</option>
            {versionOptions}
          </select>
          <small id="compose-base-hint" className="muted">What you get for anything you don't choose. The new draft takes its page format from this one.</small>
        </div>
        <div className="field">
          <label htmlFor="compose-other">Other draft</label>
          <select id="compose-other" aria-describedby="compose-other-hint" value={other} onChange={(e) => setOther(e.target.value)}>
            <option value="" disabled>Choose a draft…</option>
            <option value={CURRENT} disabled={base === CURRENT}>The document as it is now ({fmtNum(doc.wordCount)} words)</option>
            {versions && versions.length > 0 && <optgroup label="Versions of this document">{versionOptions}</optgroup>}
            {otherDocs.length > 0 && (
              <optgroup label="Other documents">
                {otherDocs.map((d) => <option key={d.id} value={`doc:${d.id}`}>{d.title} ({fmtNum(d.wordCount)} words)</option>)}
              </optgroup>
            )}
          </select>
          <small id="compose-other-hint" className="muted">To combine three drafts, compose twice.</small>
        </div>
        {base === other && other !== '' && <p role="alert">Choose two different drafts.</p>}
        {problem && <p role="alert">{problem}</p>}
        <div className="compose-actions">
          <Link className="btn" to={`/write/${doc.id}`}>Cancel</Link>
          <button className="btn primary" disabled={!other || base === other || !versions || starting} onClick={start}>
            {starting ? 'Starting…' : 'Start composing'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- showing a passage ----------

const CHOICES: { value: Choice; label: string }[] = [
  { value: 'base', label: 'Base' },
  { value: 'other', label: 'Other' },
  { value: 'both', label: 'Both' },
  { value: 'neither', label: 'Neither' },
];

const blockText = (node: JSONContent) => (node.type === 'horizontalRule' ? '— a dividing line —' : nodeText(node));
const blocksText = (nodes: JSONContent[]) => nodes.map(blockText).join('\n\n');
const opening = (text: string, words = 12) => {
  const all = text.split(/\s+/).filter(Boolean);
  return all.length > words ? `${all.slice(0, words).join(' ')}…` : all.join(' ');
};

function kindLabel(row: Row, sameWords: boolean): string {
  if (row.movedTo !== undefined) return 'Probably moved: this is in a different place in the other draft';
  if (row.movedFrom !== undefined) return 'Probably moved: this is in a different place in the base';
  switch (row.kind) {
    case 'baseOnly': return 'Only in the base';
    case 'otherOnly': return 'Only in the other draft';
    case 'joined': return row.other.length === 1 ? 'Paragraphs joined into one' : 'Paragraphs joined and changed';
    case 'split': return 'One paragraph split in the other draft';
    case 'break': return 'A different scene break';
    case 'rewritten': return 'Probably the same passage, rewritten';
    default: return sameWords ? 'Same words, different formatting' : 'Changed';
  }
}

/** One side of a passage. Words only on this side are marked, with a label for screen readers. */
function SideText({ label, text, changes, side }: {
  label: string;
  text: string;
  changes: ReturnType<typeof compareWords> | null;
  side: 'removed' | 'added';
}) {
  return (
    <div className="compose-side">
      <div className="compose-side-label">{label}</div>
      {!text ? <p className="muted compose-text">Nothing here</p> : (
        <p className="compose-text">
          {changes ? changes.map((change, at) => {
            if (change.kind === 'same') return <span key={at}>{change.text}</span>;
            if (change.kind !== side) return null;
            return side === 'removed'
              ? <del key={at} className="diff-removed"><span className="sr-only">only in the base: </span>{change.text}</del>
              : <ins key={at} className="diff-added"><span className="sr-only">only in the other draft: </span>{change.text}</ins>;
          }) : text}
        </p>
      )}
    </div>
  );
}

const ChoiceGroup = memo(function ChoiceGroup({ name, legend, choice, onChoose, keepsSideOnly }: {
  name: string;
  legend: string;
  choice: Choice | null;
  onChoose: (choice: Choice) => void;
  /** The passage is only on one side, which says what Base and Other mean for it. */
  keepsSideOnly?: 'base' | 'other';
}) {
  const hint = (value: Choice) => {
    if (keepsSideOnly === 'base') return value === 'other' ? ' (leaves it out)' : '';
    if (keepsSideOnly === 'other') return value === 'base' ? ' (leaves it out)' : '';
    return '';
  };
  return (
    <fieldset className="compose-choices">
      <legend className="sr-only">{legend}</legend>
      {CHOICES.map(({ value, label }, at) => (
        <label key={value} className={choice === value ? 'chosen' : undefined} title={`Press ${at + 1}`}>
          <input type="radio" name={name} value={value} checked={choice === value} onChange={() => onChoose(value)} />
          {label}{hint(value)}
        </label>
      ))}
    </fieldset>
  );
});

const Passage = memo(function Passage({ row, rows, base, other, choice, duplicate, onChoose, onCorrect }: {
  row: Row;
  /** Every passage, for offering a match. */
  rows: Row[];
  base: JSONContent[];
  other: JSONContent[];
  choice: Choice | null;
  duplicate?: Duplicate;
  onChoose: (key: string, choice: Choice) => void;
  onCorrect: (correction: Correction) => void;
}) {
  const [matching, setMatching] = useState(false);
  const baseText = useMemo(() => blocksText(row.base.map((i) => base[i])), [row, base]);
  const otherText = useMemo(() => blocksText(row.other.map((j) => other[j])), [row, other]);
  const changes = useMemo(() => (baseText && otherText ? compareWords(baseText, otherText) : null), [baseText, otherText]);
  const label = kindLabel(row, baseText === otherText);

  const lone = row.base.length === 0 || row.other.length === 0;
  const movedPartner = row.movedTo !== undefined || row.movedFrom !== undefined;
  // Only worked out once it's asked for: a long draft has hundreds of these.
  const partners = useMemo(() => {
    if (!matching) return [];
    return rows.filter((candidate) => (row.base.length ? !candidate.base.length && candidate.other.length : !candidate.other.length && candidate.base.length));
  }, [matching, rows, row]);

  const separate = () => {
    if (row.movedTo !== undefined) onCorrect({ type: 'separate', base: row.base, other: [row.movedTo] });
    else if (row.movedFrom !== undefined) onCorrect({ type: 'separate', base: [row.movedFrom], other: row.other });
    else onCorrect({ type: 'separate', base: row.base, other: row.other });
  };
  const match = (key: string) => {
    const partner = partners.find((candidate) => candidate.key === key);
    if (!partner) return;
    onCorrect(row.base.length ? { type: 'match', base: row.base, other: partner.other } : { type: 'match', base: partner.base, other: row.other });
    setMatching(false);
  };
  const start = (candidate: Row) => blocksText(row.base.length ? candidate.other.map((j) => other[j]) : candidate.base.map((i) => base[i]));

  return (
    <section className="compose-card card" tabIndex={-1} aria-label={`${label}: ${opening(baseText || otherText, 8)}`}>
      <div className="compose-card-head">
        <span className="compose-kind">{row.matchedByWriter ? 'You matched these' : label}</span>
        <ChoiceGroup
          name={`choice-${row.key}`}
          legend={`Which to keep: ${opening(baseText || otherText, 8)}`}
          choice={choice}
          onChoose={(value) => onChoose(row.key, value)}
          keepsSideOnly={!row.other.length ? 'base' : !row.base.length ? 'other' : undefined}
        />
      </div>
      <div className="compose-sides">
        <SideText label="Base" text={baseText} changes={changes} side="removed" />
        <SideText label="Other" text={otherText} changes={changes} side="added" />
      </div>
      {duplicate && (
        <p className="compose-warning">
          {duplicate.reason === 'moved' ? 'Likely duplicate: this passage is kept in both of its places.' : `Likely duplicate: "${opening(duplicate.text)}" is also kept in another passage.`}
        </p>
      )}
      <div className="compose-card-foot">
        {(!lone || movedPartner) && <button className="link-btn" onClick={separate}>Not the same passage</button>}
        {lone && !matching && <button className="link-btn" onClick={() => setMatching(true)}>Match with…</button>}
        {lone && matching && (
          <div className="compose-match">
            <select aria-label={row.base.length ? 'Passage in the other draft to match with' : 'Passage in the base to match with'} autoFocus defaultValue="" onChange={(e) => match(e.target.value)} onBlur={() => setMatching(false)}>
              <option value="" disabled>{partners.length ? 'Choose a passage…' : 'None left to match'}</option>
              {partners.map((candidate) => <option key={candidate.key} value={candidate.key}>{opening(start(candidate))}</option>)}
            </select>
          </div>
        )}
      </div>
    </section>
  );
});

/** Passages with no difference, folded away. Their text is only built when it's opened. */
function SamePassages({ rows, base, leftOut }: { rows: Row[]; base: JSONContent[]; leftOut: boolean }) {
  const [open, setOpen] = useState(false);
  const count = rows.length === 1 ? '1 passage is the same' : `${fmtNum(rows.length)} passages are the same`;
  return (
    <details className="compose-same" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{count}{leftOut ? ', and left out' : ''}</summary>
      {open && rows.map((row) => <p key={row.key} className="compose-text">{blocksText(row.base.map((i) => base[i]))}</p>)}
    </details>
  );
}

function PassageList({ rows, allRows, base, other, choices, duplicates, onChoose, onCorrect }: {
  rows: Row[];
  allRows: Row[];
  base: JSONContent[];
  other: JSONContent[];
  choices: Choices;
  duplicates: Map<string, Duplicate>;
  onChoose: (key: string, choice: Choice) => void;
  onCorrect: (correction: Correction) => void;
}) {
  const groups: (Row | { same: Row[]; leftOut: boolean })[] = [];
  for (const row of rows) {
    if (row.kind !== 'same') {
      groups.push(row);
      continue;
    }
    const leftOut = choices[row.key] === 'neither';
    const last = groups[groups.length - 1];
    if (last && 'same' in last && last.leftOut === leftOut) last.same.push(row);
    else groups.push({ same: [row], leftOut });
  }
  return (
    <>
      {groups.map((group) => ('same' in group
        ? <SamePassages key={group.same[0].key} rows={group.same} base={base} leftOut={group.leftOut} />
        : (
          <Passage
            key={group.key}
            row={group}
            rows={allRows}
            base={base}
            other={other}
            choice={choices[group.key] ?? null}
            duplicate={duplicates.get(group.key)}
            onChoose={onChoose}
            onCorrect={onCorrect}
          />
        )))}
    </>
  );
}

function SceneCard({ number, rows, allRows, base, other, choices, duplicates, marker, onChooseScene, onChoose, onCorrect }: {
  number: number;
  rows: Row[];
  allRows: Row[];
  base: JSONContent[];
  other: JSONContent[];
  choices: Choices;
  duplicates: Map<string, Duplicate>;
  marker: string;
  onChooseScene: (rows: Row[], choice: Choice) => void;
  onChoose: (key: string, choice: Choice) => void;
  onCorrect: (correction: Correction) => void;
}) {
  const [open, setOpen] = useState(false);
  const differing = rows.filter((row) => row.kind !== 'same');
  const decided = differing.filter((row) => choices[row.key]).length;
  const first = differing.length ? choices[differing[0].key] : undefined;
  const choice = first && differing.every((row) => choices[row.key] === first) ? first : null;
  const leftOut = rows.every((row) => choices[row.key] === 'neither');
  const words = rows.flatMap((row) => [...row.base.map((i) => base[i]), ...row.other.map((j) => other[j])]);
  const named = words.find((node) => node.type === 'heading') ?? words.find((node) => !isSceneBreak(node, marker) && nodeText(node).trim());
  const title = named ? opening(nodeText(named), 8) : 'No text';

  return (
    <section className="compose-card compose-scene card" tabIndex={-1} aria-label={`Scene ${number}: ${title}`}>
      <div className="compose-card-head">
        <div>
          <h2 className="compose-scene-title">Scene {number}: {title}</h2>
          <span className="muted">
            {differing.length === 0
              ? (leftOut ? 'No differences. Left out.' : 'No differences.')
              : `${fmtNum(decided)} of ${fmtNum(differing.length)} ${differing.length === 1 ? 'difference' : 'differences'} chosen${decided && !choice ? ', mixed' : ''}`}
          </span>
        </div>
        {differing.length > 0
          ? <ChoiceGroup name={`scene-${number}`} legend={`Which to keep in scene ${number}`} choice={choice} onChoose={(value) => onChooseScene(rows, value)} />
          : <button className="btn" onClick={() => onChooseScene(rows, leftOut ? 'base' : 'neither')}>{leftOut ? 'Put this scene back' : 'Leave this scene out'}</button>}
      </div>
      {differing.length > 0 && (
        <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>Show the passages</summary>
          {open && <PassageList rows={rows} allRows={allRows} base={base} other={other} choices={choices} duplicates={duplicates} onChoose={onChoose} onCorrect={onCorrect} />}
        </details>
      )}
    </section>
  );
}

// ---------- the composition ----------

function ComposeWorkspace({ doc, session, onStartOver }: { doc: WritingDoc; session: ComposeSession; onStartOver: () => void }) {
  const navigate = useNavigate();
  const { sources } = session;
  const base = useMemo(() => sources.base.content.content ?? [], [sources]);
  const other = useMemo(() => sources.other.content.content ?? [], [sources]);
  const [choices, setChoices] = useState<Choices>(session.work.choices);
  const [corrections, setCorrections] = useState<Correction[]>(session.work.corrections);
  const [view, setView] = useState<ComposeView>(session.work.view);
  const [alignment, setAlignment] = useState<Alignment | null>(null);
  // The marker those matches were made with. The scenes follow it, so a new marker can't split them oddly until they catch up.
  const [matchedMarker, setMatchedMarker] = useState('');
  const [matching, setMatching] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const marker = doc.sceneMarker ?? '';
  const [markerText, setMarkerText] = useState(marker);

  useEffect(() => {
    setMatching(true);
    const running = runAlignment(base, other, { sceneMarker: marker, corrections });
    let stale = false;
    running.result.then(
      (found) => { if (!stale) { setAlignment(found); setMatchedMarker(marker); setMatching(false); } },
      (e) => { if (!stale) { setProblem(`Couldn't match the drafts: ${message(e)}`); setMatching(false); } },
    );
    return () => {
      stale = true;
      running.cancel();
    };
  }, [base, other, marker, corrections]);

  // Saved as they're made. Writes wait their turn, so the last one always wins.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    actions.saveComposeWork(doc.id, { choices, corrections, view }).then(
      () => setProblem(null),
      (e) => setProblem(`Your last choice couldn't be saved. It still counts while this page is open. ${message(e)}`),
    );
    // Saved when a choice changes, not when the document does, which would write these choices onto another one.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [choices, corrections, view]);

  const onChoose = useCallback((key: string, choice: Choice) => setChoices((now) => ({ ...now, [key]: choice })), []);
  const onCorrect = useCallback((correction: Correction) => setCorrections((now) => [...now, correction]), []);
  const onChooseScene = useCallback((rows: Row[], choice: Choice) => {
    setChoices((now) => {
      const next = { ...now };
      for (const row of rows) {
        // A passage with no difference has no choice to make, except to leave it out.
        if (row.kind === 'same' && choice !== 'neither') delete next[row.key];
        else next[row.key] = choice;
      }
      return next;
    });
  }, []);

  const rows = useMemo(() => alignment?.rows ?? [], [alignment]);
  const scenes = useMemo(() => scenesOf(base, other, rows, matchedMarker), [base, other, rows, matchedMarker]);
  const left = useMemo(() => undecided(rows, choices), [rows, choices]);
  const differences = useMemo(() => rows.filter((row) => row.kind !== 'same').length, [rows]);
  const duplicates = useMemo(() => findDuplicates(base, other, rows, choices), [base, other, rows, choices]);
  const duplicateByRow = useMemo(() => {
    const map = new Map<string, Duplicate>();
    for (const duplicate of duplicates) for (const key of duplicate.rows) if (!map.has(key)) map.set(key, duplicate);
    return map;
  }, [duplicates]);

  const startOver = () => {
    if (!confirm('Start over? Your choices for this composition will be lost. Your document won\'t change.')) return;
    actions.endCompose(doc.id).then(onStartOver, (e) => setProblem(`Couldn't start over. ${message(e)}`));
  };

  const finish = () => {
    // Its page format comes from the base.
    const { attrs } = sources.base.content;
    handToEditor(doc.id, { type: 'doc', ...(attrs && { attrs }), content: buildDraft(base, other, rows, choices) });
    navigate(`/write/${doc.id}`);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement;
    const typing = target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
      || (target instanceof HTMLInputElement && target.type !== 'radio');
    if (typing) return;
    const cards = [...e.currentTarget.querySelectorAll<HTMLElement>('.compose-card')];
    const card = target.closest<HTMLElement>('.compose-card');
    const at = card ? cards.indexOf(card) : -1;
    const moveTo = (index: number) => {
      const next = cards[index];
      if (!next) return;
      next.focus();
      next.scrollIntoView?.({ block: 'center' });
    };
    if (e.key === 'j') {
      e.preventDefault();
      moveTo(at + 1);
    } else if (e.key === 'k') {
      e.preventDefault();
      moveTo(at <= 0 ? 0 : at - 1);
    } else if (card && ['1', '2', '3', '4'].includes(e.key)) {
      const radio = card.querySelector<HTMLInputElement>(`:scope > .compose-card-head input[value="${CHOICES[Number(e.key) - 1].value}"]`);
      if (!radio) return;
      e.preventDefault();
      radio.click();
      moveTo(at + 1);
    }
  };

  const applyMarker = () => {
    if (markerText.trim() !== marker) actions.setSceneMarker(doc.id, markerText);
  };

  return (
    <div className="page compose" onKeyDown={onKeyDown}>
      <div className="section-head">
        <h1 className="page-title">Compose a new draft</h1>
        <div className="compose-actions">
          <Link className="btn" to={`/write/${doc.id}`}>Back to writing</Link>
          <button className="btn" onClick={startOver}>Start over</button>
          <button className="btn primary" disabled={!alignment} onClick={() => setFinishing(true)}>Finish…</button>
        </div>
      </div>

      <div className="card compose-summary">
        <p><strong>Base:</strong> {sources.base.label}. <strong>Other:</strong> {sources.other.label}.</p>
        <p role="status" className="muted">
          {matching ? 'Matching the drafts…' : differences === 0
            ? 'These two drafts have no differences.'
            : `${fmtNum(differences - left.length)} of ${fmtNum(differences)} differences chosen. Your choices are saved as you go, and anything you don't choose stays as the base.`}
        </p>
        <div className="compose-tools">
          <div className="segmented" role="group" aria-label="Show by">
            <button className={view === 'passages' ? 'active' : ''} aria-pressed={view === 'passages'} onClick={() => setView('passages')}>Passages</button>
            <button className={view === 'scenes' ? 'active' : ''} aria-pressed={view === 'scenes'} onClick={() => setView('scenes')}>Scenes</button>
          </div>
          {corrections.length > 0 && <button className="link-btn" onClick={() => setCorrections((now) => now.slice(0, -1))}>Undo your last match correction</button>}
          <span className="muted compose-keys">Keys: J and K move between passages. 1 Base, 2 Other, 3 Both, 4 Neither.</span>
        </div>
        {view === 'scenes' && (
          <div className="compose-marker">
            <p className="muted">Headings, dividing lines and centred lines like "#" start a new scene. So does your own marker, if you use one.</p>
            <label className="field">
              <span>Scene marker for this document (optional)</span>
              <input
                value={markerText}
                maxLength={60}
                placeholder="For example ~name~"
                aria-describedby="compose-marker-hint"
                onChange={(e) => setMarkerText(e.target.value)}
                onBlur={applyMarker}
                onKeyDown={(e) => { if (e.key === 'Enter') applyMarker(); }}
              />
            </label>
            <small id="compose-marker-hint" className="muted">A line must match it exactly. A marker like ~name~ or ~❄~ also covers every other line in that form.</small>
          </div>
        )}
        {alignment?.renames.map((rename) => (
          <p key={`${rename.from}-${rename.to}`} className="compose-note">
            A name may have changed: {rename.from} became {rename.to} in {fmtNum(rename.passages)} passages. Choosing from both drafts could leave both names in the text.
          </p>
        ))}
        {problem && <p role="alert">{problem}</p>}
      </div>

      <div aria-busy={matching}>
        {view === 'passages' && (
          <PassageList rows={rows} allRows={rows} base={base} other={other} choices={choices} duplicates={duplicateByRow} onChoose={onChoose} onCorrect={onCorrect} />
        )}
        {view === 'scenes' && scenes.map((scene, at) => (
          <SceneCard
            key={scene[0].key}
            number={at + 1}
            rows={scene}
            allRows={rows}
            base={base}
            other={other}
            choices={choices}
            duplicates={duplicateByRow}
            marker={matchedMarker}
            onChooseScene={onChooseScene}
            onChoose={onChoose}
            onCorrect={onCorrect}
          />
        ))}
      </div>

      {finishing && (
        <FinishDialog
          doc={doc}
          changedSince={doc.updatedAt > sources.docUpdatedAt}
          left={left.length}
          duplicates={duplicates}
          onFinish={finish}
          onClose={() => setFinishing(false)}
        />
      )}
    </div>
  );
}

function FinishDialog({ doc, changedSince, left, duplicates, onFinish, onClose }: {
  doc: WritingDoc;
  changedSince: boolean;
  left: number;
  duplicates: Duplicate[];
  onFinish: () => void;
  onClose: () => void;
}) {
  const confirmButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    confirmButton.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal card compose-finish" role="dialog" aria-modal="true" aria-labelledby="compose-finish-title">
        <h2 id="compose-finish-title" className="section-title">Finish composing?</h2>
        <p>The result replaces the text of "{doc.title}". The current text is kept as a saved version named "Before composing", and you can press Ctrl+Z to undo. Today's word count won't change.</p>
        {left > 0 && <p>{left === 1 ? '1 difference is' : `${fmtNum(left)} differences are`} not yet chosen, and will stay as the base.</p>}
        {changedSince && <p>This document has changed since you started composing. Those changes won't be in the result, but "Before composing" keeps them.</p>}
        {duplicates.length > 0 && (
          <>
            <p>{duplicates.length === 1 ? 'One passage is' : `${fmtNum(duplicates.length)} passages are`} likely to repeat:</p>
            <ul className="compose-duplicates">
              {duplicates.slice(0, 5).map((duplicate) => <li key={duplicate.rows.join(' ')}>{opening(duplicate.text)}</li>)}
              {duplicates.length > 5 && <li>and {fmtNum(duplicates.length - 5)} more</li>}
            </ul>
          </>
        )}
        <p className="muted">Picking from two drafts can leave a changed name or event inconsistent, which software can't reliably spot. Read the result through, and use Find and replace for names.</p>
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>Keep choosing</button>
          <button ref={confirmButton} className="btn primary" onClick={onFinish}>Build the new draft</button>
        </div>
      </div>
    </div>
  );
}
