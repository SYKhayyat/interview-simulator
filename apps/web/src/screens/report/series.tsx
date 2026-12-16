// The interview as a line: how each measured habit moved from one answer to the
// next. The aggregate panel says what the numbers are; this says which way they
// went, which is the one thing a list of medians cannot show.
import type { AnswerFeedback } from '@isim/core';
import { pitchWords } from '@isim/core';
import { plot } from '../../lib/chart.ts';
import { seconds } from '../../lib/format.ts';

interface Line {
  key: string;
  label: string;
  /** One value per answer, in the order they were given; null where it was not measured. */
  values: (number | null)[];
  format: (v: number) => string;
  /** How far it moved, where that is not read the way a value is. */
  change?: (by: number) => string;
}

/** Two answers make a direction; one makes a fact, which the aggregate panel already gives. */
const MIN_ANSWERS = 2;

const wholeSeconds = (ms: number) => `${Math.round(ms / 1000)} s`;

const linesOf = (answers: AnswerFeedback[]): Line[] => [
  { key: 'fillers', label: 'Filler words per minute', values: answers.map((a) => a.measures.fillerPerMinute), format: (v) => `${v}/min` },
  { key: 'wpm', label: 'Pace', values: answers.map((a) => a.measures.wordsPerMinute ?? null), format: (v) => `${v} wpm` },
  { key: 'pitch', label: 'Voice variety', values: answers.map((a) => a.pitchRangeST ?? null), format: (v) => pitchWords(v), change: (by) => `${by} semitone${by === 1 ? '' : 's'}` },
  { key: 'length', label: 'Answer length', values: answers.map((a) => a.measures.answerLengthMs), format: wholeSeconds },
  { key: 'start', label: 'Time to start', values: answers.map((a) => a.measures.timeToStartMs ?? null), format: seconds },
];

/**
 * Answer by answer. Drawn only with two answers and two measured points on a
 * line: one answer is a fact, not a direction.
 */
export function AnswerSeries(props: { answers: AnswerFeedback[]; labels: Map<string, string>; keepsFillers: boolean }) {
  const turnIds = props.answers.map((a) => a.turnId);
  const lines = linesOf(props.answers).filter((l) => (l.key !== 'fillers' || props.keepsFillers) && l.values.filter((v) => typeof v === 'number').length >= MIN_ANSWERS);
  if (props.answers.length < MIN_ANSWERS || lines.length === 0) return null;
  return (
    <section class="card series">
      <h2>Answer by answer</h2>
      <p class="small muted">Each question you answered, left to right, and what the numbers did across them.</p>
      <div class="series-grid">
        {lines.map((line) => <SeriesLine key={line.key} line={line} labels={props.labels} turnIds={turnIds} />)}
      </div>
    </section>
  );
}

function SeriesLine(props: { line: Line; labels: Map<string, string>; turnIds: string[] }) {
  const { line, labels, turnIds } = props;
  const size = { width: 560, height: 96 };
  const p = plot(line.values, size);
  if (!p) return null;
  const name = (i: number) => labels.get(turnIds[i] ?? '') ?? `Answer ${i + 1}`;
  const first = p.points[0]!;
  return (
    <div class="series-line">
      <div class="series-head">
        <span class="small muted">{line.label}</span>
        <span class="series-last">{line.format(p.last)}</span>
      </div>
      <svg viewBox={`0 0 ${size.width} ${size.height}`} class="series-svg" preserveAspectRatio="none" role="img"
        aria-label={`${line.label} for each answer: ${p.points.map((pt) => line.format(pt.value)).join(', ')}`}>
        <path d={p.path} />
        {p.points.map((pt) => (
          <circle key={pt.index} cx={pt.x} cy={pt.y} r={4}>
            <title>{`${name(pt.index)}: ${line.format(pt.value)}`}</title>
          </circle>
        ))}
      </svg>
      <div class="series-foot small muted">
        <span>{name(first.index)}</span>
        {p.change !== null && <span>{p.change === 0 ? 'no change' : `${p.change > 0 ? '↑' : '↓'} ${(line.change ?? line.format)(Math.abs(p.change))}`}</span>}
        <span>{name(p.points[p.points.length - 1]!.index)}</span>
      </div>
    </div>
  );
}
