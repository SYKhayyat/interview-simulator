// The four families merged into one branch (docs/plan/BOARD.md, "Wave 1"):
// privacy, report-evidence, drill and talk-back. Each of them was tested on its
// own branch; these are the seams between them, where a rule only breaks once
// the others are there too.
import { describe, expect, it } from 'vitest';
import { type Account } from '@isim/core';
import { createNodeSimulator } from '../src/node.ts';

class TestClock { t = new Date('2026-12-10T15:00:00Z'); now() { return new Date(this.t); } advance(ms: number) { this.t = new Date(this.t.getTime() + ms); } }

const ANSWER = 'Last spring the Robotics app missed a deadline. I set up daily check-ins, split the backlog and we shipped two days later.';

function setup() {
  const clock = new TestClock();
  const ctx = createNodeSimulator({ env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', TEAM_EMAILS: 'ta@example.edu' }, clock });
  return { ...ctx, clock };
}

type Ctx = ReturnType<typeof setup>;

async function user(sim: Ctx['sim'], email = 'student@example.edu'): Promise<Account> {
  const a = await sim.signIn({ subject: `sub-${email}`, email, name: email.split('@')[0]! });
  return sim.acceptNotice(a);
}

/** One answered question, as the source of a drill. */
async function oneQuestion(sim: Ctx['sim'], a: Account) {
  const { interview, turn } = await sim.start(a, { targetRole: 'Software intern', questions: 1 });
  for (let next: typeof turn | null = turn; next;) next = (await sim.answer(a, interview.id, { turnId: next.id, text: ANSWER, recordingMs: 60_000 })).next;
  return { interview, turn };
}

/** A finished drill of that question, with its own answer. */
async function drillOf(sim: Ctx['sim'], a: Account, source: { id: string }, turn: { id: string }) {
  const { interview, turn: copied } = await sim.start(a, { drillOf: { interviewId: source.id, turnId: turn.id } });
  for (let next: typeof copied | null = copied; next;) next = (await sim.answer(a, interview.id, { turnId: next.id, text: ANSWER, recordingMs: 50_000 })).next;
  return { interview, turn: copied };
}

const rows = async (db: Ctx['driver'], sql: string, params: unknown[] = []) => await db.all(sql, params);

describe('wave-1: a drill that is also a report you can talk back to', () => {
  it('keeps the user\u2019s own score out of the comparison, and keeps both', async () => {
    const { sim, driver } = setup();
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    await sim.report(a, source.id);
    const { interview: drill, turn: copied } = await drillOf(sim, a, source, turn);

    // The self-rating is asked before the report exists: stored with no report id,
    // which is what a freshly opened page has (apps/web self-rating-rule).
    expect((await sim.view(a, drill.id)).report).toBeNull();
    const mine = await sim.selfRate(a, drill.id, { turnId: copied.id, score: 5 });
    expect(mine).toMatchObject({ metric: 'self_score', score: 5, reportId: null });

    await sim.report(a, drill.id);
    const comparison = (await sim.drillComparison(a, drill.id))!;
    // Both attempts are scored by the analyzer; a self-score is not one of these numbers.
    const score = comparison.rows.find((r) => r.key === 'score')!;
    expect(score.previous).toBe(3);
    expect(score.latest).toBe(3);
    expect(score.direction).toBe('same');
    expect(comparison.attempts.map((x) => x.measures?.score)).toEqual([3, 3]);

    // Their score survives the report being made, and sits beside ours.
    const view = await sim.view(a, drill.id);
    expect(view.feedback.filter((g) => g.metric === 'self_score').map((g) => g.score)).toEqual([5]);
    expect(view.report!.answers[0]!.score).toBe(3);
  });

  it('lets the drill\u2019s report be answered back to, without moving the comparison', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    await sim.report(a, source.id);
    const { interview: drill } = await drillOf(sim, a, source, turn);
    const report = await sim.report(a, drill.id);
    const before = (await sim.drillComparison(a, drill.id))!;

    const back = await sim.talkBack(a, drill.id, { target: { kind: 'fix', reportId: report.id, index: 0 }, kind: 'disagree', comment: 'That was not the problem.' });
    expect(back.grade.metric).toBe('disagreement');
    expect(back.reply?.metric).toBe('reply');

    // A drill's comparison is arithmetic on the report, so an objection changes nothing in it.
    const after = (await sim.drillComparison(a, drill.id))!;
    expect(after.rows).toEqual(before.rows);
    expect((await sim.view(a, drill.id)).feedback.map((g) => g.metric).sort()).toEqual(['disagreement', 'reply']);
  });
});

describe('wave-1: deleting everything the four families store', () => {
  it('a permanent delete takes the self-rating, the objection and the reply with it', async () => {
    const { sim, driver } = setup();
    const a = await user(sim);
    const { interview, turn } = await oneQuestion(sim, a);
    const report = await sim.report(a, interview.id);
    await sim.selfRate(a, interview.id, { turnId: turn.id, score: 4 });
    await sim.talkBack(a, interview.id, { target: { kind: 'note', reportId: report.id, turnId: turn.id }, kind: 'clarify' });

    const kept = await rows(driver, 'SELECT metric FROM grades WHERE interview_id = ?', [interview.id]);
    expect(kept.map((r) => String(r.metric))).toEqual(expect.arrayContaining(['self_score', 'disagreement', 'reply']));
    expect(await rows(driver, `SELECT key FROM rate_limits WHERE key LIKE 'reply:%'`)).toHaveLength(1);

    await sim.deletePermanently(a, interview.id);

    expect(await rows(driver, 'SELECT id FROM grades WHERE interview_id = ?', [interview.id])).toHaveLength(0);
    expect(await rows(driver, 'SELECT id FROM reports WHERE interview_id = ?', [interview.id])).toHaveLength(0);
    // The reply counter is keyed on the report's id, so it must go with the report.
    expect(await rows(driver, `SELECT key FROM rate_limits WHERE key LIKE 'reply:%'`)).toHaveLength(0);
  });

  it('erasing the account leaves nothing keyed on it, replies included', async () => {
    const { sim, driver } = setup();
    const a = await user(sim);
    const { interview, turn } = await oneQuestion(sim, a);
    const report = await sim.report(a, interview.id);
    await sim.selfRate(a, interview.id, { turnId: turn.id, score: 2 });
    await sim.talkBack(a, interview.id, { target: { kind: 'fix', reportId: report.id, index: 0 }, kind: 'disagree' });

    await sim.erase(a);

    expect(await rows(driver, 'SELECT id FROM grades')).toHaveLength(0);
    expect(await rows(driver, 'SELECT id FROM reports')).toHaveLength(0);
    expect(await rows(driver, 'SELECT id FROM interviews')).toHaveLength(0);
    // Before wave-1 this left a 'reply:<reportId>' row per report, and the account's
    // own daily counters, behind an account that no longer existed.
    expect(await rows(driver, 'SELECT key FROM rate_limits')).toHaveLength(0);
    expect(await rows(driver, 'SELECT key FROM claims')).toHaveLength(0);
    expect(await rows(driver, 'SELECT id FROM accounts')).toHaveLength(0);
  });

  it('deleting the question a drill repeats leaves the drill readable, with no comparison', async () => {
    const { sim } = setup();
    const a = await user(sim);
    const { interview: source, turn } = await oneQuestion(sim, a);
    await sim.report(a, source.id);
    const { interview: drill } = await drillOf(sim, a, source, turn);
    const drillReport = await sim.report(a, drill.id);

    await sim.deletePermanently(a, source.id);

    // Two families at once: drill says a drill outlives its source, talk-back says
    // the drill's own report is still a report you can rate and answer to.
    expect(await sim.drillComparison(a, drill.id)).toBeNull();
    expect((await sim.view(a, drill.id)).report!.id).toBe(drillReport.id);
    expect((await sim.selfRate(a, drill.id, { turnId: (await sim.view(a, drill.id)).turns[0]!.id, score: 3 })).score).toBe(3);
    await sim.talkBack(a, drill.id, { target: { kind: 'fix', reportId: drillReport.id, index: 0 }, kind: 'disagree' });
  });
});
