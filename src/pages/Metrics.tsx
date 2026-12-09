import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { WordsChart } from '../components/WordsChart';
import { actions, goalFor, projectDaily, projectGoalFor, useAppStore } from '../lib/store';
import { buildDays, sumRange } from '../lib/series';
import {
  addDays, daysInMonth, fmtLong, fmtMonth, fmtNum, fmtShort, fmtWeekday, fromDayKey, startOfMonth,
  startOfWeek, toDayKey, toMonthKey, todayKey,
} from '../lib/dates';

export function Metrics() {
  const allDaily = useAppStore((s) => s.daily);
  const settings = useAppStore((s) => s.settings);
  const projects = useAppStore((s) => s.projects);
  const docLog = useAppStore((s) => s.docLog);
  // The filter lives in the URL (?project=id) so a project page can link straight to it.
  const [params, setParams] = useSearchParams();
  const project = projects[params.get('project') ?? ''];
  const daily = useMemo(
    () => (project ? projectDaily(docLog, project.id) : allDaily),
    [project, docLog, allDaily],
  );
  const goalIn = (m: string) => (project ? projectGoalFor(project, m) : goalFor(settings, m));
  // oxlint-disable-next-line react/purity -- "today" has to be worked out afresh, or the page goes stale overnight.
  const now = new Date();
  const today = todayKey();
  const [view, setView] = useState<'month' | 'week'>('month');
  const [monthOffset, setMonthOffset] = useState(0);
  const [weekOffset, setWeekOffset] = useState(0);

  // Chart range
  const monthStart = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  const weekStart = addDays(startOfWeek(now, settings.weekStartsOn), weekOffset * 7);
  const chartData = view === 'month'
    ? buildDays(daily, monthStart, daysInMonth(monthStart), (d) => String(d.getDate()))
    : buildDays(daily, weekStart, 7, fmtWeekday);
  const chartGoal = goalIn(toMonthKey(view === 'month' ? monthStart : weekStart));
  const chartTarget = Math.ceil(chartGoal / daysInMonth(view === 'month' ? monthStart : weekStart));
  const rangeLabel = view === 'month'
    ? fmtMonth(monthStart)
    : `${fmtShort(weekStart)} – ${fmtShort(addDays(weekStart, 6))}`;

  // Goal figures are always about the current month.
  const month = toMonthKey(now);
  const goal = goalIn(month);
  const since = settings.countSince ?? toDayKey(startOfMonth(now));
  const total = sumRange(daily, since, today);
  const left = Math.max(0, goal - total);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const daysRemaining = monthEnd.getDate() - now.getDate() + 1; // including today
  const writtenBeforeToday = total - (daily[today] ?? 0);
  const neededPerDay = Math.ceil(Math.max(0, goal - writtenBeforeToday) / daysRemaining);
  const pct = goal > 0 ? Math.min(100, (total / goal) * 100) : 0;

  const monthDays = buildDays(daily, startOfMonth(now), now.getDate(), String);
  const best = monthDays.reduce((b, d) => (d.words > b.words ? d : b), monthDays[0]);
  let streak = 0;
  for (let d = (daily[today] ?? 0) > 0 ? now : addDays(now, -1); (daily[toDayKey(d)] ?? 0) > 0; d = addDays(d, -1)) streak++;

  return (
    <div className="page">
      <div className="section-head">
        <h1 className="page-title">Metrics</h1>
        {Object.keys(projects).length > 0 && (
          <label className="metrics-filter">
            <span className="setting-label">Show</span>
            <select
              className="setting-select"
              value={project?.id ?? ''}
              onChange={(e) => setParams(e.target.value ? { project: e.target.value } : {})}
            >
              <option value="">All writing</option>
              {Object.values(projects).sort((a, b) => a.name.localeCompare(b.name)).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {project && (
        <p className="muted setting-help">
          Counts the words written in this project's documents since AuthorsNote started tracking projects.
        </p>
      )}

      <section className="card">
        <div className="chart-controls">
          <div className="segmented" role="group" aria-label="Range">
            <button className={view === 'month' ? 'active' : ''} onClick={() => setView('month')}>Month</button>
            <button className={view === 'week' ? 'active' : ''} onClick={() => setView('week')}>Week</button>
          </div>
          <div className="pager">
            <button
              className="icon-btn" aria-label="Previous"
              onClick={() => (view === 'month' ? setMonthOffset((o) => o - 1) : setWeekOffset((o) => o - 1))}
            >‹</button>
            <span className="pager-label">{rangeLabel}</span>
            <button
              className="icon-btn" aria-label="Next"
              onClick={() => (view === 'month' ? setMonthOffset((o) => o + 1) : setWeekOffset((o) => o + 1))}
            >›</button>
            {(view === 'month' ? monthOffset : weekOffset) !== 0 && (
              <button className="btn small ghost" onClick={() => (view === 'month' ? setMonthOffset(0) : setWeekOffset(0))}>
                Today
              </button>
            )}
          </div>
        </div>
        <WordsChart
          data={chartData}
          dailyTarget={chartTarget}
          height={300}
          caption={`Words per day, ${rangeLabel}`}
        />
      </section>

      <section className="metrics-grid">
        <div className="card metric">
          <label className="stat-label" htmlFor="since">Total words since</label>
          <div className="inline-field">
            <input
              id="since" type="date" value={since} max={today}
              onChange={(e) => actions.setCountSince(e.target.value || null)}
            />
            {settings.countSince && (
              <button className="btn small ghost" onClick={() => actions.setCountSince(null)}>Reset to 1st</button>
            )}
          </div>
          <div className="stat-value big">{fmtNum(total)}</div>
          <div className="stat-sub">from {fmtLong(fromDayKey(since))} through today</div>
        </div>

        <div className="card metric">
          <label className="stat-label" htmlFor="goal">Goal for {fmtMonth(now)}</label>
          <div className="inline-field">
            <input
              id="goal" type="number" min={0} step={1000} value={goal}
              onChange={(e) => {
                const value = Number(e.target.value) || 0;
                if (project) actions.setProjectGoal(project.id, month, value);
                else actions.setGoal(month, value);
              }}
            />
            <span className="muted">words</span>
          </div>
          <div className="progress large" aria-label={`${Math.round(pct)}% of goal`}>
            <span style={{ width: `${Math.max(0, pct)}%` }} />
          </div>
          <div className="stat-sub">{Math.round(pct)}% complete</div>
        </div>

        <div className="card metric">
          <div className="stat-label">Words left to goal</div>
          <div className="stat-value big">{left === 0 ? '🎉 0' : fmtNum(left)}</div>
          <div className="stat-sub">
            {left === 0
              ? 'Goal reached. Well done!'
              : `${fmtNum(neededPerDay)} words/day to finish by ${fmtShort(monthEnd)} (${daysRemaining} day${daysRemaining === 1 ? '' : 's'} left)`}
          </div>
        </div>

        <div className="card metric">
          <div className="stat-label">This month at a glance</div>
          <dl className="mini-stats">
            <div><dt>Best day</dt><dd>{best && best.words > 0 ? `${fmtNum(best.words)} (${best.fullLabel})` : '—'}</dd></div>
            <div><dt>Current streak</dt><dd>{streak} day{streak === 1 ? '' : 's'}</dd></div>
            <div><dt>Daily average</dt><dd>{fmtNum(Math.round(sumRange(daily, toDayKey(startOfMonth(now)), today) / now.getDate()))}</dd></div>
            <div>
              <dt>Week starts on</dt>
              <dd>
                <select value={settings.weekStartsOn} onChange={(e) => actions.setWeekStartsOn(Number(e.target.value) as 0 | 1)}>
                  <option value={0}>Sunday</option>
                  <option value={1}>Monday</option>
                </select>
              </dd>
            </div>
          </dl>
        </div>
      </section>
    </div>
  );
}
