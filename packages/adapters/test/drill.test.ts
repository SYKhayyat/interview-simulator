import { describe, expect, it } from 'vitest';
import { type Account, DomainError, LlmInterviewer, type AnalyzerInput, type AnalyzerStrategy, type ReportDraft } from '@isim/core';
import { MockLlm } from '../src/index.ts';
import { createNodeSimulator } from '../src/node.ts';

class TestClock { t = new Date('2026-12-10T15:00:00Z'); now() { return new Date(this.t); } advance(ms: number) { this.t = new Date(this.t.getTime() + ms); } }

const ANSWER = 'Last spring the Robotics app missed a deadline. I set up daily check-ins, split the backlog and we shipped two days later.';

type FixedMeasures = { fillerPerMinute: number | null; answerLengthMs: number | null; timeToStartMs: number | null; score: number | null };

/** A report whose measures the test chooses: one set of numbers per report run, in order. */
class FixedAnalyzer implements AnalyzerStrategy {
  readonly id = 'fixed';
  readonly promptVersion = 'fixed-v1';
  /** The run in progress; each interview here has exactly one answer. */
  private run = 0;
  constructor(private readonly table: FixedMeasures[]) {}
  async analyze({ turns }: AnalyzerInput): Promise<ReportDraft> {
    const fixed = this.table[this.run++] ?? { fillerPerMinute: null, answerLengthMs: null, timeToStartMs: null, score: null };
    return {
      promptVersion: this.promptVersion, model: null, fixes: [],
      answers: turns.map((t) => ({
        turnId: t.id, note: 'note', quotes: [t.answer!.transcript], score: fixed.score,
        measures: {
          fillerCount: 0, fillerPerMinute: fixed.fillerPerMinute, fillers: [], answerLengthMs: fixed.answerLengthMs,
          timeToStartMs: fixed.timeToStartMs, rambling: { flagged: false, quote: null, reason: null },
          flags: { fillers: false, tooShort: false, tooLong: false, slowStart: false, rambling: false },
        },
      })),
    };
  }
}

type Overrides = NonNullable<Parameters<typeof createNodeSimulator>[0]>['overrides'];

function setup(overrides: Overrides = {}) {
  const clock = new TestClock();
  // The interviewer model: every call it takes is on record, so a drill can prove it made none.
  const llm = new MockLlm();
  const ctx = createNodeSimulator({
    env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', TEAM_EMAILS: 'ta@example.edu' },
    clock, overrides: { interviewer: new LlmInterviewer(llm), ...overrides },
  });
  return { ...ctx, clock, llm };
}

async function user(sim: ReturnType<typeof setup>['sim'], email = 'student@example.edu'): Promise<Account> {
  const a = await sim.signIn({ subject: `sub-${email}`, email, name: email.split('@')[0]! });
  return sim.acceptNotice(a);
}

/** One answered question, as the source of a drill. */
async function oneQuestion(sim: ReturnType<typeof setup>['sim'], a: Account) {
  const { interview, turn } = await sim.start(a, { targetRole: 'Software intern', questions: 1 });
  for (let next: typeof turn | null = turn; next;) next = (await sim.answer(a, interview.id, { turnId: next.id, text: ANSWER, recordingMs: 60_000 })).next;
  return { interview, turn };
}

const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof DomainError ? e.code : String(e); } };

describe('Drills (docs/plan/3-drill.md)', () => {
  it('stores the question word for word, without asking the interviewer, as one practice question', async () => {
    const { sim, repo, llm } = setup();
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    const before = llm.calls.length;
    const { interview: drill, turn: copied } = await sim.start(a, { drillOf: { interviewId: source.id, turnId: turn.id } });
    expect(llm.calls.length).toBe(before);
    expect(copied.prompt).toBe(turn.prompt);
    expect(drill).toMatchObject({ mode: 'practice', questions: 1, targetRole: 'Software intern', drillInterviewId: source.id, drillTurnId: turn.id });
    // The copy is stored, so a reload of the drill shows the same wording.
    expect((await repo.listTurns(drill.id)).map((t) => t.prompt)).toEqual([turn.prompt]);
    // A turn with no answer is refused rather than copied.
    expect(await code(sim.start(a, { drillOf: { interviewId: source.id, turnId: 'nope' } }))).toBe('not_found');
  });

  it('ends after that one answer: no follow-up, and the interviewer is never asked', async () => {
    const { sim, repo, llm } = setup();
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    const { interview: drill, turn: copied } = await sim.start(a, { drillOf: { interviewId: source.id, turnId: turn.id } });
    const before = llm.calls.length;
    const r = await sim.answer(a, drill.id, { turnId: copied.id, text: ANSWER, recordingMs: 45_000 });
    expect(r.next).toBeNull();
    expect(llm.calls.length).toBe(before);
    expect(r.interview.status).toBe('completed');
    expect(await repo.listTurns(drill.id)).toHaveLength(1);
  });

  it("refuses another account's interview, and a turn from another interview", async () => {
    const { sim } = setup();
    const a = await user(sim);
    const other = await user(sim, 'other@example.edu');
    const { interview: source, turn } = await oneQuestion(sim, a);
    const { interview: second, turn: secondTurn } = await oneQuestion(sim, a);
    expect(await code(sim.start(other, { drillOf: { interviewId: source.id, turnId: turn.id } }))).toBe('not_found');
    // A turn that is not part of the named interview is refused too.
    expect(await code(sim.start(a, { drillOf: { interviewId: source.id, turnId: secondTurn.id } }))).toBe('not_found');
    expect(second.id).not.toBe(source.id);
  });

  it('a follow-up drills its main question', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    const { interview } = await sim.start(a, { targetRole: 'Software intern', questions: 1 });
    let next: { id: string } | null = (await repo.listTurns(interview.id))[0] ?? null;
    for (let steps = 0; next && steps < 6; steps++) next = (await sim.answer(a, interview.id, { turnId: next.id, text: ANSWER })).next;
    const turns = await repo.listTurns(interview.id);
    const followUp = turns.find((t) => t.kind === 'follow_up')!;
    const main = turns.find((t) => t.kind === 'question' && t.mainIndex === followUp.mainIndex)!;
    const { turn: copied } = await sim.start(a, { drillOf: { interviewId: interview.id, turnId: followUp.id } });
    expect(copied.prompt).toBe(main.prompt);
    expect(await repo.getInterview(copied.interviewId)).toMatchObject({ drillTurnId: main.id });
  });

  it('counts as one question against the daily limit, and is refused once it is used up', async () => {
    const { sim } = setup({ config: { dailyQuestions: 1 } });
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    expect(await sim.capStatus(a)).toMatchObject({ used: 1, remaining: 0 });
    expect(await code(sim.start(a, { drillOf: { interviewId: source.id, turnId: turn.id } }))).toBe('daily_cap');
  });

  it('a drill of a drill points at the original, so every attempt is one list', async () => {
    const { sim, repo, clock } = setup();
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    const first = await sim.start(a, { drillOf: { interviewId: source.id, turnId: turn.id } });
    await sim.answer(a, first.interview.id, { turnId: first.turn.id, text: ANSWER, recordingMs: 40_000 });
    clock.advance(60_000);
    const second = await sim.start(a, { drillOf: { interviewId: first.interview.id, turnId: first.turn.id } });
    await sim.answer(a, second.interview.id, { turnId: second.turn.id, text: ANSWER, recordingMs: 40_000 });
    expect(await repo.getInterview(second.interview.id)).toMatchObject({ drillInterviewId: source.id, drillTurnId: turn.id });
    const comparison = (await sim.drillComparison(a, second.interview.id))!;
    expect(comparison.attempts.map((x) => x.interviewId)).toEqual([source.id, first.interview.id, second.interview.id]);
    expect(comparison.question).toBe(turn.prompt);
    // A plain interview has no comparison to show.
    expect(await sim.drillComparison(a, source.id)).toBeNull();
  });

  it('the comparison is arithmetic on stored measures, and a missing one is not measured', async () => {
    const { sim, clock } = setup({ analyzer: new FixedAnalyzer([
      { fillerPerMinute: 8, answerLengthMs: 60_000, timeToStartMs: 2000, score: 2 },
      { fillerPerMinute: 4, answerLengthMs: 90_000, timeToStartMs: null, score: 4 },
    ]) });
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    await sim.report(a, source.id);
    clock.advance(60_000);
    const drill = await sim.start(a, { drillOf: { interviewId: source.id, turnId: turn.id } });
    await sim.answer(a, drill.interview.id, { turnId: drill.turn.id, text: ANSWER, recordingMs: 40_000 });
    await sim.report(a, drill.interview.id);
    const comparison = (await sim.drillComparison(a, drill.interview.id))!;
    const rows = new Map(comparison.rows.map((r) => [r.key, r]));
    expect(comparison.between).toEqual({ previous: 1, latest: 2 });
    expect(rows.get('fillerPerMinute')).toMatchObject({ previous: 8, latest: 4, direction: 'better' });
    // A longer answer changed, but that is neither better nor worse.
    expect(rows.get('answerLengthMs')).toMatchObject({ previous: 60_000, latest: 90_000, direction: 'neither' });
    // Not measured this time: no number, no change, and never 0.
    expect(rows.get('timeToStartMs')).toMatchObject({ previous: 2000, latest: null, change: null, direction: null });
    expect(rows.get('score')).toMatchObject({ change: 2, direction: 'better' });
  });

  it('each report compares its own attempt, and a drill that was quit does not hide the earlier numbers', async () => {
    const { sim, clock } = setup({ analyzer: new FixedAnalyzer([
      { fillerPerMinute: 8, answerLengthMs: 60_000, timeToStartMs: 2000, score: 2 },
      { fillerPerMinute: 4, answerLengthMs: 60_000, timeToStartMs: 2000, score: 4 },
    ]) });
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    await sim.report(a, source.id);
    const drillOf = { interviewId: source.id, turnId: turn.id };
    clock.advance(60_000);
    const quit = await sim.start(a, { drillOf });
    clock.advance(60_000);
    const done = await sim.start(a, { drillOf });
    await sim.answer(a, done.interview.id, { turnId: done.turn.id, text: ANSWER, recordingMs: 40_000 });
    await sim.report(a, done.interview.id);
    clock.advance(60_000);
    await sim.start(a, { drillOf });
    const comparison = (await sim.drillComparison(a, done.interview.id))!;
    expect(comparison.attempts.map((x) => x.interviewId).slice(0, 3)).toEqual([source.id, quit.interview.id, done.interview.id]);
    // Attempt 4 is newer and empty; this report is still about attempt 3, against attempt 1.
    expect(comparison.between).toEqual({ previous: 1, latest: 3 });
    expect(comparison.rows.find((r) => r.key === 'score')).toMatchObject({ previous: 2, latest: 4, direction: 'better' });
  });

  it('opens without the comparison when the source is hidden', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    const { interview: drill, turn: copied } = await sim.start(a, { drillOf: { interviewId: source.id, turnId: turn.id } });
    await sim.answer(a, drill.id, { turnId: copied.id, text: ANSWER, recordingMs: 40_000 });
    expect((await sim.drillComparison(a, drill.id))!.attempts).toHaveLength(2);
    await sim.delete(a, source.id);
    expect(await sim.drillComparison(a, drill.id)).toBeNull();
    expect((await sim.view(a, drill.id)).interview.id).toBe(drill.id);
  });

  it('opens without the comparison when the source is deleted for good, and still reports', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    const { interview: drill, turn: copied } = await sim.start(a, { drillOf: { interviewId: source.id, turnId: turn.id } });
    await sim.answer(a, drill.id, { turnId: copied.id, text: ANSWER, recordingMs: 40_000 });
    await sim.deletePermanently(a, source.id);
    expect(await sim.drillComparison(a, drill.id)).toBeNull();
    const view = await sim.view(a, drill.id);
    expect(view.turns).toHaveLength(1);
    expect((await sim.report(a, drill.id)).status).toBe('ready');
  });

  it('marks drills in the history trend, so a one-question run cannot pass for an interview', async () => {
    const { sim, clock } = setup();
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    clock.advance(60_000);
    const { interview: drill } = await sim.start(a, { drillOf: { interviewId: source.id, turnId: turn.id } });
    const { points } = await sim.historySummary(a);
    expect(points.map((p) => [p.id, p.drill])).toEqual([[source.id, false], [drill.id, true]]);
    // History itself keeps both, with the pointer that lets the screen label it.
    expect((await sim.history(a)).find((i) => i.id === drill.id)).toMatchObject({ drillInterviewId: source.id });
  });
});
