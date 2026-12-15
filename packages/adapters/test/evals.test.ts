import { describe, expect, it, vi } from 'vitest';
import { type Account, boardQuality, DomainError, packPitch, type PitchFrame } from '@isim/core';
import { createNodeSimulator } from '../src/node.ts';

const ANSWER = 'So, um, last spring our team missed a deadline on the Robotics app. I, like, set up daily check-ins and split the backlog. We shipped two days later and the client renewed the contract for 20,000 dollars.';
// MockStt reads a text/* "recording" as its own transcript.
const recording = (text = ANSWER) => ({ bytes: new TextEncoder().encode(text), mime: 'text/plain' });

function setup(env: Record<string, string> = {}) {
  return createNodeSimulator({
    env: {
      LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', ADMIN_EMAILS: 'admin@example.edu', TEAM_EMAILS: 'ta@example.edu',
      GIT_COMMIT: 'abc1234', GIT_DIRTY: '1', ...env,
    },
  });
}

type Sim = ReturnType<typeof setup>['sim'];

async function user(sim: Sim, email: string): Promise<Account> {
  const a = await sim.signIn({ subject: `sub-${email}`, email, name: email.split('@')[0]! });
  // The server sets admin on each request; tests do it the same way.
  return { ...(await sim.acceptNotice(a)), admin: sim.isAdminEmail(email) };
}

async function interview(sim: Sim, a: Account) {
  let { interview, turn } = await sim.start(a, { targetRole: 'Software intern', length: 'short' });
  let next: typeof turn | null = turn;
  while (next) {
    const r = await sim.answer(a, interview.id, { turnId: next.id, audio: recording(), recordingMs: 60_000 });
    next = r.next; interview = r.interview;
  }
  await sim.report(a, interview.id);
  return interview;
}

const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof DomainError ? e.code : String(e); } };

describe('Evals', () => {
  it('is for admins only', async () => {
    const { sim } = setup();
    const ta = await user(sim, 'ta@example.edu');
    const i = await interview(sim, ta);
    expect(await code(sim.evals.board(ta))).toBe('forbidden');
    expect(await code(sim.evals.rerun(ta, i.id, ['transcript']))).toBe('forbidden');
  });

  it('shows the report the user saw as a row, with the commit it ran on', async () => {
    const { sim } = setup();
    const admin = await user(sim, 'admin@example.edu');
    const i = await interview(sim, admin);
    const board = await sim.evals.board(admin);
    expect(board.interviews).toHaveLength(1);
    expect(board.interviews[0]!.turns.map((t) => t.label)).toEqual(board.interviews[0]!.turns.map((_, k) => `A${k + 1}`));
    expect(board.runs).toHaveLength(1);
    const orig = board.runs[0]!;
    expect(orig).toMatchObject({ kind: 'original', interviewId: i.id, commit: 'abc1234', dirty: true, status: 'ready' });
    expect(orig.packet!.answers).toHaveLength(board.interviews[0]!.turns.length);
    expect(board.setup).toMatchObject({ build: { commit: 'abc1234', dirty: true } });
  });

  it('reruns with each analyzer: one new row each, judged, same interview id', async () => {
    const { sim, repo } = setup();
    const admin = await user(sim, 'admin@example.edu');
    const i = await interview(sim, admin);
    const runs = await sim.evals.rerun(admin, i.id, ['transcript', 'audio']);
    expect(runs.map((r) => r.kind).sort()).toEqual(['audio', 'transcript']);
    for (const r of runs) {
      expect(r).toMatchObject({ interviewId: i.id, status: 'ready', commit: 'abc1234', createdBy: 'admin@example.edu' });
      expect(r.report!.answers.length).toBe(r.packet!.answers.length);
      expect(r.judge!.score).toBe(3);
      expect(r.judge!.answers).toHaveLength(r.packet!.answers.length);
      expect(r.warnings).toEqual([]);
    }
    const audio = runs.find((r) => r.kind === 'audio')!;
    expect(audio.analyzer).toMatch(/^audio:/);
    expect(audio.packet!.answers.every((a) => a.audio)).toBe(true);
    expect(audio.report!.answers.every((a) => a.delivery)).toBe(true);
    const text = runs.find((r) => r.kind === 'transcript')!;
    expect(text.report!.answers.some((a) => a.delivery)).toBe(false);

    const board = await sim.evals.board(admin);
    expect(board.runs.map((r) => r.kind)).toEqual(['original', ...runs.map((r) => r.kind)]);
    // Eval calls do not count toward the interview's cost.
    const before = (await repo.aiCostByInterview()).get(i.id);
    await sim.evals.rerun(admin, i.id, ['transcript']);
    expect((await repo.aiCostByInterview()).get(i.id)).toEqual(before);
  });

  it('keeps notes and human scores; grading the original stores it once', async () => {
    const { sim } = setup();
    const admin = await user(sim, 'admin@example.edu');
    await interview(sim, admin);
    const orig = (await sim.evals.board(admin)).runs[0]!;
    const turnId = orig.packet!.answers[0]!.turnId;
    await sim.evals.update(admin, orig.id, { notes: 'A2 note is generic.' });
    const scored = await sim.evals.update(admin, orig.id, { review: { overall: 4, answers: { [turnId]: 2 } } });
    expect(scored.review).toMatchObject({ overall: 4, answers: { [turnId]: 2 }, by: 'admin@example.edu' });
    const judged = await sim.evals.judge(admin, orig.id);
    expect(judged.judge!.interviewer.score).toBe(4);

    const runs = (await sim.evals.board(admin)).runs;
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ id: orig.id, notes: 'A2 note is generic.', review: { overall: 4 }, judge: { score: 3 } });

    expect(await code(sim.evals.update(admin, orig.id, { review: { overall: 6, answers: {} } }))).toBe('invalid');
    expect(await code(sim.evals.update(admin, orig.id, { review: { overall: 3, answers: { nope: 3 } } }))).toBe('invalid');
  });

  it('recommends an analyzer only from the same 3 or more interviews, and pages the board', async () => {
    const { sim } = setup();
    const admin = await user(sim, 'admin@example.edu');
    const ids: string[] = [];
    for (let k = 0; k < 3; k++) ids.push((await interview(sim, admin)).id);
    const rate = async (id: string) => {
      for (const r of await sim.evals.rerun(admin, id, ['transcript', 'audio'])) {
        await sim.evals.update(admin, r.id, { review: { overall: r.kind === 'audio' ? 5 : 2, answers: {} } });
      }
    };
    await rate(ids[0]!);
    await rate(ids[1]!);
    const pick = async () => boardQuality(await sim.evals.board(admin)).recommended;
    expect(await pick()).toBeNull();
    await rate(ids[2]!);
    expect(await pick()).toEqual({ analyzer: expect.any(String), by: 'human', interviews: 3 });

    const first = await sim.evals.board(admin, { limit: 2 });
    expect(first).toMatchObject({ nextOffset: 2 });
    const rest = await sim.evals.board(admin, { limit: 2, offset: first.nextOffset! });
    expect(rest.nextOffset).toBeNull();
    expect([...first.interviews, ...rest.interviews].map((i) => i.interview.id).sort()).toEqual([...ids].sort());
  });

  it('says so when no audio analyzer is set up', async () => {
    // The Anthropic settings make vocabulary extraction call out; keep the test offline.
    vi.stubGlobal('fetch', async () => new Response('offline', { status: 401 }));
    const { sim } = setup({ LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'x', INTERVIEWER: 'scripted', ANALYZER: 'rules' });
    const admin = await user(sim, 'admin@example.edu');
    const i = await interview(sim, admin);
    expect(await code(sim.evals.rerun(admin, i.id, ['audio']))).toBe('invalid');
    vi.unstubAllGlobals();
  });

  it("lists students' interviews too", async () => {
    const { sim } = setup();
    const admin = await user(sim, 'admin@example.edu');
    const student = await user(sim, 'student@example.edu');
    await interview(sim, student);
    expect((await sim.evals.board(admin)).interviews).toHaveLength(1);
  });
});

describe('Numbers worked out from a recording', () => {
  it('stores the pitch of a recorded answer once and works out prosody from it', async () => {
    const { sim, repo } = setup();
    const a = await user(sim, 'student@example.edu');
    const { interview: i, turn } = await sim.start(a, { targetRole: 'Software intern', length: 'short' });
    await sim.answer(a, i.id, { turnId: turn.id, audio: recording(), recordingMs: 60_000 });
    // 20 s of voice rising from 110 to 220 Hz.
    const frames: PitchFrame[] = Array.from({ length: 1000 }, (_, k) => ({ ms: k * 20, hz: 110 + (110 * k) / 1000 }));
    await sim.addAnswerNumbers(a, i.id, turn.id, { pitch: packPitch(frames) });
    const stored = (await repo.listTurns(i.id)).find((t) => t.id === turn.id)!.answer!;
    expect(stored.pitch!.hz).toHaveLength(1000);
    expect(stored.prosody!.pitchRange).toBeGreaterThan(2);
    expect(await code(sim.addAnswerNumbers(a, i.id, turn.id, { pitch: { stepMs: 5, hz: [1] } }))).toBe('invalid');
    const other = await user(sim, 'other@example.edu');
    expect(await code(sim.addAnswerNumbers(other, i.id, turn.id, { pitch: packPitch(frames) }))).not.toBe('ok');
  });

  it('takes the lost-audio spans on the same request, once, after the answer is stored', async () => {
    const { sim, repo } = setup();
    const a = await user(sim, 'student@example.edu');
    const { interview: i, turn } = await sim.start(a, { targetRole: 'Software intern', length: 'short' });
    const answer = await sim.answer(a, i.id, { turnId: turn.id, audio: recording(), recordingMs: 60_000 });
    expect(answer.answered.answer!.lostAudio).toBeUndefined();
    await sim.addAnswerNumbers(a, i.id, turn.id, { lostAudio: [{ startMs: 900, endMs: 4400 }] });
    const turns = await repo.listTurns(i.id);
    expect(turns.find((t) => t.id === turn.id)!.answer!.lostAudio).toEqual([{ startMs: 900, endMs: 4400 }]);
    // A second report of different spans does not overwrite the first.
    await sim.addAnswerNumbers(a, i.id, turn.id, { lostAudio: [{ startMs: 0, endMs: 9000 }] });
    expect((await repo.listTurns(i.id)).find((t) => t.id === turn.id)!.answer!.lostAudio).toEqual([{ startMs: 900, endMs: 4400 }]);
  });
});
