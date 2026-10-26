import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fmtNum } from '../lib/dates';

export interface DayDatum {
  key: string;
  /** Short axis label, e.g. "Mon" or "14". */
  label: string;
  /** Long label for tooltips and the table, e.g. "Mon, Nov 14". */
  fullLabel: string;
  words: number;
  isToday: boolean;
  isFuture: boolean;
}

interface Props {
  data: DayDatum[];
  /** Daily words needed to hit the monthly goal; drawn as a reference line. */
  dailyTarget?: number;
  height?: number;
  caption: string;
}

/** Clean y-axis ticks (0, 1K, 2K, …) covering [min, max]. */
function niceTicks(min: number, max: number): number[] {
  const raw = (max - min) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= raw)!;
  const ticks: number[] = [];
  for (let t = Math.floor(min / step) * step; t < max + step; t += step) ticks.push(t);
  return ticks;
}

const compact = (n: number) => (Math.abs(n) >= 1000 ? `${+(n / 1000).toFixed(1)}K` : String(n));

function ChartTooltip({ active, payload, dailyTarget }: {
  active?: boolean;
  payload?: { payload: DayDatum }[];
  dailyTarget?: number;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-date">{d.fullLabel}</div>
      <div className="chart-tooltip-value">{fmtNum(d.words)} words</div>
      {dailyTarget ? (
        <div className="chart-tooltip-note">
          {d.words >= dailyTarget ? 'Target met' : `${fmtNum(dailyTarget - d.words)} short of target`}
        </div>
      ) : null}
    </div>
  );
}

/** Words-per-day bar chart with a built-in table view. */
export function WordsChart({ data, dailyTarget, height = 260, caption }: Props) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const max = Math.max(dailyTarget ?? 0, ...data.map((d) => d.words), 100);
  const ticks = niceTicks(Math.min(0, ...data.map((d) => d.words)), max);

  return (
    <figure className="words-chart">
      <div className="words-chart-head">
        <figcaption>{caption}</figcaption>
        <div className="segmented" role="group" aria-label="Display as">
          <button className={view === 'chart' ? 'active' : ''} onClick={() => setView('chart')}>Chart</button>
          <button className={view === 'table' ? 'active' : ''} onClick={() => setView('table')}>Table</button>
        </div>
      </div>

      {view === 'chart' ? (
        <div style={{ height }} aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 16, right: 8, bottom: 0, left: -8 }} barCategoryGap="20%">
              <CartesianGrid vertical={false} stroke="var(--grid)" strokeWidth={1} />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={{ stroke: 'var(--grid)' }}
                interval={data.length > 14 ? 1 : 0}
                tick={({ x, y, payload, index }) => (
                  <text
                    x={x} y={Number(y) + 14} textAnchor="middle" fontSize={12}
                    fill={data[index]?.isToday ? 'var(--text)' : 'var(--text-muted)'}
                    fontWeight={data[index]?.isToday ? 700 : 400}
                  >
                    {payload.value}
                  </text>
                )}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                tickFormatter={compact}
                tick={{ fontSize: 12, fill: 'var(--text-muted)' }}
                domain={[ticks[0], ticks[ticks.length - 1]]}
                ticks={ticks}
                width={48}
              />
              <Tooltip
                cursor={{ fill: 'var(--hover)' }}
                content={<ChartTooltip dailyTarget={dailyTarget} />}
                isAnimationActive={false}
              />
              {dailyTarget ? (
                <ReferenceLine
                  y={dailyTarget}
                  stroke="var(--text-muted)"
                  strokeWidth={1}
                  label={{ value: `Daily target ${fmtNum(dailyTarget)}`, position: 'insideTopRight', fontSize: 11, fill: 'var(--text-muted)' }}
                />
              ) : null}
              <Bar dataKey="words" fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : null}

      <div className={view === 'table' ? 'table-wrap' : 'sr-only'}>
        <table className="data-table">
          <thead>
            <tr><th scope="col">Day</th><th scope="col" className="num">Words</th>{dailyTarget ? <th scope="col" className="num">vs. target</th> : null}</tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key} className={d.isToday ? 'today' : d.isFuture ? 'future' : ''}>
                <th scope="row">{d.fullLabel}{d.isToday ? ' (today)' : ''}</th>
                <td className="num">{d.isFuture ? '' : fmtNum(d.words)}</td>
                {dailyTarget ? (
                  <td className="num">{d.isFuture ? '' : d.words >= dailyTarget ? '✓ met' : `−${fmtNum(dailyTarget - d.words)}`}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row">Total</th><td className="num">{fmtNum(data.reduce((s, d) => s + d.words, 0))}</td>{dailyTarget ? <td /> : null}</tr>
          </tfoot>
        </table>
      </div>
    </figure>
  );
}
