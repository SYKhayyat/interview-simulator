// Deterministic offline LLM. Understands the interviewer and analyzer prompts
// well enough to drive a full interview and a valid report with no network.
import { type LlmRequest, type LlmResponse, type LlmStrategy, QUESTION_BANK, representativeQuote } from '@isim/core';

/** Waits like a slow provider, and stops waiting when the caller aborts, as fetch does. */
function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true });
  });
}

export class MockLlm implements LlmStrategy {
  readonly provider = 'mock';
  readonly model = 'mock-1';
  readonly calls: LlmRequest[] = [];
  constructor(private readonly opts: { failTimes?: number; delayMs?: number } = {}) {}

  async complete(req: LlmRequest): Promise<LlmResponse> {
    this.calls.push(req);
    if (this.opts.delayMs) await abortableDelay(this.opts.delayMs, req.signal);
    if (this.opts.failTimes && this.opts.failTimes > 0) { this.opts.failTimes--; throw new Error('mock failure'); }
    const last = req.messages[req.messages.length - 1]?.content ?? '';
    return { text: JSON.stringify(this.reply(last, req)), inputTokens: last.length / 4, outputTokens: 50, costUsd: 0 };
  }

  private reply(prompt: string, req: LlmRequest): unknown {
    const n = Number(prompt.match(/main question (\d+) of/)?.[1] ?? 1);
    const q = QUESTION_BANK[(n - 1) % QUESTION_BANK.length]!;
    if (prompt.startsWith('List likely vocabulary')) return { terms: ['backlog', 'standup', 'Kubernetes'] };
    if (prompt.startsWith('The job posting follows')) {
      return { role_title: 'Software Engineering Intern', competencies: ['debugging under a deadline', 'explaining a tradeoff to a teammate', 'working in a small team', 'asking for help early'] };
    }
    if (prompt.startsWith('Open the interview')) return { question: `Thanks for joining. ${QUESTION_BANK[0]}` };
    if (prompt.includes('Reply as {"reply"')) return { reply: 'Good question. It depends on the company, but for a role like this you would usually join a small team and have someone to guide you. Thank you for your time today, and goodbye.' };
    if (prompt.includes('Close the interview')) return { question: 'Before we finish, what would you like to ask me about the role or the team?' };
    // Every answer is followed by a decision, not by a fixed follow-up. This mock
    // asks one per main question, so both branches run with no model at all.
    if (prompt.includes('Reply as {"follow_up"')) return { follow_up: 'What was your own part in that, specifically, and how did it turn out?' };
    if (prompt.includes('"decision": "follow_up"')) {
      const mains = (prompt.match(/Interviewer \(main question /g) ?? []).length;
      const followUps = (prompt.match(/Interviewer \(follow-up\)/g) ?? []).length;
      if (followUps < mains) return { decision: 'follow_up', follow_up: 'What was your own part in that, specifically, and how did it turn out?' };
      if (prompt.includes('"decision": "closing"')) return { decision: 'closing', question: 'Before we finish, what would you like to ask me about the role or the team?' };
      if (prompt.includes('{"decision": "end"}')) return { decision: 'end' };
      return { decision: 'next', question: `Thanks. Next: ${q}` };
    }
    if (prompt.includes('Reply as {"question"')) return { question: `Thanks. Next: ${q}` };
    const first = req.messages[0];
    if (prompt.startsWith('The question they were asked:')) return this.talkBack(prompt);
    if (prompt.includes("The coach's report:")) return this.judge(prompt);
    if (prompt.includes('Fix these problems')) return this.report(String(first?.content ?? ''), !!first?.attachments?.length);
    return this.report(prompt, !!req.messages[req.messages.length - 1]?.attachments?.length);
  }

  /** The answers of the first ```json block of a prompt (the interview packet). */
  private packet(prompt: string): { id: string; transcript: string }[] {
    const m = prompt.match(/```json\n([\s\S]*?)\n```/);
    if (!m) return [];
    try {
      const p = JSON.parse(m[1]!) as { answers?: { id: string; transcript: string }[] };
      return p.answers ?? [];
    } catch { return []; }
  }

  /** The talk-back reply: short, and quoting the candidate's own words, as the real prompt asks. */
  private talkBack(prompt: string) {
    const answer = prompt.match(/<answer>\n([\s\S]*?)\n<\/answer>/)?.[1] ?? '';
    const quote = representativeQuote(answer);
    return {
      quote: quote || null,
      reply: `Fair question. The point was about "${quote}" — saying it that plainly, and then one line on what changed, is what makes the answer land.`,
    };
  }

  private judge(prompt: string) {
    return {
      score: 3, comment: 'Accurate but generic in places.',
      answers: this.packet(prompt).map((a) => ({ id: a.id, score: 3, comment: 'Right about the result, vague about the action.' })),
      interviewer: { score: 4, comment: 'Clear questions; follow-ups referred to the answers.' },
    };
  }

  private report(prompt: string, listened: boolean) {
    const answers = this.packet(prompt).map(({ id, transcript }) => ({
      id, note: 'The answer addresses the question but the result could be more concrete.',
      good: 'You picked a real situation and said what happened.', improve: 'Finish with how it turned out, with a number if you have one.',
      say: 'In the end we finished [how early or late], and [what changed because of me].',
      quote: representativeQuote(transcript ?? ''), quality: 3, rambling: false, rambling_quote: null, rambling_reason: null,
      ...(listened ? { delivery: 'Steady pace and clear voice; the ending trails off.' } : {}),
    }));
    const ids = answers.map((a) => a.id);
    const pick = (i: number) => ids[i % Math.max(ids.length, 1)] ?? 'A1';
    const packet = JSON.parse(prompt.match(/```json\n([\s\S]*?)\n```/)?.[1] ?? '{}') as { skills?: { id: string; askedIn: string[] }[]; lastTime?: { fix: string } | null };
    const { skills = [] } = packet;
    return {
      // Asked about the previous report's top fix (idea 1): the mock answers it
      // from the first answer, the way the prompt tells the real model to.
      ...(packet.lastTime ? {
        last_time: { result: 'partly', note: 'The result is clearer than last time, but it still ends without a number.', quote: answers[0]?.quote ?? null },
      } : {}),
      ...(skills.length ? {
        // The first skill that was asked about came through; the others did not.
        skills: skills.map((s) => {
          const on = answers.find((a) => a.id === s.askedIn[0]);
          const shown = on && s === skills.find((x) => x.askedIn.length);
          return { id: s.id, status: shown ? 'shown' : on ? 'asked' : 'not_asked', answer: shown ? on.id : null, quote: shown ? on.quote : null };
        }),
      } : {}),
      verdict: 'A reasonable first attempt, but the results are too vague to stand out.',
      sample: { id: pick(0), answer: 'When [the situation], I [what you did], and as a result [what changed, with a number].' },
      answers,
      fixes: [
        { id: pick(0), fix: 'End with a measurable result: say what changed and by how much.' },
        { id: pick(1), fix: 'Say "I" for your own actions so the interviewer knows what you did.' },
        { id: pick(2), fix: 'Open with one sentence of context, then go straight to what you did.' },
      ],
    };
  }
}
