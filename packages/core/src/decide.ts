// The seam between two answers: one glance back at the answer just given, in
// the moment the interviewer is writing the next question and an acknowledgement
// is playing. A decision model answers a fixed set of questions about that
// answer (yes/no, a choice, a score) and writes nothing; every word the candidate
// reads is written here, so nothing can be invented at 3 a.m. on a bad day.
//
// Rules are asked first, because a count is a count: the model is only used for
// the things arithmetic cannot see — did this answer the question, was there an
// outcome, was it their own part.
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

/**
 * Which reading of one answer wins, worst first. Only one hint is shown: the
 * seam lasts two or three seconds, and a list there is noise.
 */
const PRIORITY: HintQuestionId[] = ['answered', 'outcome', 'specific', 'ramble', 'own_part', 'length'];

const yes = (d: DecideResult | undefined): boolean | null => {
  if (!d || typeof d.probability !== 'number') return null;
  return d.probability >= SURE ? true : d.probability <= 1 - SURE ? false : null;
};
const pick = (d: DecideResult | undefined, want: string): boolean => d?.choice === want;

/**
 * The line shown between answers, or null when there is nothing worth saying.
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
    return says('That one wandered. Two points and a result is enough: say them, then stop.', 'ramble=true');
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

const NUMBER_WORDS = /\b\d[\d,.]*\b|\b(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|fifty|hundred|thousand|percent)\b/i;
const OUTCOME = /\b(result|results|outcome|shipped|launched|delivered|fixed|reduced|improved|increased|cut|saved|won|grew|met|learned|so we|in the end|eventually|as a result)\b/i;

/**
 * The offline reading: what the words themselves say. It is deliberately
 * narrow — it never claims to know whether the question was really answered —
 * so the app behaves the same with no key at all, and the tests stay fixed.
 */
export function rulesDecide(turn: Turn, transcript: string): DecideResult[] {
  const words = transcript.trim().split(/\s+/).filter(Boolean);
  const sentences = transcript.split(/(?<=[.!?])\s+/).filter(Boolean);
  const we = (transcript.match(/\bwe\b/gi) ?? []).length;
  const i = (transcript.match(/\bI\b/g) ?? []).length;
  const length: 'short' | 'right' | 'long' = words.length < 40 ? 'short' : words.length > 420 ? 'long' : 'right';
  // A repeated opening phrase is the cheapest sign of a point being restated.
  const openers = new Set(sentences.map((s) => s.toLowerCase().split(/\s+/).slice(0, 3).join(' ')));
  const repeated = sentences.length >= 4 && openers.size < sentences.length - 1;
  const yesNo = (on: boolean): DecideResult => ({ id: '', kind: 'yes_no', probability: on ? 0.9 : 0.1 });
  return [
    { ...yesNo(true), id: 'answered' }, // a rule cannot tell: it stays out of the way
    { ...yesNo(NUMBER_WORDS.test(transcript) || OUTCOME.test(transcript)), id: 'outcome' },
    { ...yesNo(NUMBER_WORDS.test(transcript)), id: 'specific' },
    { id: 'own_part', kind: 'choice', choice: i === 0 ? 'team' : we === 0 ? 'own' : we > i * 2 ? 'team' : 'mixed' },
    { ...yesNo(repeated), id: 'ramble' },
    { id: 'length', kind: 'choice', choice: length },
  ];
}
