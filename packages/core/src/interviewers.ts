import { normalizeTheme, planInterview, type QuestionPlan, nextTurnPlan } from './question-plan.ts';
import type { InterviewContext, InterviewerStrategy, LlmStrategy, NextTurn } from './ports.ts';
import {
  INTERVIEWER_PROMPT_VERSION, closingReplyUser, interviewerSystem, interviewerUser, parseJsonObject, type InterviewerAsk,
} from './prompts.ts';
import type { QuestionType, Turn } from './types.ts';

/**
 * Most follow-ups one main question may get. The first is always asked; after
 * it the interviewer decides whether there is still something worth clearing
 * up, and this is where that stops.
 */
export const MAX_FOLLOW_UPS = 3;

/**
 * The flow rules, kept out of any model: every main question gets one follow-up,
 * then the interviewer is asked whether it has another, up to
 * MAX_FOLLOW_UPS for that main question, then the next main question, until the
 * length runs out. When the plan has a closing turn it follows the last one:
 * the candidate asks the questions, and the interviewer answers.
 */
export function planNext(ctx: InterviewContext): { ask: InterviewerAsk | 'end'; nextMain: number; plan: QuestionPlan } {
  const { turns, mainQuestions, interview } = ctx;
  const plan = planInterview(interview, mainQuestions);
  // A drill is one question asked again: its flow ends after that one answer,
  // whatever the interviewer would otherwise do with a follow-up (brief 3).
  if (interview.drillTurnId) return { ask: 'end', nextMain: 0, plan };
  const last = turns[turns.length - 1];
  if (!last) return { ask: 'first_question', nextMain: 0, plan };
  if (last.kind === 'closing') return { ask: 'end', nextMain: last.mainIndex + 1, plan };
  // One-way format: a recorded answer and straight on to the next question. A
  // recorded-video interview never comes back with a second question, so the
  // follow-up rules below never get to run (formats.ts, §4.9).
  if (interview.format === 'one_way') {
    const nextMain = last.mainIndex + 1;
    return { ask: nextMain >= mainQuestions ? 'end' : 'next_question', nextMain, plan };
  }
  const followUps = turns.filter((t) => t.mainIndex === last.mainIndex && t.kind === 'follow_up').length;
  const nextMain = last.mainIndex + 1;
  const isLastMain = nextMain >= mainQuestions;
  // The first follow-up is owed (spec I3). After it the decision is the model's,
  // the limit is ours.
  if (followUps === 0 && last.kind === 'question') return { ask: 'follow_up', nextMain, plan };
  if (followUps < MAX_FOLLOW_UPS) return { ask: isLastMain ? (plan.closing ? 'follow_up_or_closing' : 'follow_up_or_end') : 'follow_up_or_next', nextMain, plan };
  if (!isLastMain) return { ask: 'next_question', nextMain, plan };
  return plan.closing ? { ask: 'closing', nextMain, plan } : { ask: 'end', nextMain, plan };
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** Said when the AI could not answer the candidate's questions; it also fits when they asked nothing. */
export const STOCK_REPLY = "Thanks for that. What I could tell you would depend on the company, so keep your questions for the real interview too. That brings us to the end. Thank you for your time today.";

/** The speech route reads at most 1,000 characters, so a long reply stops at the last whole sentence before this. */
const REPLY_CHARS = 900;

function capReply(text: string): string {
  if (text.length <= REPLY_CHARS) return text;
  const cut = text.slice(0, REPLY_CHARS);
  const end = Math.max(...['. ', '! ', '? '].map((m) => cut.lastIndexOf(m)));
  return end > 0 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' ')).trimEnd()}.`;
}

/** Interviewer whose wording comes from any LLM strategy. */
const SCENARIO = /\b(imagine|suppose|hypothetically|picture this|let'?s say)\b/i;
const WOULD = /\b(what would you do|how would you (handle|approach|respond|deal|react|tackle|go about)|if you (were|had to))\b/i;
/** "What would you do differently?" looks back at a real story, so it is not a hypothetical. */
const LOOKING_BACK = /\b(differently|next time|again|looking back|in hindsight)\b/i;

export const isHypothetical = (text: string): boolean => SCENARIO.test(text) || (WOULD.test(text) && !LOOKING_BACK.test(text));

const STOCK_FOLLOW_UP = 'What did you personally do there, and how did it turn out?';

/** Whether the drafted turn is a made-up scenario where the plan did not ask for one. */
function offType(ctx: InterviewContext, turn: NextTurn): boolean {
  if (turn.kind !== 'question' && turn.kind !== 'follow_up') return false;
  return nextTurnPlan(ctx.interview, ctx.turns, turn.kind).type !== 'situational' && isHypothetical(turn.text);
}

export class LlmInterviewer implements InterviewerStrategy {
  readonly id: string;
  readonly promptVersion = INTERVIEWER_PROMPT_VERSION;
  constructor(private readonly llm: LlmStrategy) {
    this.id = `llm:${llm.provider}/${llm.model}`;
  }

  /**
   * "No hypotheticals" in the prompt is only a request, so the wording is
   * checked: a made-up scenario outside a situational question is asked for
   * once more, then replaced by a stock line.
   */
  async next(ctx: InterviewContext): Promise<NextTurn> {
    const first = await this.write(ctx, '');
    if (!offType(ctx, first)) return first;
    const second = await this.write(ctx, '\nYour last draft asked about a made-up situation. Ask only about something that really happened to them: no "imagine", no "suppose", no "what would you do".');
    if (!offType(ctx, second) || second.kind === 'end') return second;
    if (second.kind === 'follow_up') return { kind: 'follow_up', text: STOCK_FOLLOW_UP };
    const asked = ctx.turns.map((t) => t.prompt);
    return { ...second, text: QUESTION_BANK.find((q) => !asked.includes(q)) ?? QUESTION_BANK[0]! };
  }

  private async write(ctx: InterviewContext, correction: string): Promise<NextTurn> {
    const { ask, nextMain, plan } = planNext(ctx);
    if (ask === 'end') return { kind: 'end' };
    const res = await this.llm.complete({
      system: interviewerSystem(ctx.interview, ctx.mainQuestions),
      messages: [{ role: 'user', content: interviewerUser(ask, ctx.turns, nextMain + 1, ctx.mainQuestions, plan) + correction }],
      json: true,
      maxTokens: 300,
      temperature: 0.7,
      signal: ctx.signal,
      meta: {
        step: ask === 'follow_up' || ask === 'follow_up_or_next' || ask === 'follow_up_or_end' || ask === 'follow_up_or_closing' ? 'follow_up' : 'question',
        interviewId: ctx.interview.id,
        promptVersion: this.promptVersion,
      },
    });
    const obj = parseJsonObject(res.text);
    const question = str(obj.question);
    const followUp = str(obj.follow_up);
    const theme = normalizeTheme(obj.theme);
    switch (ask) {
      case 'first_question':
      case 'next_question':
        if (!question) throw new Error('interviewer reply had no "question"');
        return { kind: 'question', text: question, theme };
      case 'closing':
        if (!question) throw new Error('interviewer reply had no "question"');
        return { kind: 'closing', text: question };
      case 'follow_up':
        if (!followUp) throw new Error('interviewer reply had no "follow_up"');
        return { kind: 'follow_up', text: followUp };
      case 'follow_up_or_next':
        if (obj.decision === 'follow_up' && followUp) return { kind: 'follow_up', text: followUp };
        if (question) return { kind: 'question', text: question, theme };
        if (followUp) return { kind: 'follow_up', text: followUp };
        throw new Error('interviewer reply had neither "question" nor "follow_up"');
      case 'follow_up_or_end':
        if (obj.decision === 'follow_up' && followUp) return { kind: 'follow_up', text: followUp };
        return { kind: 'end' };
      case 'follow_up_or_closing':
        if (obj.decision === 'follow_up' && followUp) return { kind: 'follow_up', text: followUp };
        if (question) return { kind: 'closing', text: question };
        if (followUp) return { kind: 'follow_up', text: followUp };
        return { kind: 'end' };
    }
  }

  async reply(ctx: InterviewContext): Promise<string> {
    const res = await this.llm.complete({
      system: interviewerSystem(ctx.interview, ctx.mainQuestions),
      messages: [{ role: 'user', content: closingReplyUser(ctx.turns) }],
      json: true,
      maxTokens: 300,
      temperature: 0.7,
      signal: ctx.signal,
      meta: { step: 'question', interviewId: ctx.interview.id, promptVersion: this.promptVersion },
    });
    const reply = str(parseJsonObject(res.text).reply);
    if (!reply) throw new Error('interviewer reply had no "reply"');
    return capReply(reply);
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

export const OPENER_BANK = [
  'To start: tell me a little about yourself, and what brought you here.',
  'Let\'s begin easy: walk me through your background in a minute or so.',
  'Tell me who you are, and what you have been doing lately.',
];

export const MOTIVATION_BANK = [
  'What draws you to this role, and where do you hope it takes you?',
  'Why this field, rather than something else you could have picked?',
  'What made you want to work in this area?',
];

export const SITUATIONAL_BANK = [
  'Imagine you are two weeks from a deadline and a teammate leaves the project. What would you do?',
  'Suppose your manager asks you to do something you think is wrong. How would you handle it?',
  'Imagine you join a team and the documentation is out of date. What would you do first?',
  'Suppose a client is upset about something your team shipped. How would you respond?',
];

export const CLOSING_BANK = [
  'Before we finish: what would you like to ask me about the role, the team or the interview?',
];

const BANKS: Record<QuestionType, string[]> = {
  opener: OPENER_BANK, motivation: MOTIVATION_BANK, behavioral: QUESTION_BANK, situational: SITUATIONAL_BANK, closing: CLOSING_BANK,
};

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
    const { ask, nextMain, plan } = planNext(ctx);
    const last: Turn | undefined = ctx.turns[ctx.turns.length - 1];
    const q = (type: QuestionType, n: number) => {
      const bank = type === 'behavioral' ? this.bank : BANKS[type];
      return bank[n % bank.length]!;
    };
    const planned = plan.mains[nextMain];
    switch (ask) {
      case 'first_question':
        return { kind: 'question', text: `Thanks for joining me today. Let's begin. ${q(plan.mains[0]?.type ?? 'behavioral', 0)}` };
      // No model to judge the answer, so the rule is the detail it named: one
      // follow-up per main question, then on.
      case 'follow_up':
      case 'follow_up_or_next':
      case 'follow_up_or_end':
      case 'follow_up_or_closing': {
        const asked = ctx.turns.filter((t) => t.mainIndex === last?.mainIndex && t.kind === 'follow_up').length;
        if (asked > 0) {
          if (ask === 'follow_up_or_closing') return { kind: 'closing', text: CLOSING_BANK[0]! };
          if (ask === 'follow_up_or_end') return { kind: 'end' };
          return { kind: 'question', text: `Thanks. Next question. ${q(planned?.type ?? 'behavioral', nextMain)}` };
        }
        const detail = salientDetail(last?.answer?.transcript ?? '');
        return {
          kind: 'follow_up',
          text: detail
            ? `You mentioned ${detail}. Can you tell me more about that, and what you personally did?`
            : 'What was the result, and what did you personally do to get there?',
        };
      }
      case 'next_question':
        return { kind: 'question', text: `Thanks. Next question. ${q(planned?.type ?? 'behavioral', nextMain)}` };
      case 'closing':
        return { kind: 'closing', text: CLOSING_BANK[0]! };
      default:
        return { kind: 'end' };
    }
  }

  async reply(): Promise<string> {
    return STOCK_REPLY;
  }
}
