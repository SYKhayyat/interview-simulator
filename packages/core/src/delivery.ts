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
  // Pace has its own measure (too fast / too slow); a "Rushed" signal here only said it twice.
  if (pr !== null && pr < DELIVERY.flatSt) {
    out.push({ kind: 'flat', label: 'Sounds flat', detail: 'Your voice stayed on nearly the same note, with little rise and fall.', drill: 'Let your voice rise on the key word and fall at the end of the thought.' });
  } else if (pr !== null && wpm !== null && wpm < DELIVERY.lowEnergyWpm && pr < DELIVERY.lowEnergySt) {
    out.push({ kind: 'low_energy', label: 'Low energy', detail: `Slow (${wpm} wpm), with only a little rise and fall in your voice.`, drill: 'Add energy: a little faster, and more pitch movement.' });
  }
  // "Settled" is praise, so it needs something measured and nothing flagged against it.
  const f = m.flags;
  const flagged = f.fillers || f.tooFast || f.tooSlow || f.longPause || f.repeats;
  if (!out.length && !flagged && (wpm !== null || pr !== null)) {
    // Never "even pitch": the voice variety figure beside this may well say "Lively".
    const what = wpm === null ? 'Your voice rose and fell naturally' : pr === null ? 'A comfortable pace' : 'A comfortable pace, and your voice rose and fell naturally';
    out.push({ kind: 'steady', label: 'Settled', detail: `${what}.`, drill: 'Keep this: it reads as calm and in control.' });
  }
  return out;
}

/** A habit across the interview, said about the interview: one answer's own figures would read as totals. */
const ACROSS: Partial<Record<DeliverySignal['kind'], (often: string) => string>> = {
  nervous: (often) => `Fillers, pauses or restarts piled up in ${often}.`,
  flat: (often) => `Your voice stayed on nearly the same note in ${often}.`,
  low_energy: (often) => `You spoke slowly, with only a little rise and fall, in ${often}.`,
};

/**
 * How the whole interview sounded: the signals heard in more than half of the
 * answers (at most two), "Settled" when every answer was, else nothing. One flat
 * answer stays on its own card. More than half also keeps this in step with the
 * voice variety tile, a median: "Sounds flat" can then never sit beside "Lively".
 */
export function interviewDelivery(answers: { signals?: DeliverySignal[] | null }[]): DeliverySignal[] {
  const counts = new Map<string, { n: number; sig: DeliverySignal }>();
  for (const a of answers) {
    for (const s of a.signals ?? []) {
      if (s.kind === 'steady') continue;
      const c = counts.get(s.kind);
      if (c) c.n++; else counts.set(s.kind, { n: 1, sig: s });
    }
  }
  const total = answers.length;
  const habits = [...counts.values()].filter((c) => c.n * 2 > total).sort((a, b) => b.n - a.n).slice(0, 2);
  if (habits.length) {
    return habits.map(({ n, sig }) => {
      const often = total === 1 ? 'your answer' : n === total ? `all ${total} answers` : `${n} of ${total} answers`;
      return { ...sig, detail: ACROSS[sig.kind]?.(often) ?? sig.detail };
    });
  }
  const settled = total > 0 && answers.every((a) => a.signals?.some((s) => s.kind === 'steady'));
  return !settled ? [] : [{ kind: 'steady', label: 'Settled', detail: 'You sounded calm and in control from start to finish.', drill: 'Keep it up.' }];
}
