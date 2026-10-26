import { Link, useNavigate } from 'react-router-dom';
import { WordsChart } from '../components/WordsChart';
import { ExportMenu } from '../components/ExportMenu';
import { ImportButton } from '../components/ImportButton';
import { Icon } from '../components/Icon';
import { actions, getState, goalFor, useAppState } from '../lib/store';
import { buildDays, sumRange } from '../lib/series';
import {
  addDays, daysInMonth, fmtNum, fmtShort, fmtWeekday, startOfMonth, startOfWeek, toDayKey, todayKey,
} from '../lib/dates';

const timeAgo = (t: number) => {
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

export function Home() {
  const { docs, daily, settings } = useAppState();
  const navigate = useNavigate();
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

  const newDoc = () => navigate(`/write/${actions.createDoc()}`);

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
        <WordsChart data={week} dailyTarget={dailyTarget} caption="Words written this week" />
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
            <ExportMenu getDoc={() => getState().docs[last.id]} label="Format" className="btn small" />
          </div>
        ) : null}
      </section>

      <section className="card">
        <h2 className="section-title">Your documents</h2>
        {sorted.length === 0 ? (
          <p className="muted">No documents yet. Start a new one or import a file.</p>
        ) : (
          <ul className="doc-list">
            {sorted.map((d) => (
              <li key={d.id}>
                <Link to={`/write/${d.id}`} className="doc-link">
                  <Icon name="file" />
                  <span className="doc-title">{d.title || 'Untitled document'}</span>
                </Link>
                <span className="doc-meta">{fmtNum(d.wordCount)} words · {timeAgo(d.updatedAt)}</span>
                <span className="doc-actions">
                  <ExportMenu getDoc={() => getState().docs[d.id]} label="" className="icon-btn" />
                  <button
                    className="icon-btn"
                    title="Delete document"
                    aria-label={`Delete ${d.title}`}
                    onClick={() => {
                      if (confirm(`Delete "${d.title}"? This can't be undone. Your daily word counts are kept.`)) actions.deleteDoc(d.id);
                    }}
                  >
                    <Icon name="trash" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
