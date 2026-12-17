import { describe, expect, it } from 'vitest';
import { type Account, ALL_SHARE_PARTS, DomainError, hashShareToken, OLD_LINK_PARTS, SHARE_DAYS_DEFAULT, SHARE_DAYS_MAX } from '@isim/core';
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

const tokenOf = (share: { url: string }) => share.url.slice('/share/'.length);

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
    const share = await sim.sharing.createShare(owner, id, 7);
    expect(share.url).toMatch(/^\/share\/[A-Za-z0-9_-]{22}$/);
    expect(share.active).toBe(true);
    const rows = JSON.stringify(await driver.all('SELECT * FROM report_shares'));
    expect(rows).toContain(await hashShareToken(tokenOf(share))); // the hash is there
    expect(rows).not.toContain(tokenOf(share)); // the token itself is not
  });

  it('only the owner can create a link, and the lifetime is clamped to 1..30 days', async () => {
    const { sim, clock } = setup();
    const owner = await user(sim, 'sam@example.edu');
    const stranger = await user(sim, 'other@example.edu');
    const id = await interviewWithReport(sim, owner);
    expect(await errCode(sim.sharing.createShare(stranger, id))).toBe('not_found');
    // Default 7 days.
    const def = await sim.sharing.createShare(owner, id);
    expect(Date.parse(def.expiresAt) - clock.now().getTime()).toBe(SHARE_DAYS_DEFAULT * 86_400_000);
    // Over the max is clamped to 30; under 1 is clamped to 1.
    const max = await sim.sharing.createShare(owner, id, 999);
    expect(Date.parse(max.expiresAt) - clock.now().getTime()).toBe(SHARE_DAYS_MAX * 86_400_000);
    const min = await sim.sharing.createShare(owner, id, 0);
    expect(Date.parse(min.expiresAt) - clock.now().getTime()).toBe(86_400_000);
  });

  it('lists the owner’s links and lets only the owner revoke one', async () => {
    const { sim } = setup();
    const owner = await user(sim, 'sam@example.edu');
    const stranger = await user(sim, 'other@example.edu');
    const id = await interviewWithReport(sim, owner);
    const share = await sim.sharing.createShare(owner, id);
    expect((await sim.sharing.listShares(owner, id)).map((s) => s.id)).toContain(share.id);
    expect(await errCode(sim.sharing.listShares(stranger, id))).toBe('not_found');
    expect(await errCode(sim.sharing.revokeShare(stranger, share.id))).toBe('not_found');
    await sim.sharing.revokeShare(owner, share.id);
    expect((await sim.sharing.listShares(owner, id))[0]!.active).toBe(false);
  });
});

describe('shareable reports — the public read', () => {
  it('shows the first name and what the owner chose, and nothing that points back', async () => {
    const { sim } = setup();
    const owner = await user(sim, 'sam@example.edu');
    const id = await interviewWithReport(sim, owner);
    const share = await sim.sharing.createShare(owner, id);
    const shared = await sim.sharing.sharedView(tokenOf(share));
    expect(shared.owner).toEqual({ firstName: 'sam' });
    expect(shared.parts).toEqual(ALL_SHARE_PARTS);
    expect(shared.interview.targetRole).toBe('Data analyst');
    expect(shared.report?.answers.length).toBeGreaterThan(0);
    expect(shared.turns.some((t) => t.answer?.transcript)).toBe(true);
    const flat = JSON.stringify(shared);
    for (const banned of ['example.edu', owner.id, id, share.id, '"cost', 'grade']) expect(flat).not.toContain(banned);
  });

  it('keeps the parts the owner picked, and an old link without any shows scores and feedback only', async () => {
    const { sim, driver } = setup();
    const owner = await user(sim, 'sam@example.edu');
    const id = await interviewWithReport(sim, owner);
    const share = await sim.sharing.createShare(owner, id, 7, { scores: true, feedback: false, transcripts: false, recordings: false });
    const listed = (await sim.sharing.listShares(owner, id)).find((s) => s.id === share.id)!;
    expect(listed.parts).toEqual({ scores: true, feedback: false, transcripts: false, recordings: false });
    const v = await sim.sharing.sharedView(tokenOf(share));
    expect(v.turns.every((t) => !t.answer || t.answer.transcript === '')).toBe(true);
    expect(v.report!.fixes).toEqual([]);
    expect(await errCode(sim.sharing.sharedAudio(tokenOf(share), v.turns[0]!.id))).toBe('not_found');

    await driver.run('UPDATE report_shares SET parts = NULL', []);
    const old = await sim.sharing.sharedView(tokenOf(share));
    expect(old.parts).toEqual(OLD_LINK_PARTS);
  });

  it('the sample is an interview shown whole, and goes when it is hidden', async () => {
    const { sim } = setup();
    const owner = await user(sim, 'sam@example.edu');
    const id = await interviewWithReport(sim, owner);
    const v = await sim.sharing.sampleView(id);
    expect(v.parts).toEqual(ALL_SHARE_PARTS);
    expect(v.report).not.toBeNull();
    expect(await errCode(sim.sharing.sampleView('nope'))).toBe('not_found');
    await sim.delete(owner, id);
    expect(await errCode(sim.sharing.sampleView(id))).toBe('not_found');
  });

  it('wrong, expired and revoked links give the same not-found', async () => {
    const { sim, clock } = setup();
    const owner = await user(sim, 'sam@example.edu');
    const id = await interviewWithReport(sim, owner);
    const share = await sim.sharing.createShare(owner, id);
    const wrong = await errMsg(sim.sharing.sharedView('not-a-real-token'));
    await sim.sharing.revokeShare(owner, share.id);
    const revoked = await errMsg(sim.sharing.sharedView(tokenOf(share)));
    expect(revoked).toBe(wrong);
    // Expired: a second link, advanced past its expiry.
    clock.advance(8 * 86_400_000);
    const other = await sim.sharing.createShare(owner, id, 1);
    clock.advance(2 * 86_400_000);
    const expired = await errMsg(sim.sharing.sharedView(tokenOf(other)));
    expect(expired).toBe(wrong);
    expect(await errCode(sim.sharing.sharedView('x'))).toBe('not_found');
  });

  it('hiding or deleting the interview, or erasing the account, kills the link', async () => {
    // Hidden.
    {
      const { sim } = setup();
      const owner = await user(sim, 'sam@example.edu');
      const id = await interviewWithReport(sim, owner);
      const share = await sim.sharing.createShare(owner, id);
      await sim.delete(owner, id); // hide from history
      expect(await errCode(sim.sharing.sharedView(tokenOf(share)))).toBe('not_found');
    }
    // Deleted for good.
    {
      const { sim } = setup();
      const owner = await user(sim, 'sam@example.edu');
      const id = await interviewWithReport(sim, owner);
      const share = await sim.sharing.createShare(owner, id);
      await sim.deletePermanently(owner, id);
      expect(await errCode(sim.sharing.sharedView(tokenOf(share)))).toBe('not_found');
    }
    // Account erased.
    {
      const { sim, driver } = setup();
      const owner = await user(sim, 'sam@example.edu');
      const id = await interviewWithReport(sim, owner);
      const share = await sim.sharing.createShare(owner, id);
      await sim.erase(owner);
      expect(await errCode(sim.sharing.sharedView(tokenOf(share)))).toBe('not_found');
      expect((await driver.all('SELECT * FROM report_shares'))).toHaveLength(0);
    }
  });
});
