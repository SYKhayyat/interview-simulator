import { describe, expect, it } from 'vitest';
import { RuleAnalyzer, HybridAnalyzer } from '../src/analyzers.ts';
import { LlmInterviewer, planNext } from '../src/interviewers.ts';
import { defaultKinds, fitKinds, isStarType, nextTurnPlan, normalizeTheme, planInterview, planQuestionTypes, themeStart, turnType } from '../src/question-plan.ts';
import { buildPacket } from '../src/packet.ts';
import { interviewerUser } from '../src/prompts.ts';
import type { LlmRequest, LlmResponse, LlmStrategy } from '../src/ports.ts';
import type { Answer, Interview, QuestionType, Turn } from '../src/types.ts';

const interview = (o: Partial<Interview> = {}): Interview => ({
  id: 'i1', ownerId: 'o1', targetRole: null, mode: 'practice', format: 'standard', questions: 3, mix: null, status: 'in_progress',
  startedAt: '2026-01-01T00:00:00Z', endedAt: null, lastActivityAt: '2026-01-01T00:00:00Z', deletedByUser: false,
  failureReason: null, strategies: { interviewer: 'x', llm: 'x', stt: 'none' }, ...o,
});

const turn = (o: Partial<Turn> = {}): Turn => ({
  id: 't1', interviewId: 'i1', index: 0, kind: 'question', mainIndex: 0, prompt: 'q', askedAt: '2026-01-01T00:00:00Z', answer: null, ...o,
});

const ANSWER: Answer = {
  transcript: 'I study computer science and I like building things.', words: [], audioKey: null, audioMime: null,
  timeToStartMs: 1_000, answerLengthMs: 60_000, durationMs: 60_000, submittedAt: '2026-01-01T00:01:00Z', timedOut: false,
};
const answered = (o: Partial<Turn> = {}): Turn => turn({ answer: ANSWER, ...o });

const fakeLlm = (reply: unknown, calls: LlmRequest[] = []): LlmStrategy => ({
  provider: 'fake', model: 'fake-1',
  async complete(req: LlmRequest): Promise<LlmResponse> {
    calls.push(req);
    return { text: JSON.stringify(reply), inputTokens: null, outputTokens: null, costUsd: null };
  },
});

/** A valid analyzer reply for one answer, as the model would write it. */
const reportJson = (o: { star?: unknown; minWords?: number } = {}) => ({
  verdict: 'A decent start.',
  sample: { id: 'A1', answer: 'A stronger version of the answer.' },
  answers: [{
    id: 'A1', note: 'A clear introduction.', good: 'It was clear.', improve: 'Add one detail.', say: 'I study computer science, and I built [what].',
    quote: 'I study computer science', quality: 3, expected_length: { min_words: o.minWords ?? 20, max_words: 300 },
    star: o.star === undefined ? { situation: 3, task: 3, action: 3, result: 3 } : o.star,
    rambling: false, rambling_quote: null, rambling_reason: null,
  }],
  fixes: [{ id: 'A1', fix: 'One.' }, { id: 'A1', fix: 'Two.' }, { id: 'A1', fix: 'Three.' }],
});

describe('question plan', () => {
  for (const questions of [1, 2, 3, 5, 10]) {
    it(`plans ${questions} mains for ${questions} questions, with a closing turn from 3`, () => {
      const p = planQuestionTypes(questions);
      expect(p.mains).toHaveLength(questions);
      expect(p.closing).toBe(questions >= 3);
    });
  }

  it('a long interview opens with an opener and a motivation question, then mostly behavioral with some situational', () => {
    const p = planQuestionTypes(10);
    expect(p.mains[0]!.type).toBe('opener');
    expect(p.mains[1]!.type).toBe('motivation');
    const rest = p.mains.slice(2).map((m) => m.type);
    const situational = rest.filter((t) => t === 'situational').length;
    expect(situational).toBeGreaterThan(0);
    expect(rest.filter((t) => t === 'behavioral').length).toBeGreaterThan(situational);
  });

  it('an interview of 1 or 2 questions stays behavioral, with no closing turn', () => {
    for (const n of [1, 2]) {
      const p = planQuestionTypes(n);
      expect(p.mains.every((m) => m.type === 'behavioral')).toBe(true);
      expect(p.closing).toBe(false);
    }
  });

  it('asks every kind picked, and only those', () => {
    const extras: QuestionType[] = ['opener', 'motivation', 'situational', 'closing'];
    for (let questions = 3; questions <= 10; questions++) {
      for (let bits = 0; bits < 16; bits++) {
        const kinds = fitKinds(extras.filter((_, i) => bits & (1 << i)), questions);
        const p = planQuestionTypes(questions, kinds);
        expect(p.mains).toHaveLength(questions);
        expect(kinds.length).toBeLessThanOrEqual(questions);
        const asked = new Set([...p.mains.map((m) => m.type), ...(p.closing ? ['closing'] : [])]);
        expect([...asked].sort()).toEqual([...kinds].sort());
      }
    }
  });

  it('keeps stories in, and never has more kinds than questions', () => {
    expect(fitKinds([], 5)).toEqual(['behavioral']);
    expect(fitKinds(['closing', 'situational', 'motivation', 'opener'], 3)).toEqual(['opener', 'behavioral', 'closing']);
    expect(fitKinds(['closing', 'situational', 'motivation', 'opener'], 4)).toEqual(['opener', 'motivation', 'behavioral', 'closing']);
    expect(fitKinds(['opener', 'closing'], 2)).toEqual(['behavioral']);
  });

  it('picks a mix that grows with the number of questions', () => {
    expect(defaultKinds(2)).toEqual(['behavioral']);
    expect(defaultKinds(3)).toEqual(['opener', 'behavioral', 'closing']);
    expect(defaultKinds(5)).toEqual(['opener', 'motivation', 'behavioral', 'situational', 'closing']);
    expect(defaultKinds(4)).toEqual(['opener', 'motivation', 'behavioral', 'closing']);
  });

  it('themes go only on behavioral and situational questions, and rotate so none repeats early', () => {
    const practice = planQuestionTypes(6, ['behavioral']);
    expect(practice.mains.every((m) => m.theme)).toBe(true);
    expect(new Set(practice.mains.map((m) => m.theme)).size).toBe(6);
    const mixed = planQuestionTypes(5);
    expect(mixed.mains.slice(0, 2).map((m) => m.theme)).toEqual([null, null]);
    expect(mixed.mains.slice(2).every((m) => m.theme)).toBe(true);
  });

  it('interviews start at different themes, and one interview keeps its own start', () => {
    const ids = Array.from({ length: 60 }, (_, k) => `interview-${k}`);
    expect(new Set(ids.map((id) => themeStart(id))).size).toBe(6);
    const i = interview({ id: ids.find((id) => themeStart(id) === 4)!, mix: ['behavioral'] });
    const { plan } = planNext({ interview: i, turns: [], mainQuestions: 3 });
    expect(plan.mains.map((m) => m.theme)).toEqual(['pressure', 'achievement', 'conflict']);
    expect(nextTurnPlan(i, [turn({ kind: 'question', mainIndex: 0 })], 'question').theme).toBe('achievement');
  });

  it('keeping a follow-up in its frame does not limit the next main question', () => {
    const text = interviewerUser('follow_up_or_next', [answered({ type: 'motivation' })], 3, 5, planQuestionTypes(5));
    expect(text).toContain('If you ask a follow-up, the question it follows was a motivation question');
    expect(text).toContain('This does not limit a new main question.');
  });

  it('reads an old turn without a type as behavioral, and only behavioral gets STAR', () => {
    expect(turnType(turn())).toBe('behavioral');
    expect(turnType(undefined)).toBe('behavioral');
    expect(isStarType(null)).toBe(true);
    expect(isStarType('behavioral')).toBe(true);
    expect(isStarType('situational')).toBe(false);
    expect(isStarType('opener')).toBe(false);
    expect(isStarType('closing')).toBe(false);
  });

  it('an unknown theme from the model becomes other, never a failure', () => {
    expect(normalizeTheme('conflict')).toBe('conflict');
    expect(normalizeTheme(' Leadership ')).toBe('leadership');
    expect(normalizeTheme('made-up theme')).toBe('other');
    expect(normalizeTheme('')).toBeNull();
    expect(normalizeTheme(42)).toBeNull();
  });

  it('a follow-up keeps its main question type and theme', () => {
    const i = interview({ mode: 'interview' });
    const opener = turn({ kind: 'question', mainIndex: 0, type: 'opener' });
    expect(nextTurnPlan(i, [opener], 'follow_up')).toEqual({ type: 'opener', theme: null });
    const behavioral = turn({ kind: 'question', mainIndex: 2, type: 'behavioral', theme: 'failure' });
    expect(nextTurnPlan(i, [behavioral], 'follow_up')).toEqual({ type: 'behavioral', theme: 'failure' });
  });

  it('a new main question takes the plan entry, and the closing turn is its own', () => {
    const i = interview({ mode: 'interview', questions: 5 });
    const first = turn({ kind: 'question', mainIndex: 0, type: 'opener' });
    expect(nextTurnPlan(i, [first], 'question')).toEqual({ type: 'motivation', theme: null });
    expect(nextTurnPlan(i, [first], 'closing')).toEqual({ type: 'closing', theme: null });
  });
});

describe('planNext with question types', () => {
  const ctx = (mode: Interview['mode'], questions: number, turns: Turn[]) => ({ interview: interview({ mode, questions }), turns, mainQuestions: questions });
  // A last main question with its three follow-ups: the cap.
  const lastMain = [
    turn({ id: 'q3', kind: 'question', mainIndex: 2 }),
    turn({ id: 'f1', kind: 'follow_up', mainIndex: 2 }), turn({ id: 'f2', kind: 'follow_up', mainIndex: 2 }), turn({ id: 'f3', kind: 'follow_up', mainIndex: 2 }),
  ];

  it('offers the closing turn once the last main question has had its three follow-ups', () => {
    expect(planNext(ctx('interview', 3, lastMain)).ask).toBe('closing');
  });

  it('lets the interviewer decide after every answer, from the first one, up to three', () => {
    // No follow-up is owed: after the first answer the decision is already open.
    expect(planNext(ctx('interview', 3, [lastMain[0]!])).ask).toBe('follow_up_or_closing');
    expect(planNext(ctx('interview', 3, lastMain.slice(0, 2))).ask).toBe('follow_up_or_closing');
    expect(planNext(ctx('interview', 3, lastMain.slice(0, 3))).ask).toBe('follow_up_or_closing');
    // The fourth is one too many.
    expect(planNext(ctx('interview', 3, lastMain)).ask).not.toBe('follow_up_or_closing');
  });

  it('stops at three follow-ups and moves on to the next main question', () => {
    const q1 = turn({ id: 'q1', kind: 'question', mainIndex: 0 });
    const f = (id: string) => turn({ id, kind: 'follow_up', mainIndex: 0 });
    expect(planNext(ctx('practice', 3, [q1, f('a'), f('b')])).ask).toBe('follow_up_or_next');
    expect(planNext(ctx('practice', 3, [q1, f('a'), f('b'), f('c')])).ask).toBe('next_question');
  });

  it('ends after the closing turn', () => {
    expect(planNext(ctx('interview', 3, [turn({ kind: 'closing', mainIndex: 2 })])).ask).toBe('end');
  });

  it('adds the closing turn to practice when it was picked', () => {
    const c = ctx('practice', 3, lastMain);
    expect(planNext({ ...c, interview: { ...c.interview, mix: ['behavioral', 'closing'] } }).ask).toBe('closing');
  });

  it('does not add a closing turn when it was not picked, or in an interview of 1 or 2', () => {
    const c = ctx('practice', 3, lastMain);
    expect(planNext({ ...c, interview: { ...c.interview, mix: ['behavioral'] } }).ask).toBe('end');
    // The last of two questions, after its third follow-up.
    const short = [turn({ kind: 'question', mainIndex: 1 }), turn({ kind: 'follow_up', mainIndex: 1 }), turn({ kind: 'follow_up', mainIndex: 1 }), turn({ kind: 'follow_up', mainIndex: 1 })];
    expect(planNext(ctx('interview', 2, short)).ask).toBe('end');
  });

  it('still plans an interview whose old turns have no type', () => {
    const old = [turn({ kind: 'question', mainIndex: 0 }), turn({ kind: 'follow_up', mainIndex: 0 })];
    expect(planNext(ctx('practice', 3, old)).ask).toBe('follow_up_or_next');
  });
});

describe('the reply to the closing questions', () => {
  const turns = [answered({ kind: 'closing', type: 'closing' })];
  const ctx = { interview: interview(), turns, mainQuestions: 3 };

  it('is written by the model from what was asked', async () => {
    const calls: LlmRequest[] = [];
    expect(await new LlmInterviewer(fakeLlm({ reply: ' It depends on the team. ' }, calls)).reply(ctx)).toBe('It depends on the team.');
    expect(JSON.stringify(calls[0]!.messages)).toContain(ANSWER.transcript);
  });

  it('is cut at a sentence when too long, and an empty one is an error', async () => {
    const long = await new LlmInterviewer(fakeLlm({ reply: 'One more sentence here. '.repeat(100) })).reply(ctx);
    expect(long.length).toBeLessThanOrEqual(900);
    expect(long.endsWith('.')).toBe(true);
    await expect(new LlmInterviewer(fakeLlm({})).reply(ctx)).rejects.toThrow('no "reply"');
  });
});

describe('analyzers judge each question type on its own terms', () => {
  it('an opener gets no STAR score, while an old turn without a type still does', async () => {
    const opener = await new RuleAnalyzer().analyze({ interview: interview(), turns: [answered({ type: 'opener' })] });
    expect(opener.answers[0]!.star).toBeNull();
    const old = await new RuleAnalyzer().analyze({ interview: interview(), turns: [answered()] });
    expect(old.answers[0]!.star).not.toBeNull();
  });

  it('the closing answer is not flagged short for being brief', async () => {
    const brief = { ...ANSWER, answerLengthMs: 5_000 };
    const closing = await new RuleAnalyzer().analyze({ interview: interview(), turns: [turn({ kind: 'closing', type: 'closing', answer: brief })] });
    expect(closing.answers[0]!.measures.flags.tooShort).toBe(false);
    const behavioral = await new RuleAnalyzer().analyze({ interview: interview(), turns: [turn({ answer: brief })] });
    expect(behavioral.answers[0]!.measures.flags.tooShort).toBe(true);
  });

  it('a brief closing answer is not called short in the packet, or by a range from the model', async () => {
    const t = turn({ kind: 'closing', type: 'closing', answer: { ...ANSWER, answerLengthMs: 5_000 } });
    expect(JSON.stringify(buildPacket(interview(), [t]))).not.toContain('tooShort');
    expect(JSON.stringify(buildPacket(interview(), [{ ...t, kind: 'question', type: 'behavioral' }]))).toContain('tooShort');
    const r = await new HybridAnalyzer(fakeLlm(reportJson({ minWords: 100 }))).analyze({ interview: interview(), turns: [t] });
    expect(r.answers[0]!.measures.flags.tooShort).toBe(false);
  });

  it('rule advice asks for a story only after a behavioral question', async () => {
    const brief = { ...ANSWER, answerLengthMs: 5_000, timeToStartMs: 20_000 };
    const text = async (type: Turn['type']) => {
      const r = await new RuleAnalyzer().analyze({ interview: interview(), turns: [turn({ type, answer: brief })] });
      return [r.answers[0]!.note, ...r.fixes.map((f) => f.text)].join(' ');
    };
    const story = /One time|stories|the situation|the result|measurable result|own actions/;
    expect(await text('opener')).not.toMatch(story);
    expect(await text('behavioral')).toMatch(story);
  });

  it('a model STAR score is kept for a behavioral answer and dropped for a situational one', async () => {
    const analyze = (type: Turn['type']) => new HybridAnalyzer(fakeLlm(reportJson())).analyze({ interview: interview(), turns: [answered({ type })] });
    expect((await analyze('behavioral')).answers[0]!.star).not.toBeNull();
    expect((await analyze('situational')).answers[0]!.star).toBeNull();
  });
});

describe('kinds in a one-way interview', () => {
  const oneWay = (o: Partial<Interview> = {}) => interview({ format: 'one_way', questions: 5, ...o });

  it('never ends with the candidate\'s questions: nobody is there to answer', () => {
    expect(defaultKinds(5, 'one_way')).not.toContain('closing');
    expect(planInterview(oneWay(), 5).closing).toBe(false);
    expect(planInterview(oneWay({ mix: ['behavioral', 'closing'] }), 5).closing).toBe(false);
    expect(planInterview(interview({ questions: 5 }), 5).closing).toBe(true);
  });

  it('gives the room the closing turn would take to another kind', () => {
    expect(defaultKinds(3)).toContain('closing');
    expect(defaultKinds(3, 'one_way')).toHaveLength(3);
    expect(new Set(planInterview(oneWay({ questions: 3 }), 3).mains.map((m) => m.type)).size).toBe(3);
  });
});
