import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * A page holding one message, shown in place of something that can't be: a heading, then
 * what the writer needs to know and can do (`children`). `backHome` ends it with a link home.
 */
export function MessageCard({ title, role, backHome = false, children }: {
  title: ReactNode;
  /** 'alert' for a failure the writer should hear about straight away. */
  role?: 'alert';
  backHome?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="page">
      <div className="card" role={role}>
        <h1 className="page-title">{title}</h1>
        {children}
        {backHome && <Link className="btn" to="/">Back to home</Link>}
      </div>
    </div>
  );
}
