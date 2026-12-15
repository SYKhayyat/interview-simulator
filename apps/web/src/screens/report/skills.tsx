// What came of each skill the job posting asked for. Only with a posting.
import type { SkillResult } from '@isim/core';

const SAYS: Record<SkillResult['status'], string> = {
  shown: 'You showed this',
  asked: "We asked, but it didn't come through",
  not_asked: 'It never came up',
};

export function SkillsCard(props: { skills: SkillResult[]; labels: Map<string, string> }) {
  return (
    <section class="card" id="skills">
      <h2>What the job asks for</h2>
      <ul class="skills">
        {props.skills.map((s) => (
          <li key={s.name}>
            <strong>{s.name}</strong>
            <span class={s.status === 'shown' ? 'ok' : 'muted'}>
              {SAYS[s.status]}
              {s.turnId && <> {s.status === 'shown' ? 'in ' : '('}<a href={`#a-${s.turnId}`}>{props.labels.get(s.turnId) ?? 'this answer'}</a>{s.status === 'shown' ? '' : ')'}</>}
            </span>
            {s.quote && <q>{s.quote}</q>}
          </li>
        ))}
      </ul>
      {props.skills.some((s) => s.status === 'not_asked') && (
        <p class="muted small">A skill that never came up says nothing about you: no question got to it this time.</p>
      )}
    </section>
  );
}
