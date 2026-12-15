// Where question types, formats and drills meet: each was built on its own branch.
import { describe, expect, it } from 'vitest';
import { DomainError, type Account, type Interview, type Turn } from '@isim/core';
import { createNodeSimulator } from '../src/node.ts';

const ANSWER = 'Last spring the Robotics app missed a deadline. I set up daily check-ins, split the backlog and we shipped two days later.';
const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof DomainError ? e.code : String(e); } };

async function setup() {
  // A team account has no daily limit.
  const ctx = createNodeSimulator({ env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', TEAM_EMAILS: 'ta@example.edu' } });
  const a = await ctx.sim.acceptNotice(await ctx.sim.signIn({ subject: 's', email: 'ta@example.edu', name: 'ta' }));
  return { ...ctx, a };
}

async function finish(ctx: Awaited<ReturnType<typeof setup>>, a: Account, interview: Interview, turn: Turn): Promise<Turn[]> {
  for (let next: Turn | null = turn; next;) next = (await ctx.sim.answer(a, interview.id, { turnId: next.id, text: ANSWER, recordingMs: 60_000 })).next;
  return ctx.repo.listTurns(interview.id);
}

describe('Question types, formats and drills together', () => {
  it('asks a one-way interview its mix of kinds, with no follow-ups and no closing turn', async () => {
    const ctx = await setup();
    const { interview, turn } = await ctx.sim.start(ctx.a, { questions: 5, format: 'one_way' });
    const turns = await finish(ctx, ctx.a, interview, turn);
    expect(turns.map((t) => t.kind)).toEqual(Array(5).fill('question'));
    expect(turns.map((t) => t.type)).toEqual(expect.arrayContaining(['opener', 'motivation', 'behavioral', 'situational']));
    expect((await ctx.sim.view(ctx.a, interview.id)).interview.status).not.toBe('in_progress');
  });

  it('refuses the closing turn as a kind in a one-way interview, and stores the kinds it accepts', async () => {
    const { sim, repo, a } = await setup();
    expect(await code(sim.start(a, { questions: 5, format: 'one_way', mix: ['behavioral', 'closing'] }))).toBe('invalid');
    const { interview } = await sim.start(a, { questions: 5, format: 'one_way', mix: ['behavioral', 'opener'] });
    expect(await repo.getInterview(interview.id)).toMatchObject({ format: 'one_way', mix: ['opener', 'behavioral'] });
  });

  it('keeps the kind of question in a drill, and will not drill the candidate\'s own questions', async () => {
    const ctx = await setup();
    const { interview, turn } = await ctx.sim.start(ctx.a, { questions: 3 });
    const turns = await finish(ctx, ctx.a, interview, turn);
    expect(turns[0]!.type).toBe('opener');
    const closing = turns.find((t) => t.kind === 'closing')!;
    expect(await code(ctx.sim.start(ctx.a, { drillOf: { interviewId: interview.id, turnId: closing.id } }))).toBe('invalid');
    const drill = await ctx.sim.start(ctx.a, { drillOf: { interviewId: interview.id, turnId: turns[0]!.id } });
    expect(drill.turn).toMatchObject({ type: 'opener', prompt: turns[0]!.prompt });
    expect(await finish(ctx, ctx.a, drill.interview, drill.turn)).toHaveLength(1);
  });
});
