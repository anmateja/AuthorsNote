import { useRef, useState } from 'react';
import { actions, getState } from '../lib/store';
import { desktop, dirName, isDesktop } from '../lib/desktop';
import { metricsFileName, parseMetrics, planMerge, serializeMetrics, type MergePlan } from '../lib/metricsData';
import { fmtNum, fmtShort, fromDayKey } from '../lib/dates';

const plural = (n: number, word: string) => `${fmtNum(n)} ${word}${n === 1 ? '' : 's'}`;

function describe(plan: MergePlan): string {
  const lines = [
    plan.range
      ? `This file has word counts from ${fmtShort(fromDayKey(plan.range[0]))}, ${plan.range[0].slice(0, 4)} to ${fmtShort(fromDayKey(plan.range[1]))}, ${plan.range[1].slice(0, 4)}.`
      : 'This file has no word counts.',
    '',
    `• ${plural(plan.newDays, 'day')} will be added`,
    `• ${plural(plan.raisedDays, 'day')} will go up to the file's larger count`,
    `• ${plural(plan.keptDays, 'day')} will keep this app's count (it's the same or larger)`,
    `• ${plural(plan.goalsChanged, 'monthly goal')} will change`,
    '',
    `Total words: ${fmtNum(plan.totalBefore)} → ${fmtNum(plan.totalAfter)}`,
    '',
    'Import?',
  ];
  return lines.join('\n');
}

/** Settings section: back up daily counts and goals, or move them between the browser and desktop apps. */
export function MetricsTransfer() {
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);

  const exportData = async () => {
    const { daily, settings } = getState();
    const text = serializeMetrics({ daily, goals: settings.goals });
    const name = metricsFileName();
    if (desktop) {
      const path = await desktop.saveDataFile(settings.lastDir, name, text);
      if (!path) return;
      actions.setLastDir(dirName(path));
      setMessage(`Exported to ${path}`);
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      setMessage(`Downloaded ${name}`);
    }
  };

  const importText = (text: string) => {
    const incoming = parseMetrics(text);
    const { daily, settings } = getState();
    const plan = planMerge({ daily, goals: settings.goals }, incoming);
    if (!plan.newDays && !plan.raisedDays && !plan.goalsChanged) {
      setMessage('Nothing to import: this app already has everything in that file.');
      return;
    }
    if (!confirm(describe(plan))) return;
    actions.applyMetrics(plan.merged.daily, plan.merged.goals);
    setMessage(
      `Imported. ${plural(plan.newDays + plan.raisedDays, 'day')} updated, total now ${fmtNum(plan.totalAfter)} words.` +
        (incoming.skipped ? ` ${incoming.skipped === 1 ? '1 entry' : `${fmtNum(incoming.skipped)} entries`} in the file weren't valid and were skipped.` : ''),
    );
  };

  const importData = async () => {
    try {
      if (desktop) {
        const picked = await desktop.openDataFile(getState().settings.lastDir);
        if (!picked) return;
        actions.setLastDir(dirName(picked.path));
        importText(picked.text);
      } else {
        input.current?.click();
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="card settings-section">
      <h2 className="section-title">Your data</h2>
      <div className="setting">
        <div>
          <div className="setting-label">Word counts and goals</div>
          <p className="muted setting-help">
            Save your daily word counts and monthly goals to a file, to back them up or to move them
            between the {isDesktop ? 'desktop app and the browser version' : 'browser and the desktop app'}.
            Importing never double-counts: where both have a count for the same day (or a goal for
            the same month), the larger number is kept. Documents aren't included; export or copy those separately.
          </p>
          {message && <p className="setting-result" role="status">{message}</p>}
        </div>
        <div className="setting-actions">
          <button className="btn" onClick={() => exportData().catch((e) => alert(`Export failed: ${e instanceof Error ? e.message : e}`))}>
            Export data…
          </button>
          <button className="btn" onClick={importData}>Import data…</button>
        </div>
      </div>
      {!isDesktop && (
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              importText(await file.text());
            } catch (err) {
              alert(err instanceof Error ? err.message : String(err));
            }
          }}
        />
      )}
    </section>
  );
}
