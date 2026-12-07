import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { JSONContent } from '@tiptap/core';
import type { Comparison } from '../lib/compare';
import { renderComparison, runComparison } from '../lib/compareView';
import { fmtNum } from '../lib/dates';
import { baseExtensions } from '../lib/extensions';
import { actions } from '../lib/store';
import { isLive, versionDate, versionLabel, type Snapshot, type VersionMeta } from '../lib/versions';
import { Icon } from './Icon';

const CURRENT = 'current';
/** After the writer changes the document, how long to wait before comparing again. */
const REFRESH_MS = 800;

const plural = (count: number, word: string) => `${fmtNum(count)} ${word}${count === 1 ? '' : 's'}`;

function summary({ changes, wordsAdded, wordsRemoved }: Comparison): string {
  if (!changes) return 'The words and formatting are the same.';
  const words = [wordsAdded && `${plural(wordsAdded, 'word')} added`, wordsRemoved && `${plural(wordsRemoved, 'word')} removed`].filter(Boolean);
  return `${plural(changes, 'change')}${words.length ? `: ${words.join(', ')}` : ''}`;
}

/** The version as it is, as a separate read-only editor. Text can be copied from it into the document. */
function ReadView({ version, snapshot }: { version: VersionMeta; snapshot: Snapshot }) {
  const editor = useEditor({
    extensions: baseExtensions,
    content: snapshot.content,
    editable: false,
    editorProps: { attributes: { class: 'prose', spellcheck: 'false', 'aria-label': `Preview of ${versionLabel(version)}` } },
  });
  return <EditorContent editor={editor} />;
}

/**
 * What changed between this version and the document, or another version, always
 * reading from the older to the newer. It saves nothing and credits nothing. Against
 * the document, it catches up shortly after each save, so it stays true while the
 * writer works beside it.
 */
function CompareView({ docId, version, snapshot, refresh, revision, getCurrent }: {
  docId: string;
  version: VersionMeta;
  snapshot: Snapshot;
  /** Goes up when a version has been added. */
  refresh: number;
  /** Changes whenever the document is saved. */
  revision: number;
  getCurrent: () => JSONContent | null;
}) {
  const [others, setOthers] = useState<VersionMeta[]>([]);
  const [against, setAgainst] = useState(CURRENT);
  const [labels, setLabels] = useState<{ from: string; to: string } | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [position, setPosition] = useState(0);
  const text = useRef<HTMLDivElement>(null);
  const stops = useRef<HTMLElement[][]>([]);
  const lastPosition = useRef(0);
  // Set when the writer picks what to compare with, so the view moves to the first change just that once.
  const shouldJump = useRef(true);

  useEffect(() => {
    let stale = false;
    actions.listVersions(docId).then(
      (list) => { if (!stale) setOthers(list.filter((v) => isLive(v) && v.id !== version.id)); },
      () => { if (!stale) setOthers([]); },
    );
    return () => { stale = true; };
  }, [docId, version.id, refresh]);

  // A save only matters when comparing with the document itself.
  const watched = against === CURRENT ? revision : null;
  const other = against === CURRENT ? null : others.find((v) => v.id === against) ?? null;
  const otherId = other?.id;
  const lastRun = useRef<{ against: string; watched: number | null } | null>(null);

  const moveTo = useCallback((change: number, scroll: boolean) => {
    text.current?.querySelectorAll('.diff-current').forEach((el) => el.classList.remove('diff-current'));
    const elements = stops.current[change - 1] ?? [];
    elements.forEach((el) => el.classList.add('diff-current'));
    if (scroll) elements[0]?.scrollIntoView?.({ block: 'center' });
    lastPosition.current = change;
    setPosition(change);
  }, []);

  useEffect(() => {
    let cancel = () => {};
    let stale = false;
    const compare = async () => {
      try {
        if (against !== CURRENT && !other) throw new Error('That version is no longer there.');
        const otherContent = other ? (await actions.readVersion(docId, other.id)).content : getCurrent();
        if (stale || !otherContent) return;
        const thisIsOlder = !other || version.createdAt <= other.createdAt;
        const running = runComparison(
          thisIsOlder ? snapshot.content : otherContent,
          thisIsOlder ? otherContent : snapshot.content,
        );
        cancel = running.cancel;
        const result = await running.result;
        if (stale || !text.current) return;
        const drawn = await renderComparison(result.doc, text.current, () => stale);
        if (!drawn || stale) return;
        stops.current = drawn;
        const thisLabel = versionLabel(version);
        const otherLabel = other ? versionLabel(other) : 'the current document';
        setLabels(thisIsOlder ? { from: thisLabel, to: otherLabel } : { from: otherLabel, to: thisLabel });
        setFailed(null);
        setComparison(result);
        if (shouldJump.current) {
          shouldJump.current = false;
          moveTo(result.changes ? 1 : 0, true);
        } else {
          // Refreshed while the writer works: keep their place.
          moveTo(Math.min(Math.max(lastPosition.current, 1), result.changes), false);
        }
      } catch (e) {
        if (!stale) {
          setComparison(null);
          stops.current = [];
          text.current?.replaceChildren();
          setFailed(e instanceof Error ? e.message : String(e));
        }
      }
    };
    // The writer asked for this one, so it starts at once. A save while they're typing can wait for a pause.
    const delay = lastRun.current?.against === against && lastRun.current.watched !== watched ? REFRESH_MS : 0;
    lastRun.current = { against, watched };
    const timer = window.setTimeout(() => void compare(), delay);
    return () => {
      stale = true;
      window.clearTimeout(timer);
      cancel();
    };
    // getCurrent reads the latest text when it runs, so it isn't a reason to run again.
  }, [docId, version, snapshot, against, otherId, watched]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (value: string) => {
    shouldJump.current = true;
    setComparison(null);
    setPosition(0);
    text.current?.replaceChildren();
    setAgainst(value);
  };

  const changes = comparison?.changes ?? 0;

  return (
    <>
      <div className="version-compare-bar">
        <label className="version-compare-with">
          Compare with{' '}
          <select value={against} onChange={(e) => pick(e.target.value)}>
            <option value={CURRENT}>Current document</option>
            {others.map((v) => (
              <option key={v.id} value={v.id}>{v.name.trim() ? `${v.name.trim()} (${versionDate(v.createdAt)})` : versionLabel(v)}</option>
            ))}
          </select>
        </label>
        {failed ? (
          <p className="version-compare-summary" role="alert">Couldn't compare these: {failed}</p>
        ) : comparison && labels && (
          <p className="version-compare-summary">
            From <strong>{labels.from}</strong> to <strong>{labels.to}</strong>. {summary(comparison)}
            {comparison.formatChanged && ' The page format differs too.'}
            {' '}<span className="diff-key"><span className="diff-removed">Removed</span> <span className="diff-added">Added</span></span>
          </p>
        )}
      </div>
      {/* It floats over the pane, so moving between changes still works once the card has scrolled away. */}
      <div className="version-compare-nav">
        <button className="btn" disabled={position <= 1} onClick={() => moveTo(position - 1, true)}>Previous change</button>
        <span className="version-compare-position" role="status">
          {!comparison ? (failed ? '' : 'Comparing…') : changes ? `Change ${fmtNum(position)} of ${fmtNum(changes)}` : 'No differences'}
        </span>
        <button className="btn" disabled={position >= changes} onClick={() => moveTo(position + 1, true)}>Next change</button>
      </div>
      <div className="paper-scroll">
        <div className="paper">
          <div
            ref={text}
            className="prose version-compare-text"
            role="document"
            aria-label={`Changes in ${versionLabel(version)}`}
          />
        </div>
      </div>
    </>
  );
}

/**
 * Shows a saved version to the left of the document, either as it is or as what changed.
 * Neither can change anything, and neither has saving or word credit.
 */
export function VersionPreview({ docId, version, snapshot, comparing, refresh, revision, getCurrent, onToggleCompare, onRestore, onClose }: {
  docId: string;
  version: VersionMeta;
  snapshot: Snapshot;
  comparing: boolean;
  refresh: number;
  revision: number;
  getCurrent: () => JSONContent | null;
  onToggleCompare: () => void;
  onRestore: () => void;
  onClose: () => void;
}) {
  return (
    <section className="version-preview" aria-label="Version preview">
      {/* The controls scroll with the draft, so it can be lined up with the document beside it. */}
      <div className="version-preview-scroll">
        <div className="version-preview-head">
          <span className="version-preview-title">Read-only: <strong>{versionLabel(version)}</strong></span>
          <div className="version-preview-actions">
            <button className="btn" aria-pressed={comparing} onClick={onToggleCompare}>Compare</button>
            <button className="btn" onClick={onRestore}>Restore this version</button>
            <button className="btn ghost" title="Close preview" aria-label="Close preview" onClick={onClose}><Icon name="close" /></button>
          </div>
        </div>
        {comparing ? (
          <CompareView docId={docId} version={version} snapshot={snapshot} refresh={refresh} revision={revision} getCurrent={getCurrent} />
        ) : (
          <div className="paper-scroll">
            <div className="paper">
              <ReadView version={version} snapshot={snapshot} />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
