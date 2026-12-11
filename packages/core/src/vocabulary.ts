// Speech-to-text mishears the words of a field it was not told about
// ("rebbetzin" came out as "Robinson"). An LLM guesses those words from the
// target role, and the transcriber is told to expect them.
import type { CallMeta, LlmStrategy, VocabularyStrategy } from './ports.ts';
import { parseJsonObject, VOCABULARY_PROMPT_VERSION, vocabularySystem, vocabularyUser } from './prompts.ts';

// Deepgram accepts about 500 tokens of key terms per request; stay well under.
const MAX_TERMS = 50;
const MAX_TERM_CHARS = 40;
const MAX_TOTAL_CHARS = 800;

/** Keeps what a transcriber can use: short, plain, distinct terms. */
export function cleanTerms(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  let total = 0;
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const term = item.replace(/[,;:\s]+/g, ' ').trim();
    const key = term.toLowerCase();
    if (!term || term.length > MAX_TERM_CHARS || seen.has(key)) continue;
    if (total + term.length > MAX_TOTAL_CHARS || out.length >= MAX_TERMS) break;
    seen.add(key);
    total += term.length;
    out.push(term);
  }
  return out;
}

export class LlmVocabulary implements VocabularyStrategy {
  readonly id: string;
  constructor(private readonly llm: LlmStrategy) {
    this.id = `llm:${llm.provider}/${llm.model}`;
  }

  async terms(role: string, meta: Pick<CallMeta, 'interviewId'>, signal?: AbortSignal): Promise<string[]> {
    const res = await this.llm.complete({
      system: vocabularySystem(), messages: [{ role: 'user', content: vocabularyUser(role) }], json: true, maxTokens: 600, temperature: 0.3, signal,
      meta: { step: 'vocabulary', interviewId: meta.interviewId, promptVersion: VOCABULARY_PROMPT_VERSION },
    });
    return cleanTerms(parseJsonObject(res.text).terms);
  }
}
