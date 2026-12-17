// The "Did you fix that?" card (idea 1): the previous report's top fix, and
// how this interview did on it. Only the owner sees it: a shared report has
// no business talking about last time.
import type { Report } from '@isim/core';

const RESULT: Record<NonNullable<Report['lastTime']>['result'], { label: string; cls: string }> = {
  yes: { label: 'Yes', cls: 'lt-yes' },
  partly: { label: 'Partly', cls: 'lt-partly' },
  not_yet: { label: 'Not yet', cls: 'lt-not-yet' },
  no_chance: { label: 'No chance to show it', cls: 'lt-no-chance' },
};

export function LastTime(props: { lastTime: NonNullable<Report['lastTime']> }) {
  const r = RESULT[props.lastTime.result];
  return (
    <section class={`card last-time ${r.cls}`} aria-label="How you did on your last top fix">
      <p class="small muted lt-fix">Last time, your top fix was: “{props.lastTime.fix}”</p>
      <p class="lt-verdict">
        <span class={`lt-badge ${r.cls}`}>{r.label}</span> {props.lastTime.note}
      </p>
    </section>
  );
}
