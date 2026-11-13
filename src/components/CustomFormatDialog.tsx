import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { FONTS } from '../lib/fonts';
import { cleanCustomFormat, LIMITS, LINE_SPACINGS, type CustomFormat } from '../lib/docFormats';

const SIZES_PT = [10, 11, 12, 13, 14, 16, 18];

const SPACING_LABELS: Record<number, string> = { 1: 'Single', 2: 'Double' };

/** Creates or edits a custom format. `onSave` gets the cleaned format. */
export function CustomFormatDialog({ initial, heading, saveLabel, onSave, onClose }: {
  initial: CustomFormat;
  heading: string;
  saveLabel: string;
  onSave: (format: CustomFormat) => void;
  onClose: () => void;
}) {
  const [f, setF] = useState(initial);
  // Number boxes keep what's typed, so a half-typed "0." isn't fought over.
  const [indent, setIndent] = useState(String(initial.indentIn));
  const [gap, setGap] = useState(String(initial.spaceBetweenPt));
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameInput.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const set = (patch: Partial<CustomFormat>) => setF((prev) => ({ ...prev, ...patch }));
  const current = cleanCustomFormat({ ...f, name: f.name || 'Preview', indentIn: parseFloat(indent), spaceBetweenPt: parseFloat(gap) })!;
  const canSave = !!f.name.trim();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (canSave) onSave({ ...current, name: f.name.trim() });
  };

  const previewStyle = {
    '--fmt-indent': `${current.indentIn}in`,
    '--fmt-line': current.lineSpacing,
    '--fmt-gap': `${current.spaceBetweenPt}pt`,
    ...(current.font ? { '--fmt-font': current.font } : {}),
    ...(current.fontSizePt ? { '--fmt-size': `${current.fontSizePt}pt` } : {}),
  } as CSSProperties;
  const blank = current.blankLine ? <p /> : null;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="modal card custom-format" role="dialog" aria-modal="true" aria-labelledby="custom-format-title" onSubmit={submit}>
        <h2 id="custom-format-title" className="section-title">{heading}</h2>
        <div className="custom-format-body">
          <div className="custom-format-fields">
            <label className="field">
              <span>Name</span>
              <input ref={nameInput} value={f.name} maxLength={LIMITS.name} placeholder="My format" onChange={(e) => set({ name: e.target.value })} />
            </label>
            <div className="field-row">
              <label className="field">
                <span>Font</span>
                <select className="setting-select" value={f.font ?? ''} onChange={(e) => set({ font: e.target.value || null })}>
                  {FONTS.map((font) => <option key={font.label} value={font.value}>{font.label}</option>)}
                </select>
              </label>
              <label className="field">
                <span>Size</span>
                <select className="setting-select" value={f.fontSizePt ?? ''} onChange={(e) => set({ fontSizePt: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Default</option>
                  {SIZES_PT.map((pt) => <option key={pt} value={pt}>{pt} pt</option>)}
                </select>
              </label>
            </div>
            <div className="field-row">
              <label className="field">
                <span>First-line indent (inches)</span>
                <input type="number" min={LIMITS.indentIn.min} max={LIMITS.indentIn.max} step={0.05} value={indent} onChange={(e) => setIndent(e.target.value)} />
              </label>
              <label className="field">
                <span>Line spacing</span>
                <select className="setting-select" value={f.lineSpacing} onChange={(e) => set({ lineSpacing: Number(e.target.value) })}>
                  {LINE_SPACINGS.map((n) => <option key={n} value={n}>{SPACING_LABELS[n] ?? n}</option>)}
                </select>
              </label>
            </div>
            <label className="field">
              <span>Space between paragraphs (points)</span>
              <input type="number" min={LIMITS.spaceBetweenPt.min} max={LIMITS.spaceBetweenPt.max} step={1} value={gap} onChange={(e) => setGap(e.target.value)} />
            </label>
            <label className="find-option">
              <input type="checkbox" checked={f.blankLine} onChange={(e) => set({ blankLine: e.target.checked })} />
              Keep a blank line between paragraphs
            </label>
            <label className="find-option">
              <input type="checkbox" checked={f.flushAfterBreaks} onChange={(e) => set({ flushAfterBreaks: e.target.checked })} />
              No indent after a heading or scene break
            </label>
          </div>
          <div
            className="prose format-preview"
            data-format="custom"
            data-flush={current.flushAfterBreaks ? '' : undefined}
            style={previewStyle}
            aria-label="Preview"
          >
            <h3>Chapter One</h3>
            <p>The rain had not stopped for three days, and Mara was beginning to think it never would.</p>
            {blank}
            <p>Behind her, the kettle began to whistle. She did not move.</p>
            <p style={{ textAlign: 'center' }}>#</p>
            <p>By morning the water had reached the second step.</p>
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!canSave}>{saveLabel}</button>
        </div>
      </form>
    </div>
  );
}
