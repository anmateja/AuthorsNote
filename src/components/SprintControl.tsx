import { useEffect, useRef, useState } from 'react';
import { actions, useAppStore } from '../lib/store';
import {
  SPRINT_MAX, SPRINT_MIN, SPRINT_PRESETS, clampMinutes, elapsedMs, formatClock, remainingMs, sprintActions, sprintWords,
  useSprint, wordsPerMinute,
} from '../lib/sprint';
import { fmtNum } from '../lib/dates';
import { Icon } from './Icon';

/** Puts the cursor back in the page, after a button that took it was used. */
const focusPage = () => document.querySelector<HTMLElement>('.pane.active .ProseMirror')?.focus();

/** The current time, updated while `ticking`. */
function useNow(ticking: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [ticking]);
  return now;
}

/**
 * Word sprints. With none going it's a "Sprint" button that opens the lengths to
 * choose from; while one runs it shows the time left and the words written, with
 * pause and end buttons; when one finishes it shows the result until closed.
 * `placement` is which way the length picker opens.
 */
export function SprintControl({ placement }: { placement: 'up' | 'down' }) {
  const sprint = useSprint();
  const now = useNow(sprint.phase === 'running');
  const words = sprintWords(sprint);

  if (sprint.phase === 'idle') return <SprintStart placement={placement} />;

  if (sprint.phase === 'done') {
    const used = elapsedMs(sprint);
    const pace = wordsPerMinute(sprint.words, used);
    return (
      <span className={`sprint done ${placement}`} role="group" aria-label="Word sprint">
        <span role="status">
          <strong>{sprint.endedEarly ? 'Sprint ended' : "Time's up!"}</strong>{' '}
          {fmtNum(words)} {words === 1 ? 'word' : 'words'} in {formatClock(used)}
          {pace !== null && <span className="muted"> · {fmtNum(pace)} words/min</span>}
        </span>
        <button type="button" className="sprint-btn" onClick={() => sprintActions.start(sprint.durationMs / 60_000)}>Again</button>
        <button type="button" className="icon-btn" aria-label="Close sprint result" title="Close" onClick={sprintActions.dismiss}>
          <Icon name="close" />
        </button>
      </span>
    );
  }

  const paused = sprint.phase === 'paused';
  const keepCursor = (e: React.MouseEvent) => e.preventDefault();
  return (
    <span className={`sprint ${paused ? 'paused' : 'running'} ${placement}`} role="group" aria-label="Word sprint">
      <Icon name="timer" size={16} />
      <span className="sprint-clock" role="timer" aria-label={paused ? 'Time left, paused' : 'Time left'}>
        {formatClock(remainingMs(sprint, now))}
      </span>
      <span><strong>{fmtNum(words)}</strong> {words === 1 ? 'word' : 'words'}</span>
      <button
        type="button"
        className="sprint-btn"
        onMouseDown={keepCursor}
        onClick={paused ? sprintActions.resume : sprintActions.pause}
      >
        {paused ? 'Resume' : 'Pause'}
      </button>
      <button type="button" className="sprint-btn" title="Stop the sprint and see how many words you wrote" onMouseDown={keepCursor} onClick={sprintActions.end}>
        End
      </button>
    </span>
  );
}

function SprintStart({ placement }: { placement: 'up' | 'down' }) {
  const sprintMinutes = useAppStore((s) => s.settings.sprintMinutes);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(String(sprintMinutes));
  const ref = useRef<HTMLSpanElement>(null);
  const minutes = clampMinutes(text);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const start = () => {
    actions.setSprintMinutes(minutes);
    sprintActions.start(minutes);
    setOpen(false);
    focusPage();
  };

  return (
    <span className={`sprint idle ${placement}`} ref={ref}>
      <button
        type="button"
        className="sprint-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Start a word sprint: a timer, and the words you write before it ends"
        onClick={() => { setText(String(sprintMinutes)); setOpen((o) => !o); }}
      >
        <Icon name="timer" size={16} /> Sprint
      </button>
      {open && (
        <div className="sprint-pop" role="dialog" aria-label="Start a sprint">
          <div className="sprint-presets" role="group" aria-label="Sprint length">
            {SPRINT_PRESETS.map((m) => (
              <button key={m} type="button" aria-pressed={minutes === m} className={minutes === m ? 'on' : ''} onClick={() => setText(String(m))}>
                {m} min
              </button>
            ))}
          </div>
          <label className="sprint-custom">
            Minutes
            <input
              type="number"
              min={SPRINT_MIN}
              max={SPRINT_MAX}
              value={text}
              autoFocus
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') start(); }}
            />
          </label>
          <button type="button" className="btn primary" onClick={start}>Start {minutes} min sprint</button>
        </div>
      )}
    </span>
  );
}
