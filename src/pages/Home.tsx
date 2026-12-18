import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { DocList, timeAgo } from '../components/DocList';
import { ProjectCards } from '../components/ProjectCards';
import { ExportMenu } from '../components/ExportMenu';
import { ImportButton } from '../components/ImportButton';
import { Icon } from '../components/Icon';
import { getState, goalFor, useAppStore } from '../lib/store';
import { isDesktop } from '../lib/desktop';
import { useDocCommands } from '../lib/useDocCommands';
import { buildDays, sumRange } from '../lib/series';
import {
  addDays, daysInMonth, fmtNum, fmtShort, fmtWeekday, startOfMonth, startOfWeek, toDayKey, todayKey,
} from '../lib/dates';

// The charting library is large, and the rest of the page needn't wait for it.
const WordsChart = lazy(() => import('../components/WordsChart').then((chart) => ({ default: chart.WordsChart })));

export function Home() {
  const docs = useAppStore((s) => s.docs);
  const daily = useAppStore((s) => s.daily);
  const settings = useAppStore((s) => s.settings);
  const projects = useAppStore((s) => s.projects);
  const { newDoc, openDocs } = useDocCommands();
  // oxlint-disable-next-line react/purity -- "today" has to be worked out afresh, or the page goes stale overnight.
  const now = new Date();
  const today = todayKey();

  const weekStart = startOfWeek(now, settings.weekStartsOn);
  const week = buildDays(daily, weekStart, 7, fmtWeekday);
  const weekTotal = week.reduce((s, d) => s + d.words, 0);
  const goal = goalFor(settings);
  const dailyTarget = Math.ceil(goal / daysInMonth(now));
  const monthTotal = sumRange(daily, toDayKey(startOfMonth(now)), today);
  const todayWords = daily[today] ?? 0;

  const sorted = Object.values(docs).sort((a, b) => b.updatedAt - a.updatedAt);
  const last = (settings.lastEditedId && docs[settings.lastEditedId]) || sorted[0];
  const hasProjects = Object.keys(projects).length > 0;
  const loose = sorted.filter((d) => !d.projectId);

  return (
    <div className="page">
      <section className="stats">
        <div className="stat">
          <div className="stat-label">Today</div>
          <div className="stat-value">{fmtNum(todayWords)}</div>
          <div className="stat-sub">
            {todayWords >= dailyTarget ? 'Daily target met' : `${fmtNum(dailyTarget - todayWords)} to daily target`}
          </div>
        </div>
        <div className="stat">
          <div className="stat-label">This week</div>
          <div className="stat-value">{fmtNum(weekTotal)}</div>
          <div className="stat-sub">{fmtShort(weekStart)} – {fmtShort(addDays(weekStart, 6))}</div>
        </div>
        <div className="stat">
          <div className="stat-label">This month</div>
          <div className="stat-value">{fmtNum(monthTotal)}</div>
          <div className="progress" aria-label={`${Math.round((monthTotal / goal) * 100)}% of goal`}>
            <span style={{ width: `${Math.min(100, Math.max(0, (monthTotal / goal) * 100))}%` }} />
          </div>
          <div className="stat-sub">of {fmtNum(goal)} goal</div>
        </div>
      </section>

      <section className="card">
        {/* The size of the chart, so the page doesn't jump when it arrives. */}
        <Suspense fallback={<div style={{ height: 300 }} />}>
          <WordsChart data={week} dailyTarget={dailyTarget} caption="Words written this week" />
        </Suspense>
      </section>

      <section className="actions">
        {last ? (
          <Link className="action primary" to={`/write/${last.id}`}>
            <Icon name="pen" size={22} />
            <span>
              <strong>Continue writing</strong>
              <small>{last.title} · {fmtNum(last.wordCount)} words · {timeAgo(last.updatedAt)}</small>
            </span>
          </Link>
        ) : null}
        <button className="action" onClick={newDoc}>
          <Icon name="plus" size={22} />
          <span><strong>New document</strong><small>Start a blank page</small></span>
        </button>
        {isDesktop && (
          <button className="action" onClick={openDocs}>
            <Icon name="open" size={22} />
            <span><strong>Open document</strong><small>An AuthorsNote file from your computer</small></span>
          </button>
        )}
        <ImportButton className="action">
          <Icon name="upload" size={22} />
          <span><strong>Import file</strong><small>.docx .odt .rtf .md .txt .html</small></span>
        </ImportButton>
        <Link className="action" to="/metrics">
          <Icon name="chart" size={22} />
          <span><strong>Metrics</strong><small>Monthly progress &amp; goal</small></span>
        </Link>
        {last ? (
          <div className="action export-action">
            <Icon name="download" size={22} />
            <span>
              <strong>Export</strong>
              <small>{last.title}</small>
            </span>
            <ExportMenu getDoc={() => getState().docs[last.id]} label={isDesktop ? 'Export' : 'Format'} className="btn small" />
          </div>
        ) : null}
      </section>

      <ProjectCards />

      <section className="card">
        <h2 className="section-title">{hasProjects ? 'Documents not in a project' : 'Your documents'}</h2>
        {loose.length === 0 ? (
          <p className="muted">
            {hasProjects ? 'Every document is in a project.' : 'No documents yet. Start a new one or import a file.'}
          </p>
        ) : (
          <>
            {hasProjects && <p className="muted setting-help">Drag a document onto a project to move it there.</p>}
            <DocList docs={loose} />
          </>
        )}
      </section>
    </div>
  );
}
