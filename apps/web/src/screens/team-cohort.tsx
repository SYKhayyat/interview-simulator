// The whole cohort on one picture: every finished interview as a point, oldest
// left, one line per figure. An instructor reads the shape — whether the class
// is improving, and where it is stuck — without opening a single report.
import type { TeamRow } from '@isim/core/team';
import { plot } from '../lib/chart.ts';

interface Line {
  key: string;
  label: string;
  format: (v: number) => string;
  pick: (m: NonNullable<TeamRow['metrics']>) => number | null;
}

const LINES: Line[] = [
  { key: 'score', label: 'Score', format: (v) => `${v}/5`, pick: (m) => m.score },
  { key: 'fillers', label: 'Fillers a minute', format: (v) => `${v}`, pick: (m) => m.fillerPerMinute },
  { key: 'wpm', label: 'Pace', format: (v) => `${v} wpm`, pick: (m) => m.wpm },
  { key: 'pitch', label: 'Voice variety', format: (v) => `${v} ST`, pick: (m) => m.pitchRangeST },
];

/** Two points make a line; one is a dot, which the tiles already cover. */
const MIN_POINTS = 2;

export function CohortChart(props: { rows: TeamRow[] }) {
  // Oldest first, drills left out: a drill is one question asked again, not a new interview.
  const points = props.rows
    .filter((r) => r.metrics && !r.interview.drillTurnId)
    .sort((a, b) => a.interview.startedAt.localeCompare(b.interview.startedAt));
  if (points.length < MIN_POINTS) return null;
  const lines = LINES
    .map((l) => ({ ...l, values: points.map((r) => l.pick(r.metrics!)) }))
    .filter((l) => l.values.filter((v) => typeof v === 'number').length >= MIN_POINTS);
  if (!lines.length) return null;

  const first = new Date(points[0]!.interview.startedAt);
  const last = new Date(points[points.length - 1]!.interview.startedAt);
  const day = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return (
    <section class="card cohort" aria-labelledby="cohort-heading">
      <h2 id="cohort-heading">The class, interview by interview</h2>
      <p class="small muted">
        {points.length} finished interviews with a report, {day(first)} to {day(last)}. Each point is one interview's own median.
      </p>
      <div class="series-grid">
        {lines.map((l) => {
          const p = plot(l.values, { width: 560, height: 84 });
          if (!p) return null;
          return (
            <div class="series-line" key={l.key}>
              <div class="series-head">
                <span class="small muted">{l.label}</span>
                <span class="series-last">{l.format(p.last)}</span>
              </div>
              <svg viewBox="0 0 560 84" class="series-svg" preserveAspectRatio="none" role="img"
                aria-label={`${l.label} per interview, oldest to newest: ${p.points.map((pt) => l.format(pt.value)).join(', ')}`}>
                <path d={p.path} />
                {p.points.map((pt) => <circle key={pt.index} cx={pt.x} cy={pt.y} r={3.5} />)}
              </svg>
              <div class="series-foot small muted">
                <span>{day(first)}</span>
                {p.change !== null && <span>{p.change === 0 ? 'no change' : `${p.change > 0 ? '↑' : '↓'} ${l.format(Math.abs(p.change))}`}</span>}
                <span>{day(last)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
