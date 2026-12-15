// A pasted job posting becomes 4–6 competencies and a role title, before the
// interview starts (docs/plan/7-tailoring.md). Only those words are kept: the
// posting itself is data from a stranger and is never stored.
import type { CallMeta, CompetencyExtractor, LlmStrategy } from './ports.ts';
import { EXTRACTION_PROMPT_VERSION, extractionSystem, extractionUser, parseJsonObject } from './prompts.ts';

/** The paste box on setup; the brief says about 8,000 characters. */
export const MAX_POSTING_CHARS = 8000;
/** Shorter than this is a line of a CV, not a posting: there is nothing to read. */
export const MIN_POSTING_CHARS = 40;
/** The brief asks for 4–6; more than six cannot be aimed at in one interview. */
export const MAX_COMPETENCIES = 6;
/** Long enough for a phrase, short enough to read aloud in a question plan. */
export const MAX_COMPETENCY_CHARS = 60;
export const MAX_ROLE_TITLE_CHARS = 80;

/** One competency as we will store it: a clean, distinct, short phrase. */
function cleanOne(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const phrase = raw.replace(/\s+/g, ' ').trim().replace(/^[-–•*\d.)\s]+/, '').replace(/[.;,]+$/, '').trim();
  if (!phrase || /^(null|none|n\/a|unknown)$/i.test(phrase)) return null;
  return phrase.length > MAX_COMPETENCY_CHARS ? `${phrase.slice(0, MAX_COMPETENCY_CHARS).trimEnd()}` : phrase;
}

/**
 * The competencies a model returned, made safe to store. Anything that is not a
 * short distinct phrase is dropped; the first six are kept. Empty means the
 * extraction gave nothing usable, which the caller treats as "no posting".
 */
export function cleanCompetencies(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const phrase = cleanOne(item);
    if (!phrase) continue;
    const key = phrase.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(phrase);
    if (out.length >= MAX_COMPETENCIES) break;
  }
  return out;
}

/** The role title the posting gives, as a target role. Null when it gave none. */
export function cleanRoleTitle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const title = raw.replace(/\s+/g, ' ').trim();
  if (!title || /^(null|none|n\/a|unknown)$/i.test(title)) return null;
  return title.length > MAX_ROLE_TITLE_CHARS ? title.slice(0, MAX_ROLE_TITLE_CHARS).trimEnd() : title;
}

/** Reads the posting with an LLM. The version it used is saved with every call. */
export class LlmCompetencyExtractor implements CompetencyExtractor {
  readonly id: string;
  readonly promptVersion = EXTRACTION_PROMPT_VERSION;
  constructor(private readonly llm: LlmStrategy) {
    this.id = `llm:${llm.provider}/${llm.model}`;
  }

  async extract(posting: string, meta: Pick<CallMeta, 'interviewId'>, signal?: AbortSignal) {
    const res = await this.llm.complete({
      system: extractionSystem(), messages: [{ role: 'user', content: extractionUser(posting) }], json: true, maxTokens: 400, temperature: 0.2, signal,
      meta: { step: 'extraction', interviewId: meta.interviewId, promptVersion: this.promptVersion },
    });
    const obj = parseJsonObject(res.text);
    return { roleTitle: cleanRoleTitle(obj.role_title), competencies: cleanCompetencies(obj.competencies) };
  }
}
