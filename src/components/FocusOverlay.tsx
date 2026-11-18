import { useEffect, useId, useState } from 'react';
import { BANNER_MS, focusHelpText } from '../lib/focusMode';
import { Icon } from './Icon';
import { SprintControl } from './SprintControl';

/**
 * Shown for a while when focus mode starts, to say how to get out. It goes when
 * it's closed or after BANNER_MS, and the info icon (FocusControls) says the same.
 */
export function FocusBanner() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setOpen(false), BANNER_MS);
    return () => window.clearTimeout(timer);
  }, []);
  if (!open) return null;
  return (
    <div className="focus-banner card" role="status">
      <div>
        <strong>Focus mode</strong>
        <p>{focusHelpText()}</p>
      </div>
      <button type="button" className="icon-btn" title="Close" aria-label="Close this message" onClick={() => setOpen(false)}>
        <Icon name="close" />
      </button>
    </div>
  );
}

/**
 * The small controls in the corner of focus mode: the typewriter switch, an
 * info icon that explains how to leave, and a way out for the mouse.
 */
export function FocusControls({ typewriter, onTypewriter, onExit }: {
  typewriter: boolean;
  onTypewriter: (on: boolean) => void;
  onExit: () => void;
}) {
  const helpId = useId();
  return (
    <div className="focus-controls" role="group" aria-label="Focus mode">
      <SprintControl placement="down" />
      <button
        type="button"
        className={`focus-chip${typewriter ? ' on' : ''}`}
        aria-pressed={typewriter}
        title="Typewriter mode keeps the line you're writing in the middle of the screen"
        onMouseDown={(e) => e.preventDefault()} // keep the cursor in the page
        onClick={() => onTypewriter(!typewriter)}
      >
        Typewriter: {typewriter ? 'on' : 'off'}
      </button>
      <span className="focus-info">
        <button type="button" className="icon-btn" aria-label="How to leave focus mode" aria-describedby={helpId}>
          <Icon name="info" />
        </button>
        <span id={helpId} role="tooltip" className="focus-tooltip">
          {focusHelpText()}
        </span>
      </span>
      <button type="button" className="icon-btn" title="Leave focus mode (Esc)" aria-label="Leave focus mode" onClick={onExit}>
        <Icon name="close" />
      </button>
    </div>
  );
}
