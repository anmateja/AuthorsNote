import { describe, expect, it } from 'vitest';
import { BANNER_MS, ESC_OVERLAYS, FOCUS_HELP, FOCUS_SHORTCUT, focusHelpText, TYPEWRITER_LINE, typewriterDelta } from './focusMode';

describe('typewriterDelta', () => {
  // A scrolling area from 100px down, 600px tall: the typewriter line is 45% of the way down, at 370px.
  it('is how far the cursor line is below the typewriter line', () => {
    expect(100 + 600 * TYPEWRITER_LINE).toBe(370);
    expect(typewriterDelta(700, 100, 600)).toBe(330);
  });

  it('is negative when the cursor line is above it, so the page scrolls back', () => {
    expect(typewriterDelta(150, 100, 600)).toBe(-220);
  });

  it('is nothing when the line is already there, or within a pixel of it', () => {
    expect(typewriterDelta(370, 100, 600)).toBe(0);
    expect(typewriterDelta(370.6, 100, 600)).toBe(0);
    expect(typewriterDelta(371, 100, 600)).toBe(1);
  });

  it('follows the size of the scrolling area', () => {
    expect(typewriterDelta(500, 0, 1000)).toBe(50);
    expect(typewriterDelta(500, 0, 400)).toBe(320);
  });
});

describe('the help text', () => {
  it('says how to leave, the shortcut and what typewriter mode is', () => {
    const text = focusHelpText();
    expect(text).toContain('Press Esc, or use the × in the corner, to leave focus mode.');
    expect(text).toContain(`${FOCUS_SHORTCUT} also turns focus mode on and off.`);
    expect(text).toContain('Typewriter mode');
    expect(text).toBe(`${FOCUS_HELP.escape} ${FOCUS_HELP.shortcut} ${FOCUS_HELP.typewriter}`);
  });
});

describe('constants', () => {
  it('keeps the banner up long enough to read', () => {
    expect(BANNER_MS).toBeGreaterThanOrEqual(8000);
  });

  it('names the things that use Esc themselves', () => {
    const page = document.createElement('div');
    page.innerHTML = '<div class="find-bar"></div><div class="context-menu"></div><div role="dialog"></div><p class="other"></p>';
    expect(page.querySelectorAll(ESC_OVERLAYS)).toHaveLength(3);
  });
});
