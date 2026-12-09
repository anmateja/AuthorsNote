import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { actions, useAppStore, type SplitSide } from '../lib/store';
import { Icon } from './Icon';

const SIDES: { side: SplitSide; label: string }[] = [{ side: 'left', label: 'Left' }, { side: 'right', label: 'Right' }];

/**
 * The "Side by side" button: pick a second document to show next to this one, and
 * which side it lands on. The side is remembered for next time. In the address, the
 * first document is always the left one.
 */
export function SplitMenu({ docId }: { docId: string }) {
  const docs = useAppStore((s) => s.docs);
  const projects = useAppStore((s) => s.projects);
  const settings = useAppStore((s) => s.settings);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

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

  // Documents from the same project first, then the most recently changed.
  const projectId = docs[docId]?.projectId ?? null;
  const others = Object.values(docs)
    .filter((d) => d.id !== docId && d.status !== 'missing')
    .sort((a, b) => Number((b.projectId ?? null) === projectId) - Number((a.projectId ?? null) === projectId) || b.updatedAt - a.updatedAt);

  return (
    <div className="menu" ref={ref}>
      <button className="btn ghost" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}
        title="Show another document next to this one">
        <Icon name="split" /> Side by side
      </button>
      {open && (
        <div className="menu-list right split-menu" role="menu" aria-label="Open next to this document">
          {others.length === 0 && <p className="muted split-menu-empty">There are no other documents yet.</p>}
          {others.length > 0 && (
            <div className="split-side" role="group" aria-label="Side to open it on">
              <span className="split-side-label">Open it on the</span>
              {SIDES.map(({ side, label }) => (
                <button key={side} type="button" role="menuitemradio" aria-checked={settings.splitSide === side} onClick={() => actions.setSplitSide(side)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {others.map((d) => (
            <button key={d.id} role="menuitem" onClick={() => {
              setOpen(false);
              navigate(settings.splitSide === 'left' ? `/write/${d.id}?with=${docId}` : `/write/${docId}?with=${d.id}`);
            }}>
              {d.title}
              {d.projectId && projects[d.projectId] && <small>{projects[d.projectId].name}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
