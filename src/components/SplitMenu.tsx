import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppState } from '../lib/store';
import { Icon } from './Icon';

/** The "Side by side" button: pick a second document to show next to this one. */
export function SplitMenu({ docId }: { docId: string }) {
  const { docs, projects } = useAppState();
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
          {others.map((d) => (
            <button key={d.id} role="menuitem" onClick={() => { setOpen(false); navigate(`/write/${docId}?with=${d.id}`); }}>
              {d.title}
              {d.projectId && projects[d.projectId] && <small>{projects[d.projectId].name}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
