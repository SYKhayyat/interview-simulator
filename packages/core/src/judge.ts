// An LLM that grades a report against the interview it was written about.
// It reads the same packet the analyzer read, so a judge score always refers
// to what the analyzer was actually given.
import type { JudgeInput, JudgeStrategy, LlmStrategy } from './ports.ts';
import { JUDGE_PROMPT_VERSION, judgeSystem, judgeUser, parseJsonObject } from './prompts.ts';
import type { EvalJudgement } from './types.ts';

const score = (v: unknown) => (typeof v === 'number' && v >= 1 && v <= 5 ? Math.round(v) : null);
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export class LlmJudge implements JudgeStrategy {
  readonly id: string;
  readonly promptVersion = JUDGE_PROMPT_VERSION;
  constructor(private readonly llm: LlmStrategy) {
    this.id = `judge:${llm.provider}/${llm.model}`;
  }

  async judge({ interviewId, packet, report, signal }: JudgeInput): Promise<EvalJudgement & { costUsd: number | null }> {
    const byTurn = new Map(packet.answers.map((a) => [a.turnId, a.id]));
    const shown = {
      verdict: report.verdict ?? null,
      answers: report.answers.map((a) => ({
        id: byTurn.get(a.turnId) ?? a.turnId, note: a.note, good: a.good ?? null, improve: a.improve ?? null, say: a.say ?? null, quote: a.quotes[0] ?? '',
        quality: report.quality?.[a.turnId] ?? null, delivery: a.delivery ?? null,
      })),
      fixes: report.fixes.map((f) => ({ id: byTurn.get(f.turnId) ?? f.turnId, fix: f.text })),
      sample: report.sample ? { id: byTurn.get(report.sample.turnId) ?? report.sample.turnId, answer: report.sample.text } : null,
    };
    const res = await this.llm.complete({
      system: judgeSystem(), messages: [{ role: 'user', content: judgeUser(packet, shown) }],
      json: true, maxTokens: Math.max(2000, 800 + 130 * packet.answers.length), temperature: 0, signal,
      meta: { step: 'eval', interviewId, promptVersion: this.promptVersion },
    });
    let raw: Record<string, unknown>;
    try { raw = parseJsonObject(res.text); } catch { throw new Error('The judge did not reply with JSON.'); }
    const got = new Map((Array.isArray(raw.answers) ? raw.answers : []).map((a: Record<string, unknown>) => [String(a.id ?? ''), a]));
    const iv = (raw.interviewer ?? {}) as Record<string, unknown>;
    return {
      judge: this.id, promptVersion: this.promptVersion,
      score: score(raw.score), comment: text(raw.comment),
      answers: packet.answers.map((a) => {
        const j = got.get(a.id) ?? {};
        return { turnId: a.turnId, score: score(j.score), comment: text(j.comment) };
      }),
      interviewer: { score: score(iv.score), comment: text(iv.comment) },
      costUsd: res.costUsd ?? null,
    };
  }
}
