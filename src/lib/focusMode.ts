/**
 * Focus mode hides everything but the page. Typewriter mode, an option inside
 * it, keeps the line being written at a fixed height on the screen, so the
 * page moves up as you write instead of the cursor sinking to the bottom.
 */

/** What to press to go in and out of focus mode. */
export const FOCUS_SHORTCUT = 'Ctrl+Shift+F';

/** How long the banner stays when focus mode starts, unless it's closed first. */
export const BANNER_MS = 10_000;

/**
 * How to leave focus mode. The banner and the info icon show this same text,
 * so there's one place to change it.
 */
export const FOCUS_HELP = {
  escape: 'Press Esc, or use the × in the corner, to leave focus mode.',
  shortcut: `${FOCUS_SHORTCUT} also turns focus mode on and off.`,
  typewriter: "Typewriter mode, in the corner, keeps the line you're writing in the middle of the screen.",
};

export const focusHelpText = () => `${FOCUS_HELP.escape} ${FOCUS_HELP.shortcut} ${FOCUS_HELP.typewriter}`;

/** Where the line sits on the screen in typewriter mode, as a share of the page's height from the top. */
export const TYPEWRITER_LINE = 0.45;

/**
 * How far to scroll to put the cursor's line at the typewriter height.
 * `caretMid` is the middle of the cursor's line, and `boxTop` and `boxHeight`
 * describe the scrolling area, all measured from the top of the window.
 * Differences under a pixel are ignored, so the page doesn't shiver.
 */
export function typewriterDelta(caretMid: number, boxTop: number, boxHeight: number): number {
  const delta = caretMid - (boxTop + boxHeight * TYPEWRITER_LINE);
  return Math.abs(delta) < 1 ? 0 : delta;
}

/** Things that use Esc themselves, so Esc shouldn't also leave focus mode while one is showing. */
export const ESC_OVERLAYS = '.find-bar, .context-menu, [role="dialog"]';
