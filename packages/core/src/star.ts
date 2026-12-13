// STAR structure scoring (idea 3): 0–3 per element. The LLM scores it when it can; these
// rules are the deterministic fallback and the rules-analyzer path. Anchors live in
// docs/PLAN-REPORT-INTELLIGENCE.md §1.4.
import type { Star, StarElement } from './types.ts';

const ELEMENTS: StarElement[] = ['situation', 'task', 'action', 'result'];

const withMissing = (s: Omit<Star, 'missing'>): Star => ({
  ...s,
  // 0–1 means the element is effectively absent: that is the part to coach.
  missing: ELEMENTS.filter((k) => s[k] <= 1),
});

/** Clamps a model's star object to 0–3 integers; null when it is not a full, valid object. */
export function normalizeStar(raw: unknown): Star | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const el = (k: StarElement): number | null => {
    const v = o[k];
    return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(3, Math.round(v))) : null;
  };
  const situation = el('situation'), task = el('task'), action = el('action'), result = el('result');
  if (situation === null || task === null || action === null || result === null) return null;
  return withMissing({ situation, task, action, result });
}

/** A coarse STAR read from the transcript alone: no AI, deterministic, testable. */
export function starFromRules(transcript: string): Star {
  const low = ` ${transcript.toLowerCase()} `;
  const iCount = (transcript.match(/\bI\b/g) ?? []).length;
  const weCount = (low.match(/\b(?:we|our|us|we're|we've)\b/g) ?? []).length;
  const hasNumber = /\b\d|percent|dollars|hours|days|weeks|months|people|users/.test(low);
  const situation = /\b(when|last (?:week|year|month|summer|spring|semester)|at my|during|one time|back in|in my)\b/.test(low)
    ? (transcript.length > 160 ? 3 : 2) : 1;
  const task = /\b(i had to|my job|my role|responsible|needed to|the task|my goal)\b/.test(low) ? 3
    : iCount >= 1 ? 2 : weCount > iCount ? 0 : 1;
  const verbs = ['set up', 'built', 'led', 'wrote', 'organi', 'fixed', 'created', 'design', 'ran ', 'managed', 'decided', 'taught', 'review', 'coordinated', 'implement', 'plan']
    .filter((v) => low.includes(v)).length;
  const action = verbs >= 3 && iCount >= 2 ? 3 : verbs >= 1 || iCount >= 1 ? 2 : 1;
  const resultMarker = /\b(so|which meant|as a result|in the end|finally|ended up|shipped|reduced|increased|saved)\b/.test(low);
  const result = hasNumber && resultMarker ? 3 : resultMarker || hasNumber ? 2 : 0;
  return withMissing({ situation, task, action, result });
}

/** The interview's mean STAR, element by element, rounded. */
export function meanStar(stars: (Star | null | undefined)[]): Star | null {
  const ok = stars.filter((s): s is Star => !!s);
  if (!ok.length) return null;
  const avg = (k: StarElement) => Math.round(ok.reduce((n, s) => n + s[k], 0) / ok.length);
  return withMissing({ situation: avg('situation'), task: avg('task'), action: avg('action'), result: avg('result') });
}
