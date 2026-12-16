// The seam between two answers: one glance back at the answer just given, in
// the moment the interviewer is writing the next question and an acknowledgement
// is playing. A decision model answers a fixed set of questions about that
// answer (yes/no, a choice, a score) and writes nothing; every word the candidate
// reads is written here, so nothing can be invented at 3 a.m. on a bad day.
//
// Two readers can fill those codes. The rules (the default) only say what can be
// counted: how long it was, "we" against "I", sentences that start the same way.
// Whether it answered the question, had an ending or gave an example is a matter
// of meaning, so only the model may say it; without the model nothing is said.
import type { DecideResult, Hint, Turn } from './types.ts';

/** What is asked about every answer. Fixed, so the hints stay a closed set. */
export const HINT_QUESTIONS = [
  { id: 'answered', kind: 'yes_no', text: 'Does this answer address the question that was asked, rather than a neighbouring one?' },
  { id: 'outcome', kind: 'yes_no', text: 'Does the answer say what happened in the end: a result, a change, or what was learned?' },
  { id: 'specific', kind: 'yes_no', text: 'Does the answer give a particular example (a time, a place, people, numbers) rather than a general description?' },
  { id: 'own_part', kind: 'choice', text: 'Whose actions does the answer describe?', options: ['own', 'mixed', 'team'] },
  { id: 'ramble', kind: 'yes_no', text: 'Does the answer repeat a point or wander away from the question before it ends?' },
  { id: 'length', kind: 'choice', text: 'Is this answer shorter than, about right for, or longer than the question needed?', options: ['short', 'right', 'long'] },
] as const;

export type HintQuestionId = (typeof HINT_QUESTIONS)[number]['id'];

/** A yes/no is read as settled past this; below it the answer is "we cannot say". */
const SURE = 0.7;

const yes = (d: DecideResult | undefined): boolean | null => {
  if (!d || typeof d.probability !== 'number') return null;
  return d.probability >= SURE ? true : d.probability <= 1 - SURE ? false : null;
};
const pick = (d: DecideResult | undefined, want: string): boolean => d?.choice === want;

/**
 * The line shown between answers, or null when there is nothing worth saying.
 * Only one, the worst first: the gap lasts two or three seconds, and a list there is noise.
 * Every sentence is written here: the model never supplies text, only a code.
 */
export function hintFor(results: DecideResult[], turn: Turn, source = 'rules'): Hint | null {
  const by = new Map(results.map((r) => [r.id, r]));
  const codes: Hint['codes'] = {};
  for (const q of HINT_QUESTIONS) {
    const r = by.get(q.id);
    codes[q.id] = q.kind === 'yes_no' ? yes(r) : q.kind === 'choice' ? (r?.choice ?? null) : (r?.score ?? null);
  }
  const asked = JSON.stringify(turn.prompt).slice(0, 240);
  const says = (text: string, why: string): Hint => ({ text, why, codes, question: asked, source });

  if (codes.answered === false) {
    return says('That answer drifted from the question. Next one: say the question back to yourself once, then answer that.', 'answered=false');
  }
  if (codes.answered === true && codes.outcome === false) {
    return says('No ending in that one. Finish the next answer with what happened: the result, the change, or what you took from it.', 'outcome=false');
  }
  if (codes.specific === false) {
    return says('That stayed general. Next answer: one real time, with the people and the numbers in it.', 'specific=false');
  }
  if (codes.ramble === true) {
    // The rules counted openings; only the model read the answer for wandering.
    return says(source === 'rules'
      ? 'Several sentences started the same way. Make each point once, then move on.'
      : 'That one wandered. Two points and a result is enough: say them, then stop.', 'ramble=true');
  }
  if (pick(by.get('own_part'), 'team')) {
    return says('Mostly "we" in that one. Say what you did, so the listener can hear your part.', 'own_part=team');
  }
  if (pick(by.get('length'), 'long')) {
    return says('That ran long. The next one only needs the point and the result.', 'length=long');
  }
  if (pick(by.get('length'), 'short')) {
    return says('That was quick. The next one can take one more sentence of detail.', 'length=short');
  }
  if (codes.outcome === true && codes.own_part === 'own') {
    return says('That landed: a result and your own part in it. Keep that shape.', 'outcome=true;own_part=own');
  }
  return null;
}

/** This many sentences opening with the same three words is a habit the listener hears. */
const SAME_OPENING = 3;

/**
 * The offline reading: only what the words can be counted for. A question it
 * has no count for is left out, which hintFor reads as "we cannot say": a word
 * list cannot tell "nothing much came of it" from a result.
 */
export function rulesDecide(transcript: string): DecideResult[] {
  const words = transcript.trim().split(/\s+/).filter(Boolean);
  const we = (transcript.match(/\bwe\b/gi) ?? []).length;
  const i = (transcript.match(/\bI\b/g) ?? []).length;
  const openings = new Map<string, number>();
  for (const s of transcript.split(/(?<=[.!?])\s+/)) {
    const first = s.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 3);
    if (first.length === 3) openings.set(first.join(' '), (openings.get(first.join(' ')) ?? 0) + 1);
  }
  const repeated = Math.max(0, ...openings.values()) >= SAME_OPENING;
  const out: DecideResult[] = [
    { id: 'ramble', kind: 'yes_no', probability: repeated ? 0.9 : 0.1 },
    { id: 'length', kind: 'choice', choice: words.length < 40 ? 'short' : words.length > 420 ? 'long' : 'right' },
  ];
  // One "we" in passing says nothing about whose work it was.
  if (we >= 2 && we > i * 2) out.push({ id: 'own_part', kind: 'choice', choice: 'team' });
  else if (i > 0) out.push({ id: 'own_part', kind: 'choice', choice: we === 0 ? 'own' : 'mixed' });
  return out;
}
