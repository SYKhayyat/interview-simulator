import { describe, expect, it } from 'vitest';
import { type Account, DEV_DEFAULTS, DomainError, HybridAnalyzer, LlmInterviewer, loggedLlm, type QuestionType, STOCK_REPLY } from '@isim/core';
import { createNodeSimulator } from '../src/node.ts';
import { MockLlm, aiSinkFor } from '../src/index.ts';

class TestClock { t = new Date('2026-12-10T15:00:00Z'); now() { return new Date(this.t); } advance(ms: number) { this.t = new Date(this.t.getTime() + ms); } }

const ANSWER = 'So, um, last spring our team missed a deadline on the Robotics app. I, like, set up daily check-ins and split the backlog. We shipped two days later and the client renewed the contract for 20,000 dollars.';

function setup(env: Record<string, string> = {}) {
  const clock = new TestClock();
  const ctx = createNodeSimulator({ env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', TEAM_EMAILS: 'ta@example.edu', ...env }, clock });
  return { ...ctx, clock };
}

async function user(sim: ReturnType<typeof setup>['sim'], email = 'student@example.edu'): Promise<Account> {
  const a = await sim.signIn({ subject: `sub-${email}`, email, name: email.split('@')[0]! });
  return sim.acceptNotice(a);
}

async function runInterview(sim: ReturnType<typeof setup>['sim'], a: Account, length: 'short' | 'standard' = 'short') {
  let { interview, turn } = await sim.start(a, { targetRole: 'Software intern', length });
  let next: typeof turn | null = turn;
  let n = 0;
  while (next) {
    const r = await sim.answer(a, interview.id, { turnId: next.id, text: ANSWER, recordingMs: 60_000 });
    next = r.next; interview = r.interview; n++;
    if (n > 30) throw new Error('interview never ended');
  }
  return { interview, turns: n };
}

const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof DomainError ? e.code : String(e); } };

/** Answers the open question of an interview already going, until it ends. */
async function finish(sim: ReturnType<typeof setup>['sim'], a: Account, interviewId: string) {
  const v = await sim.view(a, interviewId);
  let next = v.turns.find((t) => !t.answer) ?? null;
  let interview = v.interview;
  let n = 0;
  while (next) {
    const r = await sim.answer(a, interviewId, { turnId: next.id, text: ANSWER, recordingMs: 60_000 });
    next = r.next; interview = r.interview; n++;
    if (n > 30) throw new Error('interview never ended');
  }
  return { interview, turns: n };
}

describe('Simulator end to end (sqlite + mocks)', () => {
  it('needs the notice accepted before starting', async () => {
    const { sim } = setup();
    const a = await sim.signIn({ subject: 's1', email: 'x@example.edu', name: 'X' });
    expect(await code(sim.start(a, {}))).toBe('notice_required');
  });

  it('runs a short interview: 3 main questions, follow-ups, then completed', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    const { interview, turns } = await runInterview(sim, a);
    expect(interview.status).toBe('completed');
    const all = await repo.listTurns(interview.id);
    expect(new Set(all.map((t) => t.mainIndex)).size).toBe(3);
    expect(all.filter((t) => t.kind === 'follow_up').length).toBeGreaterThanOrEqual(3);
    expect(turns).toBe(all.length);
  });

  it('keeps the level it was given, and drops one it does not know', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    const { interview } = await sim.start(a, { targetRole: 'Data analyst', level: 'senior', questions: 1 });
    expect(interview.level).toBe('senior');
    expect((await repo.getInterview(interview.id))!.level).toBe('senior');
    const guessed = await sim.start(a, { targetRole: 'Data analyst', level: 'principal', questions: 1 });
    expect(guessed.interview.level).toBeNull();
  });

  it('writes a report: a note, a verbatim quote and measures per answer, exactly 3 fixes', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview } = await runInterview(sim, a);
    const report = await sim.report(a, interview.id);
    expect(report.status).toBe('ready');
    expect(report.fixes).toHaveLength(3);
    expect(report.verdict).toBeTruthy();
    expect(report.sample?.text).toBeTruthy();
    const view = await sim.view(a, interview.id);
    for (const fb of report.answers) {
      const t = view.turns.find((x) => x.id === fb.turnId)!;
      expect(fb.note.length).toBeGreaterThan(5);
      expect(t.answer!.transcript.toLowerCase()).toContain(fb.quotes[0]!.toLowerCase().replace(/[.,]$/, ''));
      expect(fb.measures.fillerCount).toBe(2);
    }
    // Same report comes back on a second call (no new AI call).
    expect((await sim.report(a, interview.id)).id).toBe(report.id);
  });

  it('logs every AI call with step and cost, and grades the report parts', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    const { interview } = await runInterview(sim, a);
    await sim.report(a, interview.id);
    const calls = await repo.listAiCalls(interview.id);
    expect(calls.some((c) => c.step === 'question')).toBe(true);
    expect(calls.some((c) => c.step === 'follow_up')).toBe(true);
    expect(calls.some((c) => c.step === 'report')).toBe(true);
    const grades = await repo.listGrades(interview.id);
    expect(grades.some((g) => g.source === 'rule' && g.metric === 'filler_count')).toBe(true);
    expect(grades.some((g) => g.target.kind === 'span')).toBe(true);
  });

  it('rating is saved once per user and can be changed', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview } = await runInterview(sim, a);
    await sim.report(a, interview.id);
    await sim.rate(a, interview.id, { score: 2 });
    await sim.rate(a, interview.id, { score: 5 });
    expect((await sim.view(a, interview.id)).rating?.score).toBe(5);
    expect(await code(sim.rate(a, interview.id, { score: 9 }))).toBe('invalid');
  });

  it('runs the chosen number of questions and stores the mode', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    let { interview, turn } = await sim.start(a, { mode: 'interview', questions: 2 });
    for (let next: typeof turn | null = turn; next;) next = (await sim.answer(a, interview.id, { turnId: next.id, text: ANSWER })).next;
    expect(new Set((await repo.listTurns(interview.id)).map((t) => t.mainIndex)).size).toBe(2);
    expect(await repo.getInterview(interview.id)).toMatchObject({ mode: 'interview', questions: 2, status: 'completed' });
    expect(await sim.capStatus(a)).toMatchObject({ used: 2, held: 0, remaining: 8 });
  });

  it('defaults to practice, and refuses a bad count or mode', async () => {
    const { sim } = setup();
    const a = await user(sim);
    for (const questions of [0, 11, 2.5, NaN]) expect(await code(sim.start(a, { questions }))).toBe('invalid');
    expect(await code(sim.start(a, { mode: 'exam' as never }))).toBe('invalid');
    expect(await code(sim.start(a, { format: 'podcast' as never }))).toBe('invalid');
    expect((await sim.start(a, {})).interview).toMatchObject({ mode: 'practice', format: 'standard', questions: 3 });
  });

  it('runs the one-way format: no follow-up, as many questions as asked, and the format stored', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    let { interview, turn } = await sim.start(a, { format: 'one_way', questions: 6, mode: 'interview' });
    expect(interview).toMatchObject({ format: 'one_way', mode: 'practice', questions: 6 });
    let asked = 0;
    for (let next: typeof turn | null = turn; next;) {
      asked++;
      next = (await sim.answer(a, interview.id, { turnId: next.id, text: ANSWER, recordingMs: 60_000 })).next;
    }
    const turns = await repo.listTurns(interview.id);
    expect(turns.filter((t) => t.kind === 'follow_up')).toEqual([]);
    expect(turns).toHaveLength(6);
    expect(asked).toBe(6);
    expect(await repo.getInterview(interview.id)).toMatchObject({ status: 'completed', format: 'one_way', questions: 6 });
  });

  it('reads an interview started before formats existed as the standard format', async () => {
    const { sim, repo, driver } = setup();
    const a = await user(sim);
    const { interview } = await sim.start(a, { questions: 1 });
    // The column is nullable on purpose (rows written before it existed): NULL reads as standard.
    await driver.run('UPDATE interviews SET format = NULL WHERE id = ?', [interview.id]);
    expect((await repo.getInterview(interview.id))?.format).toBe('standard');
  });

  it('interview mode of 3 or more runs a mix, then a closing turn that is answered and costs no daily question', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    const { interview, turn } = await sim.start(a, { mode: 'interview', questions: 3 });
    expect(turn.type).toBe('opener');
    for (let next: typeof turn | null = turn; next;) next = (await sim.answer(a, interview.id, { turnId: next.id, text: ANSWER })).next;
    const all = await repo.listTurns(interview.id);
    expect(all.filter((t) => t.kind === 'question').map((t) => t.type)).toEqual(['opener', 'behavioral', 'behavioral']);
    const closing = all.filter((t) => t.kind === 'closing');
    expect(closing).toHaveLength(1);
    expect(closing[0]).toMatchObject({ type: 'closing', theme: null, mainIndex: 2 });
    expect(closing[0]!.prompt).toContain('what would you like to ask me');
    expect(closing[0]!.answer).not.toBeNull();
    expect(closing[0]!.reply).toContain('depends on the company');
    expect(all.filter((t) => t.kind !== 'closing').every((t) => !t.reply)).toBe(true);
    expect(await repo.getInterview(interview.id)).toMatchObject({ status: 'completed' });
    expect(await sim.capStatus(a)).toMatchObject({ used: 3, held: 0, remaining: 7 });
  });

  it('stores and asks the kinds picked, in practice too', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    const { interview, turn } = await sim.start(a, { questions: 3, mix: ['closing', 'situational', 'behavioral'] });
    expect((await repo.getInterview(interview.id))!.mix).toEqual(['behavioral', 'situational', 'closing']);
    let last: Awaited<ReturnType<typeof sim.answer>> | null = null;
    for (let next: typeof turn | null = turn; next; next = last.next) last = await sim.answer(a, interview.id, { turnId: next.id, text: ANSWER });
    const all = await repo.listTurns(interview.id);
    expect(new Set(all.map((t) => t.type))).toEqual(new Set(['behavioral', 'situational', 'closing']));
    expect(last!.answered.reply).toBeTruthy();
    expect(all.at(-1)!.reply).toBe(last!.answered.reply);
  });

  it('refuses kinds it does not know or has no room for, and ignores them under 3 questions', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    const bad: unknown[] = [true, 'full', ['nonsense'], ['opener', 'motivation', 'situational'], ['opener', 'situational', 'closing']];
    for (const mix of bad) expect(await code(sim.start(a, { questions: 3, mix: mix as QuestionType[] }))).toBe('invalid');
    const { interview, turn } = await sim.start(a, { questions: 2, mix: ['opener', 'closing'] });
    expect((await repo.getInterview(interview.id))!.mix).toBeNull();
    expect(turn.type).toBe('behavioral');
  });

  it('ends normally, with a stock line, when the closing reply fails', async () => {
    const ctx = setup();
    const a = await user(ctx.sim);
    const { interview, turn } = await ctx.sim.start(a, { mode: 'interview', questions: 3 });
    const real = MockLlm.prototype.complete;
    MockLlm.prototype.complete = async function (req) {
      if (JSON.stringify(req.messages).includes('Reply as {\\"reply\\"')) throw new Error('down');
      return real.call(this, req);
    };
    try {
      let last: Awaited<ReturnType<typeof ctx.sim.answer>> | null = null;
      for (let next: typeof turn | null = turn; next; next = last.next) last = await ctx.sim.answer(a, interview.id, { turnId: next.id, text: ANSWER });
      expect(last!.answered.reply).toBe(STOCK_REPLY);
      expect(last!.interview.status).toBe('completed');
    } finally {
      MockLlm.prototype.complete = real;
    }
  });

  it('an unfinished interview holds its questions; ending early charges only those asked', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview } = await sim.start(a, { questions: 8 });
    expect((await sim.capStatus(a)).remaining).toBe(2);
    expect(await code(sim.start(a, { questions: 3 }))).toBe('daily_cap');
    await sim.end(a, interview.id);
    expect(await sim.capStatus(a)).toMatchObject({ used: 1, held: 0, remaining: 9 });
    expect(await code(sim.start(a, { questions: 9 }))).toBe('ok');
  });

  it('an abandoned interview gives its held questions back, but a paused one is not abandoned', async () => {
    const { sim, repo, clock } = setup();
    const a = await user(sim);
    const { interview, turn } = await sim.start(a, { questions: 8 });
    for (let i = 0; i < 4; i++) {
      clock.advance(10 * 60_000);
      await sim.event(a, interview.id, { type: 'answer_paused', turnId: turn.id });
    }
    expect(await code(sim.start(a, { questions: 5 }))).toBe('daily_cap');
    expect((await repo.getInterview(interview.id))!.status).toBe('in_progress');
    // Staff looking in does not keep it alive.
    const ta = await user(sim, 'ta@example.edu');
    clock.advance(10 * 60_000);
    await sim.event(ta, interview.id, { type: 'answer_paused' });
    clock.advance(6 * 60_000);
    expect(await code(sim.start(a, { questions: 5 }))).toBe('ok');
  });

  it('each answer in the report has a score, what went well, what to change and how to say it', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview } = await runInterview(sim, a);
    for (const fb of (await sim.report(a, interview.id)).answers) {
      expect(fb.score).toBeGreaterThanOrEqual(1);
      expect(fb.score).toBeLessThanOrEqual(5);
      for (const part of [fb.good, fb.improve, fb.say]) expect(part).toBeTruthy();
    }
  });

  it('enforces 10 questions a day, failed ones do not count, staff are exempt, the limit resets at NY midnight', async () => {
    const { sim, clock } = setup();
    const a = await user(sim);
    for (const questions of [3, 3, 4]) await sim.start(a, { questions });
    expect(await code(sim.start(a, { questions: 1 }))).toBe('daily_cap');
    expect((await sim.capStatus(a)).remaining).toBe(0);
    const ta = await user(sim, 'ta@example.edu');
    for (let i = 0; i < 5; i++) await sim.start(ta, {});
    clock.advance(24 * 3600_000);
    expect(await code(sim.start(a, {}))).toBe('ok');
  });

  it('an AI failure retries once, then marks the interview failed and gives the slot back', async () => {
    const { sim, repo, clock } = setup();
    const a = await user(sim);
    const ok = await sim.start(a, {});
    // Swap in an interviewer whose LLM always fails.
    const failing = createNodeSimulator({
      env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' }, clock,
      overrides: { repo, interviewer: new LlmInterviewer(new MockLlm({ failTimes: 99 })) },
    }).sim;
    expect(await code(failing.answer(a, ok.interview.id, { turnId: ok.turn.id, text: ANSWER }))).toBe('ai_unavailable');
    const i = await repo.getInterview(ok.interview.id);
    expect(i!.status).toBe('failed');
    expect((await sim.capStatus(a)).used).toBe(0);
    // The answer itself was kept.
    expect((await repo.listTurns(i!.id))[0]!.answer?.transcript).toBe(ANSWER);
  });

  it('an LLM that fails once succeeds on the retry', async () => {
    const { sim, repo, clock } = setup();
    const a = await user(sim);
    const flaky = createNodeSimulator({
      env: {}, clock, overrides: { repo, interviewer: new LlmInterviewer(loggedLlm(new MockLlm({ failTimes: 1 }), aiSinkFor(repo, { next: () => crypto.randomUUID() }, clock))) },
    }).sim;
    const r = await flaky.start(a, {});
    expect(r.turn.prompt.length).toBeGreaterThan(10);
    const calls = await repo.listAiCalls(r.interview.id);
    expect(calls.map((c) => !!c.error)).toEqual([true, false]); // the failed try is in the trace too
  });

  it('privacy: others cannot see an interview; delete hides it from the owner but not staff', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const b = await user(sim, 'other@example.edu');
    const ta = await user(sim, 'ta@example.edu');
    const { interview } = await sim.start(a, {});
    expect(await code(sim.view(b, interview.id))).toBe('not_found');
    expect(await code(sim.teamList(a))).toBe('forbidden');
    await sim.delete(a, interview.id);
    expect(await sim.history(a)).toHaveLength(0);
    expect(await code(sim.view(a, interview.id))).toBe('not_found');
    const rows = await sim.teamList(ta);
    expect(rows[0]!.interview.deletedByUser).toBe(true);
    expect((await sim.view(ta, interview.id)).interview.id).toBe(interview.id);
  });

  it('permanent delete erases it for everyone but still counts toward today', async () => {
    const { sim, repo, clock } = setup();
    const a = await user(sim);
    const b = await user(sim, 'other@example.edu');
    const ta = await user(sim, 'ta@example.edu');
    const { interview } = await runInterview(sim, a);
    await sim.report(a, interview.id);
    const before = await sim.capStatus(a);
    const spent = await repo.costTodayByOwner(a.id, '2026-12-10T05:00:00.000Z');
    expect(await code(sim.deletePermanently(b, interview.id))).toBe('not_found');
    await sim.deletePermanently(a, interview.id);
    expect(await sim.history(a)).toHaveLength(0);
    expect(await sim.teamList(ta)).toHaveLength(0);
    for (const rows of [repo.listTurns(interview.id), repo.listGrades(interview.id), repo.listAiCalls(interview.id)]) expect(await rows).toEqual([]);
    expect(await sim.capStatus(a)).toMatchObject({ used: before.used, remaining: before.remaining });
    expect(await repo.costTodayByOwner(a.id, '2026-12-10T05:00:00.000Z')).toBeCloseTo(spent);
    expect(await code(sim.start(a, { questions: before.remaining + 1 }))).toBe('daily_cap');
    clock.advance(24 * 3600_000);
    expect((await sim.capStatus(a)).used).toBe(0);
  });

  it('ending early keeps answers and still gives a report from them', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview, turn } = await sim.start(a, {});
    await sim.answer(a, interview.id, { turnId: turn.id, text: ANSWER });
    expect((await sim.end(a, interview.id)).status).toBe('ended_early');
    const r = await sim.report(a, interview.id);
    expect(r.answers).toHaveLength(1);
    expect(r.fixes).toHaveLength(3);
  });

  it('ending with the last answer completes the interview, and ending sooner ends it early', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const early = await sim.start(a, {});
    const r = await sim.answer(a, early.interview.id, { turnId: early.turn.id, text: ANSWER, ending: true });
    expect(r.next).toBeNull();
    expect(r.interview.status).toBe('ended_early');
    // Run a whole interview but end on its last turn instead of answering it normally.
    let { interview, turn } = await sim.start(a, { length: 'short' });
    for (let n = 0; n < 30; n++) {
      const v = await sim.answer(a, interview.id, { turnId: turn.id, text: ANSWER, recordingMs: 60_000 });
      if (!v.next) throw new Error('ran past the last turn');
      interview = v.interview; turn = v.next;
      if (turn.kind === 'closing') break;
    }
    expect(turn.kind).toBe('closing');
    const last = await sim.answer(a, interview.id, { turnId: turn.id, text: ANSWER, ending: true });
    expect(last.interview.status).toBe('completed');
    expect(last.answered.reply ?? null).toBeNull();
  });

  it('ending at the candidate\'s turn to ask, with nothing said there, completes', async () => {
    const { sim } = setup();
    const a = await user(sim);
    let { interview, turn } = await sim.start(a, { length: 'short' });
    for (let n = 0; n < 30 && turn.kind !== 'closing'; n++) {
      turn = (await sim.answer(a, interview.id, { turnId: turn.id, text: ANSWER, recordingMs: 60_000 })).next!;
    }
    expect(turn.kind).toBe('closing');
    expect((await sim.end(a, interview.id)).status).toBe('completed');
  });

  it('ending on the last main answer, before its follow-up, ends early; after one, completes', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const cut = await sim.start(a, { questions: 1 });
    expect((await sim.answer(a, cut.interview.id, { turnId: cut.turn.id, text: ANSWER, ending: true })).interview.status).toBe('ended_early');
    const full = await sim.start(a, { questions: 1 });
    const v = await sim.answer(a, full.interview.id, { turnId: full.turn.id, text: ANSWER, recordingMs: 60_000 });
    expect(v.next?.kind).toBe('follow_up');
    expect((await sim.answer(a, full.interview.id, { turnId: v.next!.id, text: ANSWER, ending: true })).interview.status).toBe('completed');
  });

  it('an abandoned interview settles to ended early after 15 minutes', async () => {
    const { sim, clock } = setup();
    const a = await user(sim);
    const { interview } = await sim.start(a, {});
    clock.advance(16 * 60_000);
    expect((await sim.history(a))[0]!.status).toBe('ended_early');
    expect(interview.status).toBe('in_progress');
  });

  it('voice answer: stores audio, transcribes, measures timing; empty transcript asks again', async () => {
    const { sim, blobs } = setup();
    const a = await user(sim);
    const { interview, turn } = await sim.start(a, {});
    const silent = { bytes: new TextEncoder().encode('   '), mime: 'text/plain' };
    expect(await code(sim.answer(a, interview.id, { turnId: turn.id, audio: silent, recordingMs: 5000 }))).toBe('empty_transcript');
    const audio = { bytes: new Uint8Array([1, 2, 3]), mime: 'audio/webm;codecs=opus' };
    const r = await sim.answer(a, interview.id, { turnId: turn.id, audio, recordingMs: 62_000 });
    expect(r.answered.answer!.timeToStartMs).toBe(2000);
    expect(r.answered.answer!.answerLengthMs).toBe(60_000);
    expect(await blobs.get(r.answered.answer!.audioKey!)).not.toBeNull();
    expect((await sim.audio(a, interview.id, turn.id)).mime).toContain('audio/webm');
  });

  it('exports a JSONL trace per interview and replays a report with another analyzer', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const ta = await user(sim, 'ta@example.edu');
    const { interview } = await runInterview(sim, a);
    await sim.report(a, interview.id);
    const lines = (await sim.exportJsonl(ta)).trim().split('\n');
    expect(lines).toHaveLength(1);
    const trace = JSON.parse(lines[0]!);
    expect(trace.turns.length).toBeGreaterThan(3);
    expect(trace.reports).toHaveLength(1);
    const { before, after } = await sim.replay(ta, interview.id, new HybridAnalyzer(new MockLlm()));
    expect(before?.id).not.toBe(after.id);
    expect(after.fixes).toHaveLength(3);
  });
});

// AUDIT §1: each of these failed before the fixes, because the check and the
// write were separate statements and parallel requests slipped between them.
describe('Simulator under parallel requests', () => {
  const slow = (repo: ReturnType<typeof setup>['repo'], clock: TestClock, ms = 40) => createNodeSimulator({
    env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' }, clock,
    overrides: { repo, interviewer: new LlmInterviewer(new MockLlm({ delayMs: ms })) },
  }).sim;

  it('six parallel starts of 3 questions at a cap of 10 create exactly 3 interviews', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    const results = await Promise.all(Array.from({ length: 6 }, () => code(sim.start(a, {}))));
    expect(results.filter((r) => r === 'ok')).toHaveLength(3);
    expect(results.filter((r) => r === 'daily_cap')).toHaveLength(3);
    expect(await repo.listInterviews({ ownerId: a.id })).toHaveLength(3);
  });

  it('the same answer sent twice at once is taken once, and turn numbers stay unique', async () => {
    const { sim, repo, clock } = setup();
    const a = await user(sim);
    const { interview, turn } = await sim.start(a, {});
    const s = slow(repo, clock);
    const results = await Promise.all([0, 1].map(() => code(s.answer(a, interview.id, { turnId: turn.id, text: ANSWER }))));
    expect(results.sort()).toEqual(['conflict', 'ok']);
    const turns = await repo.listTurns(interview.id);
    expect(turns).toHaveLength(2);
    expect(new Set(turns.map((t) => t.index)).size).toBe(turns.length);
  });

  it('two parallel report requests make one report with one analyzer run', async () => {
    const { sim, repo, clock } = setup();
    const a = await user(sim);
    const { interview } = await runInterview(sim, a);
    const llm = new MockLlm({ delayMs: 40 });
    const s = createNodeSimulator({ env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' }, clock, overrides: { repo, analyzer: new HybridAnalyzer(llm) } }).sim;
    const [r1, r2] = await Promise.all([s.report(a, interview.id), s.report(a, interview.id)]);
    expect(r1.id).toBe(r2.id);
    expect(await repo.listReports(interview.id)).toHaveLength(1);
    const once = llm.calls.length;
    const llm2 = new MockLlm();
    const { sim: fresh, repo: repo2 } = setup();
    const b = await user(fresh);
    const done = await runInterview(fresh, b);
    await createNodeSimulator({ env: {}, overrides: { repo: repo2, analyzer: new HybridAnalyzer(llm2) } }).sim.report(b, done.interview.id);
    expect(once).toBe(llm2.calls.length); // the same work as a single request
  });

  it('ending an interview while the next question is being written keeps it ended', async () => {
    const { sim, repo, clock } = setup();
    const a = await user(sim);
    const { interview, turn } = await sim.start(a, {});
    const s = slow(repo, clock, 80);
    const answering = code(s.answer(a, interview.id, { turnId: turn.id, text: ANSWER }));
    await new Promise((r) => setTimeout(r, 20));
    expect((await sim.end(a, interview.id)).status).toBe('ended_early');
    await answering;
    expect((await repo.getInterview(interview.id))!.status).toBe('ended_early');
    expect(await repo.listTurns(interview.id)).toHaveLength(1); // no question added after the end
  });
});

describe('History trends (idea 14)', () => {
  it('builds a trend point from the latest report', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview } = await runInterview(sim, a);
    await sim.report(a, interview.id);
    const summary = await sim.historySummary(a);
    expect(summary.points).toHaveLength(1);
    expect(summary.points[0]!.id).toBe(interview.id);
    expect(summary.points[0]!.mode).toBe(interview.mode);
    // Voice variety travels with the rest of the measures: the charts draw it beside them.
    expect(summary.points[0]).toHaveProperty('pitchRangeST');
    // Answers are also grouped by theme, each series oldest first.
    expect(summary.themes.length).toBeGreaterThan(0);
    for (const t of summary.themes) expect(t.points.every((p) => p.interviewId === interview.id)).toBe(true);
    // One point per main question with a theme (the opener has none): its follow-ups belong to the same story.
    expect(summary.themes.flatMap((t) => t.points)).toHaveLength(interview.questions - 1);
  });
});

describe('Between answers (the hint)', () => {
  it('gives a practice answer a line about itself', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const started = await sim.start(a, { targetRole: 'Software intern', length: 'short', mode: 'practice' });
    const r = await sim.answer(a, started.interview.id, { turnId: started.turn.id, text: 'We did the work and we shipped it.', recordingMs: 60_000 });
    expect(r.hint).toBeTruthy();
    expect(r.hint!.source).toBe('rules');
    expect(r.hint!.text.length).toBeGreaterThan(20);
    // The readings travel with it, so the trace can say why this line was chosen.
    expect(r.hint!.codes.own_part).toBe('team');
  });

  it('works nothing out when the person turned the line off', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const started = await sim.start(a, { targetRole: 'Software intern', length: 'short', mode: 'practice' });
    const r = await sim.answer(a, started.interview.id, { turnId: started.turn.id, text: 'We did the work and we shipped it.', recordingMs: 60_000, hints: false });
    expect(r.hint).toBeNull();
  });

  it('drops a line that is not ready rather than keep the next question waiting', async () => {
    const { sim } = setup();
    (sim as unknown as { deps: { decider: unknown } }).deps.decider = { id: 'slow', decide: () => new Promise(() => {}) };
    const a = await user(sim);
    const started = await sim.start(a, { targetRole: 'Software intern', length: 'short', mode: 'practice' });
    const from = Date.now();
    const r = await sim.answer(a, started.interview.id, { turnId: started.turn.id, text: 'We did the work and we shipped it.', recordingMs: 60_000 });
    expect(r.hint).toBeNull();
    expect(r.next).toBeTruthy();
    expect(Date.now() - from).toBeLessThan(1000);
  });

  it('says nothing in a real interview, where nobody is coaching', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const started = await sim.start(a, { targetRole: 'Software intern', length: 'short', mode: 'interview' });
    const r = await sim.answer(a, started.interview.id, { turnId: started.turn.id, text: ANSWER, recordingMs: 60_000 });
    expect(r.hint).toBeNull();
  });
});

describe('The goal picked at a check-in', () => {
  // Recorded answers, since a typed one has no word timings to measure.
  const audio = { bytes: new Uint8Array([1, 2, 3]), mime: 'audio/webm;codecs=opus' };
  const withCheckIn = async (goal: string | null, spoken = true) => {
    const said = spoken ? { audio } : { text: ANSWER };
    const { sim } = setup();
    const a = await user(sim);
    const started = await sim.start(a, { targetRole: 'Software intern', length: 'short' });
    let { next } = await sim.answer(a, started.interview.id, { turnId: started.turn.id, ...said, recordingMs: 60_000 });
    await sim.event(a, started.interview.id, { type: 'checkpoint_opened', data: { answered: 1 } });
    if (goal) await sim.event(a, started.interview.id, { type: 'checkpoint_goal', data: { goal } });
    while (next) ({ next } = await sim.answer(a, started.interview.id, { turnId: next.id, ...said, recordingMs: 60_000 }));
    return sim.report(a, started.interview.id);
  };

  it('is in the final report with its number before and after', async () => {
    const { goal } = await withCheckIn('shorter');
    expect(goal).toMatchObject({ id: 'shorter', splitAt: 1 });
    expect(goal!.before).toBeGreaterThan(0);
    expect(goal!.after).toBeGreaterThan(0);
  });

  it('keeps the goal but gives no numbers when the answers could not be measured', async () => {
    expect((await withCheckIn('shorter', false)).goal).toEqual({ id: 'shorter', splitAt: 1, before: null, after: null });
  });

  it('is absent when none was picked, or nobody checked in', async () => {
    expect((await withCheckIn(null)).goal).toBeUndefined();
    const { sim } = setup();
    const a = await user(sim);
    const { interview } = await runInterview(sim, a);
    expect((await sim.report(a, interview.id)).goal).toBeUndefined();
  });
});

describe('Check-in (the report so far, mid-interview)', () => {
  /** A practice interview with one answer in it: the state a check-in is offered in. */
  async function oneAnswer(sim: ReturnType<typeof setup>['sim'], a: Account, mode: 'practice' | 'interview' = 'practice') {
    const started = await sim.start(a, { targetRole: 'Software intern', length: 'short', mode });
    const answered = await sim.answer(a, started.interview.id, { turnId: started.turn.id, text: ANSWER, recordingMs: 60_000 });
    return { interview: answered.interview, turn: started.turn };
  }

  it('writes the report over the answers so far and stores nothing', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    const { interview } = await oneAnswer(sim, a);

    const c = await sim.checkpoint(a, interview.id);
    expect(c.answered).toBe(1);
    expect(c.total).toBe(interview.questions);
    expect(c.turns).toHaveLength(1);
    expect(c.report.status).toBe('ready');
    // A whole report: a score per answer, a verdict, and the three fixes.
    expect(c.report.answers).toHaveLength(1);
    expect(c.report.answers[0]!.score).toBeTypeOf('number');
    expect(c.report.verdict).toBeTruthy();
    expect(c.report.fixes).toHaveLength(3);
    expect(c.report.band).toBeTruthy();

    // Nothing is written down, and the interview is still going: the final report
    // must be a fresh run over every answer, not this one handed back.
    expect(await repo.listReports(interview.id)).toHaveLength(0);
    expect((await sim.view(a, interview.id)).interview.status).toBe('in_progress');

    const rest = await finish(sim, a, interview.id);
    expect(rest.interview.status).toBe('completed');
    const final = await sim.report(a, rest.interview.id);
    expect(final.answers.length).toBeGreaterThan(c.report.answers.length);
  });

  it('is offered in practice only, and only once an answer is in', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const byEar = await oneAnswer(sim, a, 'interview');
    expect(await code(sim.checkpoint(a, byEar.interview.id))).toBe('conflict');

    const fresh = await sim.start(a, { targetRole: 'Software intern', length: 'short', mode: 'practice' });
    expect(await code(sim.checkpoint(a, fresh.interview.id))).toBe('conflict');
  });

  it('is not offered once the interview has ended', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview } = await oneAnswer(sim, a);
    await sim.end(a, interview.id);
    expect(await code(sim.checkpoint(a, interview.id))).toBe('conflict');
  });

  it('has a daily limit of its own, which the report allowance does not touch', async () => {
    const clock = new TestClock();
    const sim = createNodeSimulator({
      env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' }, clock, overrides: { config: { checkpointsPerDay: 1 } },
    }).sim;
    const a = await user(sim);
    const { interview } = await oneAnswer(sim, a);
    await sim.checkpoint(a, interview.id);
    expect(await code(sim.checkpoint(a, interview.id))).toBe('rate_limited');
    // Reports are counted apart from check-ins, so the allowance still has its own runs.
    expect((await finish(sim, a, interview.id)).interview.status).toBe('completed');
    expect((await sim.report(a, interview.id)).status).toBe('ready');
  });

  it('spends nothing when the analyzer fails', async () => {
    const clock = new TestClock();
    const sim = createNodeSimulator({
      env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' }, clock, overrides: { config: { checkpointsPerDay: 1 } },
    }).sim;
    const a = await user(sim);
    const { interview } = await oneAnswer(sim, a);
    const failing = { ...a, dev: { ...DEV_DEFAULTS, fail: 'report' as const } };
    expect(await code(sim.checkpoint(failing, interview.id))).toBe('ai_unavailable');
    // The one check-in the day allows is still there.
    expect((await sim.checkpoint(a, interview.id)).report.status).toBe('ready');
  });
});

describe('Phase 3: cost budget and erasure', () => {
  it('blocks AI work once the daily cost cap is passed', async () => {
    const clock = new TestClock();
    const sim = createNodeSimulator({ env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' }, clock, overrides: { config: { dailyCostUsd: 0 } } }).sim;
    const a = await user(sim);
    expect(await code(sim.start(a, {}))).toBe('rate_limited');
  });

  it('erases the account, its interviews and its AI logs', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    const { interview } = await runInterview(sim, a);
    await sim.erase(a);
    expect(await repo.getAccount(a.id)).toBeNull();
    expect(await repo.getInterview(interview.id)).toBeNull();
    expect(await repo.listAiCalls(interview.id)).toHaveLength(0);
    expect(await sim.history(a)).toHaveLength(0);
  });
});

// AUDIT-REFRESH: regressions for the refreshed findings.
describe('Audit-refresh regressions', () => {
  it('pages interviews so nothing past the first page is lost (§1)', async () => {
    const { sim, repo } = setup();
    const a = await user(sim);
    for (let i = 0; i < 3; i++) await sim.start(a, { questions: 3 });
    const first = await repo.listInterviews({ ownerId: a.id, limit: 2 });
    const second = await repo.listInterviews({ ownerId: a.id, limit: 2, offset: 2 });
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(1);
    expect(new Set([...first, ...second].map((i) => i.id)).size).toBe(3);
    expect(await repo.countInterviews({ ownerId: a.id })).toBe(3);
  });

  it('brings back an interview removed from history (U8)', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview } = await runInterview(sim, a);
    await sim.delete(a, interview.id);
    expect((await sim.history(a)).some((i) => i.id === interview.id)).toBe(false);
    await sim.restore(a, interview.id);
    expect((await sim.history(a)).some((i) => i.id === interview.id)).toBe(true);
  });

  it('a failed report gives its daily allowance back (§8)', async () => {
    const { repo, clock } = setup();
    const sim = createNodeSimulator({
      env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' }, clock,
      overrides: { repo, config: { reportsPerDay: 1 } },
    }).sim;
    const a = await user(sim);
    const { interview } = await runInterview(sim, a);
    const failing = { ...a, dev: { ...DEV_DEFAULTS, fail: 'report' as const } };
    expect((await sim.report(failing, interview.id)).status).toBe('failed');
    // With the failed run refunded, the one generation for the day is still available.
    expect((await sim.report(a, interview.id)).status).toBe('ready');
  });

  it('ages out timeline events past the retention window (§2)', async () => {
    const { sim, repo, clock } = setup();
    const a = await user(sim);
    const { interview } = await sim.start(a, { questions: 1 });
    await sim.event(a, interview.id, { type: 'question_shown' });
    expect(await repo.listEvents(interview.id)).toHaveLength(1);
    const day = 86_400_000;
    await repo.purgeExpired(clock.t.toISOString(), new Date(clock.t.getTime() - 2 * day).toISOString(), new Date(clock.t.getTime() + day).toISOString());
    expect(await repo.listEvents(interview.id)).toHaveLength(0);
  });
});
