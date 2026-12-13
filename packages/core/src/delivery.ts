// Delivery inference (idea 11): turn the measured features into what they *sound like*.
// Grounded in the prosody/anxiety literature summarised in docs/PLAN-REPORT-INTELLIGENCE.md
// §1: pauses of both kinds rise with nerves; low pitch range reads flat; pace is an arousal
// cue, not a fixed "nervous = faster" sign. Wording is direct but never a diagnosis and
// never about accent.
import type { DeliverySignal, Measures, ProsodySummary } from './types.ts';

export const DELIVERY = {
  fillersPerMinute: 5,
  hesitantPauses: 3,
  slowStartMs: 10_000,
  repeats: 3,
  rushedWpm: 180,
  fastWithFillersWpm: 160,
  flatSt: 2.0,
  lowEnergyWpm: 110,
  lowEnergySt: 2.5,
} as const;

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Signals for one answer from its measures and, when a recording was measured, its pitch. */
export function deliverySignals(m: Measures, prosody?: ProsodySummary | null): DeliverySignal[] {
  const out: DeliverySignal[] = [];
  const fpm = m.fillerPerMinute ?? 0;
  const pauses = m.pauses?.length ?? 0;
  const repeats = m.repeats?.length ?? 0;
  const wpm = m.wordsPerMinute ?? null;
  const pr = prosody?.pitchRange ?? null;

  const shaky = fpm > DELIVERY.fillersPerMinute && (pauses >= DELIVERY.hesitantPauses || (m.timeToStartMs ?? 0) > DELIVERY.slowStartMs);
  if (shaky || repeats >= DELIVERY.repeats) {
    const bits = [
      `${m.fillerCount} filler ${m.fillerCount === 1 ? 'word' : 'words'}${m.fillerPerMinute != null ? ` (${m.fillerPerMinute}/min)` : ''}`,
      pauses ? `${pauses} ${pauses === 1 ? 'pause' : 'pauses'}` : null,
      repeats ? `${repeats} ${repeats === 1 ? 'restart' : 'restarts'}` : null,
    ].filter(Boolean).join(', ');
    out.push({ kind: 'nervous', label: 'A little nervous', detail: `${bits}.`, drill: 'Pause silently instead of filling the gap, and take one breath before your first word.' });
  }
  if (wpm !== null && (wpm > DELIVERY.rushedWpm || (wpm > DELIVERY.fastWithFillersWpm && fpm > DELIVERY.fillersPerMinute))) {
    out.push({ kind: 'rushed', label: 'Rushed', detail: `You spoke at ${wpm} words a minute.`, drill: 'Take a breath at each comma; about 150 words a minute is the sweet spot.' });
  }
  if (pr !== null && pr < DELIVERY.flatSt) {
    out.push({ kind: 'flat', label: 'Sounds flat', detail: `Your pitch moved only ${r1(pr)} semitones; a lively voice moves about 5.`, drill: 'Let your voice rise on the key word and fall at the end of the thought.' });
  } else if (pr !== null && wpm !== null && wpm < DELIVERY.lowEnergyWpm && pr < DELIVERY.lowEnergySt) {
    out.push({ kind: 'low_energy', label: 'Low energy', detail: `Slow (${wpm} wpm) with a steady pitch.`, drill: 'Add energy: a little faster, and more pitch movement.' });
  }
  if (!out.length) out.push({ kind: 'steady', label: 'Settled', detail: 'Pace and pitch stayed even.', drill: 'Keep this: it reads as calm and in control.' });
  return out;
}

/** The interview's dominant signals (at most two), or "Settled" when nothing stood out. */
export function interviewDelivery(answers: { signals?: DeliverySignal[] | null }[]): DeliverySignal[] {
  const counts = new Map<string, { n: number; sig: DeliverySignal }>();
  for (const a of answers) {
    for (const s of a.signals ?? []) {
      if (s.kind === 'steady') continue;
      const c = counts.get(s.kind);
      if (c) c.n++; else counts.set(s.kind, { n: 1, sig: s });
    }
  }
  const ranked = [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 2).map((c) => c.sig);
  return ranked.length ? ranked : [{ kind: 'steady', label: 'Settled', detail: 'Pace and pitch stayed even across the interview.', drill: 'Keep it up.' }];
}
