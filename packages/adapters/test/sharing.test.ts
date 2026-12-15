import { describe, expect, it } from 'vitest';
import { type Account, DomainError, hashShareToken, SHARE_DAYS_DEFAULT, SHARE_DAYS_MAX } from '@isim/core';
import { createNodeSimulator } from '../src/node.ts';

class TestClock {
  t = new Date('2026-12-10T15:00:00Z');
  now() { return new Date(this.t); }
  advance(ms: number) { this.t = new Date(this.t.getTime() + ms); }
}

const ANSWER = 'So, um, last spring our team missed a deadline. I set up daily check-ins and we shipped two days later, and the client renewed for 20,000 dollars.';

function setup(env: Record<string, string> = {}) {
  const clock = new TestClock();
  const ctx = createNodeSimulator({ env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', ...env }, clock });
  return { ...ctx, clock };
}
type Ctx = ReturnType<typeof setup>;

async function user(sim: Ctx['sim'], email: string): Promise<Account> {
  const a = await sim.signIn({ subject: `sub-${email}`, email, name: email.split('@')[0]! });
  return sim.acceptNotice(a);
}

const errCode = async (p: Promise<unknown>): Promise<string> => {
  try { await p; return 'ok'; } catch (e) { return e instanceof DomainError ? e.code : String(e); }
};
const errMsg = async (p: Promise<unknown>): Promise<string> => {
  try { await p; return 'ok'; } catch (e) { return e instanceof DomainError ? e.message : String(e); }
};

/** A finished interview with a ready report, so a share has something to show. */
async function interviewWithReport(sim: Ctx['sim'], a: Account): Promise<string> {
  const started = await sim.start(a, { questions: 3, targetRole: 'Data analyst' });
  let interview = started.interview;
  let turn: typeof started.turn | null = started.turn;
  while (turn) {
    const r = await sim.answer(a, interview.id, { turnId: turn.id, text: ANSWER, recordingMs: 60_000 });
    turn = r.next; interview = r.interview;
  }
  await sim.report(a, interview.id);
  return interview.id;
}

describe('shareable reports — creation', () => {
  it('the owner creates a link; the token is shown once and only its hash is stored', async () => {
    const { sim, driver } = setup();
    const owner = await user(sim, 'sam@example.edu');
    const id = await interviewWithReport(sim, owner);
    const share = await sim.instructor.createShare(owner, id, 7);
    expect(share.token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(share.url).toBe(`/share/${share.token}`);
    expect(share.active).toBe(true);
    const rows = JSON.stringify(await driver.all('SELECT * FROM report_shares'));
    expect(rows).toContain(await hashShareToken(share.token)); // the hash is there
    expect(rows).not.toContain(share.token); // the token itself is not
  });

  it('only the owner can create a link, and the lifetime is clamped to 1..30 days', async () => {
    const { sim, clock } = setup();
    const owner = await user(sim, 'sam@example.edu');
    const stranger = await user(sim, 'other@example.edu');
    const id = await interviewWithReport(sim, owner);
    expect(await errCode(sim.instructor.createShare(stranger, id))).toBe('not_found');
    // Default 7 days.
    const def = await sim.instructor.createShare(owner, id);
    expect(Date.parse(def.expiresAt) - clock.now().getTime()).toBe(SHARE_DAYS_DEFAULT * 86_400_000);
    // Over the max is clamped to 30; under 1 is clamped to 1.
    const max = await sim.instructor.createShare(owner, id, 999);
    expect(Date.parse(max.expiresAt) - clock.now().getTime()).toBe(SHARE_DAYS_MAX * 86_400_000);
    const min = await sim.instructor.createShare(owner, id, 0);
    expect(Date.parse(min.expiresAt) - clock.now().getTime()).toBe(86_400_000);
  });

  it('lists the owner’s links and lets only the owner revoke one', async () => {
    const { sim } = setup();
    const owner = await user(sim, 'sam@example.edu');
    const stranger = await user(sim, 'other@example.edu');
    const id = await interviewWithReport(sim, owner);
    const share = await sim.instructor.createShare(owner, id);
    expect((await sim.instructor.listShares(owner)).map((s) => s.id)).toContain(share.id);
    expect(await errCode(sim.instructor.revokeShare(stranger, share.id))).toBe('not_found');
    await sim.instructor.revokeShare(owner, share.id);
    expect((await sim.instructor.listShares(owner))[0]!.active).toBe(false);
  });
});

describe('shareable reports — the public read', () => {
  it('shows the first name and role and the report, and nothing else', async () => {
    const { sim } = setup();
    const owner = await user(sim, 'sam@example.edu');
    const id = await interviewWithReport(sim, owner);
    const share = await sim.instructor.createShare(owner, id);
    const shared = await sim.instructor.sharedReport(share.token);
    expect(shared.owner).toEqual({ firstName: 'sam', role: 'Data analyst' });
    expect(shared.report?.answers.length).toBeGreaterThan(0);
    const flat = JSON.stringify(shared);
    for (const banned of ['email', 'example.edu', 'audio', 'ownerId', 'interviewId', 'turnId', 'strategies', 'cost', 'grade']) {
      expect(flat).not.toContain(banned);
    }
  });

  it('wrong, expired and revoked links give the same not-found', async () => {
    const { sim, clock } = setup();
    const owner = await user(sim, 'sam@example.edu');
    const id = await interviewWithReport(sim, owner);
    const share = await sim.instructor.createShare(owner, id);
    const wrong = await errMsg(sim.instructor.sharedReport('not-a-real-token'));
    await sim.instructor.revokeShare(owner, share.id);
    const revoked = await errMsg(sim.instructor.sharedReport(share.token));
    expect(revoked).toBe(wrong);
    // Expired: a second link, advanced past its expiry.
    clock.advance(8 * 86_400_000);
    const other = await sim.instructor.createShare(owner, id, 1);
    clock.advance(2 * 86_400_000);
    const expired = await errMsg(sim.instructor.sharedReport(other.token));
    expect(expired).toBe(wrong);
    expect(await errCode(sim.instructor.sharedReport('x'))).toBe('not_found');
  });

  it('hiding or deleting the interview, or erasing the account, kills the link', async () => {
    // Hidden.
    {
      const { sim } = setup();
      const owner = await user(sim, 'sam@example.edu');
      const id = await interviewWithReport(sim, owner);
      const share = await sim.instructor.createShare(owner, id);
      await sim.delete(owner, id); // hide from history
      expect(await errCode(sim.instructor.sharedReport(share.token))).toBe('not_found');
    }
    // Deleted for good.
    {
      const { sim } = setup();
      const owner = await user(sim, 'sam@example.edu');
      const id = await interviewWithReport(sim, owner);
      const share = await sim.instructor.createShare(owner, id);
      await sim.deletePermanently(owner, id);
      expect(await errCode(sim.instructor.sharedReport(share.token))).toBe('not_found');
    }
    // Account erased.
    {
      const { sim, driver } = setup();
      const owner = await user(sim, 'sam@example.edu');
      const id = await interviewWithReport(sim, owner);
      const share = await sim.instructor.createShare(owner, id);
      await sim.erase(owner);
      expect(await errCode(sim.instructor.sharedReport(share.token))).toBe('not_found');
      expect((await driver.all('SELECT * FROM report_shares'))).toHaveLength(0);
    }
  });
});