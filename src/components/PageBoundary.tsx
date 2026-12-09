import { Component, type ReactNode } from 'react';

/**
 * Pages load as they're needed. After a new version goes up, a tab that's still open
 * can ask for a file that's no longer there, and reloading fixes that. It also stops
 * a page that fails while drawing from leaving nothing on screen.
 */
export class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page">
        <div className="card" role="alert">
          <h1 className="page-title">This page couldn't be shown</h1>
          <p className="muted">Reloading usually fixes this, for example after AuthorsNote has been updated.</p>
          <button className="btn primary" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}
