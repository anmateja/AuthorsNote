import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { clampSplit, SPLIT_MAX, SPLIT_MIN } from '../lib/store';

const STEP = 0.02;

/**
 * The bar between two documents shown side by side. Drag it, or use the arrow
 * keys, to change how the width is shared. Double-click makes the sides equal.
 */
export function SplitDivider({ ratio, container, onChange, onCommit }: {
  /** The left side's share of the width, 0 to 1. */
  ratio: number;
  /** The element holding both sides, which the drag is measured against. */
  container: RefObject<HTMLElement | null>;
  /** Called while dragging. */
  onChange: (ratio: number) => void;
  /** Called with the final value, to save it. */
  onCommit: (ratio: number) => void;
}) {
  const dragging = useRef(false);
  const latest = useRef(ratio);

  const at = (clientX: number): number | null => {
    const box = container.current?.getBoundingClientRect();
    return box && box.width > 0 ? clampSplit((clientX - box.left) / box.width) : null;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault(); // don't start selecting text
    dragging.current = true;
    latest.current = ratio;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const next = at(e.clientX);
    if (next === null) return;
    latest.current = next;
    onChange(next);
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    onCommit(latest.current);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const next = e.key === 'ArrowLeft' ? ratio - STEP
      : e.key === 'ArrowRight' ? ratio + STEP
      : e.key === 'Home' ? SPLIT_MIN
      : e.key === 'End' ? SPLIT_MAX
      : null;
    if (next === null) return;
    e.preventDefault();
    onCommit(clampSplit(Math.round(next * 100) / 100));
  };

  return (
    <div
      className="split-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the two documents"
      aria-valuemin={Math.round(SPLIT_MIN * 100)}
      aria-valuemax={Math.round(SPLIT_MAX * 100)}
      aria-valuenow={Math.round(ratio * 100)}
      tabIndex={0}
      title="Drag to resize. Double-click for equal widths."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={() => onCommit(0.5)}
      onKeyDown={onKeyDown}
    />
  );
}
