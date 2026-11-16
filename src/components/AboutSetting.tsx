import { useCallback, useEffect, useState } from 'react';
import { Icon } from './Icon';

/** The page the build writes (build/licences.ts), next to index.html. */
const LICENCES_PAGE = `${import.meta.env.BASE_URL}third-party-licences.html`;

/** Settings: the open-source packages the app is built with, and their licences. */
export function AboutSetting() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  // The page has its own colours, so tell it which theme the app is showing.
  const theme = document.documentElement.dataset.theme;

  return (
    <section className="card settings-section">
      <h2 className="section-title">About</h2>
      <div className="setting">
        <div>
          <div className="setting-label">Third-party licences</div>
          <p className="muted setting-help">The open-source packages this app is built with, and their licences.</p>
        </div>
        <button className="btn" onClick={() => setOpen(true)}>View licences</button>
      </div>
      {open && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div className="modal card licences" role="dialog" aria-modal="true" aria-labelledby="licences-title">
            <div className="licences-head">
              <h2 id="licences-title" className="section-title">Third-party licences</h2>
              <button className="icon-btn" title="Close" aria-label="Close" onClick={close} autoFocus><Icon name="close" /></button>
            </div>
            <iframe title="Third-party licences" src={theme ? `${LICENCES_PAGE}?theme=${theme}` : LICENCES_PAGE} />
          </div>
        </div>
      )}
    </section>
  );
}
