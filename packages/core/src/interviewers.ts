import type { InterviewContext, InterviewerStrategy, LlmStrategy, NextTurn } from './ports.ts';
import {
  INTERVIEWER_PROMPT_VERSION, interviewerSystem, interviewerUser, parseJsonObject, type InterviewerAsk,
} from './prompts.ts';
import type { Turn } from './types.ts';

/**
 * The flow rules, kept out of any model: each main question gets one
 * required follow-up and one optional one, then the next main question,
 * until the length runs out.
 */
export function planNext(ctx: InterviewContext): { ask: InterviewerAsk | 'end'; nextMain: number } {
  const { turns, mainQuestions } = ctx;
  // A drill is one question asked again: its flow ends after that one answer,
  // whatever the interviewer would otherwise do with a follow-up (brief 3).
  if (ctx.interview.drillTurnId) return { ask: 'end', nextMain: 0 };
  const last = turns[turns.length - 1];
  if (!last) return { ask: 'first_question', nextMain: 0 };
  // One-way format: a recorded answer and straight on to the next question. A
  // recorded-video interview never comes back with a second question, so the
  // follow-up rules below never get to run (formats.ts, §4.9).
  if (ctx.interview.format === 'one_way') {
    const nextMain = last.mainIndex + 1;
    return { ask: nextMain >= mainQuestions ? 'end' : 'next_question', nextMain };
  }
  const followUps = turns.filter((t) => t.mainIndex === last.mainIndex && t.kind === 'follow_up').length;
  const nextMain = last.mainIndex + 1;
  const isLastMain = nextMain >= mainQuestions;
  if (followUps === 0) return { ask: 'follow_up', nextMain };
  if (followUps === 1) return { ask: isLastMain ? 'follow_up_or_end' : 'follow_up_or_next', nextMain };
  return { ask: isLastMain ? 'end' : 'next_question', nextMain };
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** Interviewer whose wording comes from any LLM strategy. */
export class LlmInterviewer implements InterviewerStrategy {
  readonly id: string;
  readonly promptVersion = INTERVIEWER_PROMPT_VERSION;
  constructor(private readonly llm: LlmStrategy) {
    this.id = `llm:${llm.provider}/${llm.model}`;
  }

  async next(ctx: InterviewContext): Promise<NextTurn> {
    const { ask, nextMain } = planNext(ctx);
    if (ask === 'end') return { kind: 'end' };
    const res = await this.llm.complete({
      system: interviewerSystem(ctx.interview, ctx.mainQuestions),
      messages: [{ role: 'user', content: interviewerUser(ask, ctx.turns, nextMain + 1, ctx.mainQuestions) }],
      json: true,
      maxTokens: 300,
      temperature: 0.7,
      signal: ctx.signal,
      meta: {
        step: ask === 'first_question' || ask === 'next_question' ? 'question' : 'follow_up',
        interviewId: ctx.interview.id,
        promptVersion: this.promptVersion,
      },
    });
    const obj = parseJsonObject(res.text);
    const question = str(obj.question);
    const followUp = str(obj.follow_up);
    switch (ask) {
      case 'first_question':
      case 'next_question':
        if (!question) throw new Error('interviewer reply had no "question"');
        return { kind: 'question', text: question };
      case 'follow_up':
        if (!followUp) throw new Error('interviewer reply had no "follow_up"');
        return { kind: 'follow_up', text: followUp };
      case 'follow_up_or_next':
        if (obj.decision === 'follow_up' && followUp) return { kind: 'follow_up', text: followUp };
        if (question) return { kind: 'question', text: question };
        if (followUp) return { kind: 'follow_up', text: followUp };
        throw new Error('interviewer reply had neither "question" nor "follow_up"');
      case 'follow_up_or_end':
        if (obj.decision === 'follow_up' && followUp) return { kind: 'follow_up', text: followUp };
        return { kind: 'end' };
    }
  }
}

export const QUESTION_BANK = [
  'Tell me about a time you worked on a team project that ran into trouble. What happened, and what did you do?',
  'Describe a time you had to meet a tight deadline. How did you handle it?',
  'Tell me about a mistake you made and how you dealt with it.',
  'Give me an example of a time you disagreed with someone you worked with. How did you resolve it?',
  'Tell me about a time you took the initiative on something nobody asked you to do.',
  'Describe a situation where you had to learn something new quickly.',
  'Tell me about a time you had to explain something complicated to someone without your background.',
  'Describe a time you had several things to do at once. How did you decide what came first?',
  'Tell me about a time you received criticism. What did you do with it?',
  'Give me an example of a decision you had to make without all the information you wanted.',
];

/** Picks the most specific detail of an answer: a number, a name, or a phrase. */
export function salientDetail(answer: string): string | null {
  const num = answer.match(/\b\d[\d,.%]*\s*(?:percent|people|users|days|weeks|hours|months|students|members)?/i);
  if (num) return num[0].trim();
  const names = [...answer.matchAll(/(?<![.!?]\s|^)\b([A-Z][a-z]+(?:\s[A-Z][a-z]+)*)/g)]
    .map((m) => m[1]!)
    .filter((n) => !['I', 'The', 'So', 'And', 'But', 'We', 'Then', 'It', 'My', 'Our'].includes(n));
  if (names[0]) return names[0];
  return null;
}

/**
 * No-AI interviewer: a fixed question bank and follow-ups built from a
 * detail of the answer. Free, instant, deterministic: for tests, demos
 * without keys, and agents that want a quick drill.
 */
export class ScriptedInterviewer implements InterviewerStrategy {
  readonly id = 'scripted';
  readonly promptVersion = 'scripted-v1';
  constructor(private readonly bank: string[] = QUESTION_BANK) {}

  async next(ctx: InterviewContext): Promise<NextTurn> {
    const { ask, nextMain } = planNext(ctx);
    const last: Turn | undefined = ctx.turns[ctx.turns.length - 1];
    const q = (n: number) => this.bank[n % this.bank.length]!;
    switch (ask) {
      case 'first_question':
        return { kind: 'question', text: `Thanks for joining me today. Let's begin. ${q(0)}` };
      case 'follow_up': {
        const detail = salientDetail(last?.answer?.transcript ?? '');
        return {
          kind: 'follow_up',
          text: detail
            ? `You mentioned ${detail}. Can you tell me more about that, and what you personally did?`
            : 'What was the result, and what did you personally do to get there?',
        };
      }
      case 'follow_up_or_next':
      case 'next_question':
        return { kind: 'question', text: `Thanks. Next question. ${q(nextMain)}` };
      default:
        return { kind: 'end' };
    }
  }
}
