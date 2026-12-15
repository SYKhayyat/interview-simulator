// The small display pieces the report sections share: a score, a STAR row and
// a delivery signal.
import type { DeliverySignal, Star } from '@isim/core';
import { gradeWords } from '@isim/core/labels';

/** The overall score out of 5 as a ring, coloured by its grade. */
export function ScoreRing(props: { score: number }) {
  const g = gradeWords(props.score);
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <div class={`ring ring-${g.level}`} role="img" aria-label={`${props.score} out of 5, ${g.label}`}>
      <svg viewBox="0 0 132 132" aria-hidden="true">
        <circle class="ring-track" cx="66" cy="66" r={r} />
        <circle class="ring-val" cx="66" cy="66" r={r} stroke-dasharray={c} stroke-dashoffset={c * (1 - Math.max(0, Math.min(5, props.score)) / 5)} />
      </svg>
      <div class="ring-text" aria-hidden="true"><b>{props.score}</b><span>out of 5</span></div>
    </div>
  );
}

export function Grade(props: { score: number }) {
  const g = gradeWords(props.score);
  return <span class={`grade grade-${g.level}`}>{g.label} <span class="grade-score">{props.score} / 5</span></span>;
}

const STAR_ELEMENTS: [string, 'situation' | 'task' | 'action' | 'result'][] = [
  ['Situation', 'situation'], ['Task', 'task'], ['Action', 'action'], ['Result', 'result'],
];

/** S T A R shown as four scores out of 3, the missing ones called out. */
export function StarRow(props: { star: Star; label: string }) {
  return (
    <div class="star-row">
      <span class="small muted">{props.label}</span>
      <div class="star-items">
        {STAR_ELEMENTS.map(([name, key]) => {
          const v = props.star[key];
          return (
            <span class={`star-item ${v <= 1 ? 'star-missing' : ''}`} key={key} title={`${name}: ${v}/3`}>
              <b>{name[0]}</b> {v}/3
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function Signal(props: { s: DeliverySignal }) {
  const { s } = props;
  return (
    <div class={`signal signal-${s.kind}`}>
      <strong>{s.label}.</strong> <span class="muted">{s.detail}</span>
      <p class="small">{s.drill}</p>
    </div>
  );
}
