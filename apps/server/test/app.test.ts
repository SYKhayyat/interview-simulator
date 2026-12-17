import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '@isim/core';
import { createNodeSimulator } from '@isim/adapters/node';
import { createApp, SHARE_VIEWS_PER_HOUR } from '../src/app.ts';
import { configFromEnv } from '../src/config.ts';

function makeApp(extra: Record<string, string> = {}) {
  const env = { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', AUTH_DEV: '1', TEAM_EMAILS: 'ta@example.edu', ...extra };
  const { sim, repo, strategies } = createNodeSimulator({ env });
  return createApp({ sim, repo, ...configFromEnv(env, strategies) });
}

/** A tiny browser: keeps the session cookie and sends the CSRF header. */
function client(app: ReturnType<typeof makeApp>) {
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown, form?: FormData) => {
    const headers: Record<string, string> = { 'x-requested-with': 'isim' };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.request(path, { method, headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    const set = res.headers.get('set-cookie');
    if (set?.startsWith('isim_session=')) cookie = set.split(';')[0]!;
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, body: type.startsWith('application/json') ? await res.json() as any : await res.text() };
  };
  return { call, signIn: (email: string) => call('POST', '/auth/dev', { email }) };
}

describe('HTTP API', () => {
  it('requires sign-in and the CSRF header', async () => {
    const app = makeApp();
    expect((await app.request('/api/me')).status).toBe(401);
    const c = client(app);
    await c.signIn('s@example.edu');
    expect((await c.call('GET', '/api/me')).status).toBe(200);
    const noHeader = await app.request('/api/notice', { method: 'POST' });
    expect(noHeader.status).toBe(403);
  });

  it('speaks through a GET for <audio src>, signed in only', async () => {
    const app = makeApp({ TTS_PROVIDER: 'mock' });
    expect((await app.request('/api/tts?text=Hello')).status).toBe(401);
    const c = client(app);
    await c.signIn('s@example.edu');
    expect((await c.call('GET', '/api/tts?text=Hello')).status).toBe(200);
    expect((await c.call('GET', '/api/tts?text=')).status).toBe(400);
  });

  it('stops calling the voice provider for an account over its speech allowance', async () => {
    const env = { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', AUTH_DEV: '1' };
    const { sim, repo, strategies } = createNodeSimulator({ env });
    const synthesize = vi.fn(async () => ({ bytes: new Uint8Array([1]), mime: 'audio/mpeg' }));
    const app = createApp({ sim, repo, ...configFromEnv(env, strategies), tts: { id: 'fake', synthesize } as never });
    const c = client(app);
    await c.signIn('s@example.edu');
    const allow = vi.spyOn(sim, 'allowSpeech').mockRejectedValue(new DomainError('rate_limited', 'Enough.'));
    for (let i = 0; i < 3; i++) expect((await c.call('GET', '/api/tts?text=Hi')).status).toBe(429);
    expect(synthesize).toHaveBeenCalledTimes(1);
    allow.mockResolvedValue(undefined); // the next day
    expect((await c.call('GET', '/api/tts?text=Hi')).status).toBe(200);
  });

  it('survives a voice provider that fails before the allowance is written', async () => {
    const env = { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', AUTH_DEV: '1' };
    const { sim, repo, strategies } = createNodeSimulator({ env });
    const tts = { id: 'fake', synthesize: async () => { throw new Error('down'); } };
    const c = client(createApp({ sim, repo, ...configFromEnv(env, strategies), tts: tts as never }));
    await c.signIn('s@example.edu');
    vi.spyOn(sim, 'allowSpeech').mockImplementation(() => new Promise((r) => setTimeout(r, 30)));
    expect((await c.call('GET', '/api/tts?text=Hi')).status).toBe(500); // an unhandled rejection would fail the run
  });

  it('runs an interview over HTTP and returns a report', async () => {
    const c = client(makeApp());
    await c.signIn('s@example.edu');
    expect((await c.call('POST', '/api/interviews', {})).body.error.code).toBe('notice_required');
    await c.call('POST', '/api/notice');
    const started = await c.call('POST', '/api/interviews', { targetRole: 'Data analyst', length: 'short' });
    expect(started.status).toBe(201);
    expect(started.body.cap.remaining).toBe(7);
    const id = started.body.interview.id;
    let turn = started.body.turn;
    while (turn) {
      const f = new FormData();
      f.set('turnId', turn.id);
      f.set('recordingMs', '45000');
      f.set('audio', new Blob(['Um, I led the move to a new database and, like, cut costs by 30 percent.'], { type: 'text/plain' }), 'a.txt');
      const r = await c.call('POST', `/api/interviews/${id}/answer`, undefined, f);
      expect(r.status).toBe(200);
      turn = r.body.next;
    }
    const rep = await c.call('POST', `/api/interviews/${id}/report`, {});
    expect(rep.body.report.fixes).toHaveLength(3);
    expect((await c.call('POST', `/api/interviews/${id}/rating`, { score: 4 })).status).toBe(200);
    const view = await c.call('GET', `/api/interviews/${id}`);
    expect(view.body.rating.score).toBe(4);
    const audio = await c.call('GET', `/api/interviews/${id}/turns/${view.body.turns[0].id}/audio`);
    expect(audio.status).toBe(200);
  });

  it('asks "did you fix that?" from the second report on (idea 1)', async () => {
    const c = client(makeApp());
    await c.signIn('s@example.edu');
    await c.call('POST', '/api/notice');
    const run = async (n: number) => {
      const started = await c.call('POST', '/api/interviews', { targetRole: 'Data analyst', length: 'short' });
      const id = started.body.interview.id;
      let turn = started.body.turn;
      for (let i = 0; i < n; i++) {
        const f = new FormData();
        f.set('turnId', turn.id);
        f.set('recordingMs', '45000');
        f.set('audio', new Blob([`Answer ${i}: I led the move and we shipped a week early.`], { type: 'text/plain' }), 'a.txt');
        turn = (await c.call('POST', `/api/interviews/${id}/answer`, undefined, f)).body.next;
        if (!turn) break;
      }
      if (turn) await c.call('POST', `/api/interviews/${id}/end`);
      return (await c.call('POST', `/api/interviews/${id}/report`, {})).body.report;
    };
    const first = await run(2);
    expect(first.lastTime ?? null).toBeNull();
    const second = await run(2);
    expect(second.lastTime).not.toBeNull();
    expect(second.lastTime.fix).toBe(first.fixes[0].text);
    expect(['yes', 'partly', 'not_yet', 'no_chance']).toContain(second.lastTime.result);
    // The setup page carries the same fix into the next interview, over the light endpoint.
    const summary = await c.call('GET', '/api/history/summary');
    expect(summary.body.topFix).toBe(first.fixes[0].text);
    const topFix = await c.call('GET', '/api/history/topfix');
    expect(topFix.body.topFix).toBe(first.fixes[0].text);
  });

  it('keeps the answer in progress when ending early (idea 5)', async () => {
    const c = client(makeApp());
    await c.signIn('s@example.edu');
    await c.call('POST', '/api/notice');
    const started = await c.call('POST', '/api/interviews', { targetRole: 'Data analyst', length: 'short' });
    const id = started.body.interview.id;
    const answer = async (turn: { id: string }, ending = false) => {
      const f = new FormData();
      f.set('turnId', turn.id);
      f.set('recordingMs', '45000');
      if (ending) f.set('ending', 'true');
      f.set('audio', new Blob(['I led the move to a new database and cut costs by 30 percent.'], { type: 'text/plain' }), 'a.txt');
      return c.call('POST', `/api/interviews/${id}/answer`, undefined, f);
    };
    const first = await answer(started.body.turn);
    expect(first.status).toBe(200);
    expect(first.body.next).not.toBeNull();
    // The second answer is sent on the way out: it is kept, no next question
    // is written, and the interview finishes as ended early.
    const last = await answer(first.body.next, true);
    expect(last.status).toBe(200);
    expect(last.body.next).toBeNull();
    expect(last.body.interview.status).toBe('ended_early');
    const view = await c.call('GET', `/api/interviews/${id}`);
    const answered = view.body.turns.filter((t: { answer: unknown }) => t.answer);
    expect(answered).toHaveLength(2);
    const rep = await c.call('POST', `/api/interviews/${id}/report`, {});
    expect(rep.body.report.answers).toHaveLength(2);
  });

  it('streams the report so far, stores nothing, and offers it in practice only', async () => {
    const c = client(makeApp());
    await c.signIn('s@example.edu');
    await c.call('POST', '/api/notice');
    const started = await c.call('POST', '/api/interviews', { targetRole: 'Data analyst', length: 'short' });
    const id = started.body.interview.id;
    const f = new FormData();
    f.set('turnId', started.body.turn.id);
    f.set('recordingMs', '45000');
    f.set('audio', new Blob(['Um, I led the move to a new database and cut costs by 30 percent.'], { type: 'text/plain' }), 'a.txt');
    await c.call('POST', `/api/interviews/${id}/answer`, undefined, f);

    const stream = await c.call('POST', `/api/interviews/${id}/checkpoint/stream`, {});
    expect(stream.status).toBe(200);
    const text = String(stream.body);
    const at = text.indexOf('event: checkpoint');
    expect(at).toBeGreaterThan(-1);
    const data = JSON.parse(text.slice(at).split('\n').find((l) => l.startsWith('data: '))!.slice(6));
    expect(data.answered).toBe(1);
    expect(data.report.status).toBe('ready');
    expect(data.report.fixes).toHaveLength(3);
    expect(data.turns).toHaveLength(1);

    // Nothing was written down and the interview is still open: the final report
    // is still produced at the end, over every answer.
    const view = await c.call('GET', `/api/interviews/${id}`);
    expect(view.body.interview.status).toBe('in_progress');
    expect(view.body.report).toBeNull();

    // Interview mode has no place to stop in, and the stream says so instead of failing silently.
    const byEar = await c.call('POST', '/api/interviews', { targetRole: 'Data analyst', length: 'short', mode: 'interview' });
    const refused = String((await c.call('POST', `/api/interviews/${byEar.body.interview.id}/checkpoint/stream`, {})).body);
    expect(refused).toContain('event: error');
    expect(refused).toContain('conflict');
  });

  it('maps errors: 404 for others, 403 team for students, 429 over the cap', async () => {
    const app = makeApp();
    const a = client(app), b = client(app), ta = client(app);
    await a.signIn('a@example.edu'); await b.signIn('b@example.edu'); await ta.signIn('ta@example.edu');
    await a.call('POST', '/api/notice');
    const { body } = await a.call('POST', '/api/interviews', {});
    expect((await b.call('GET', `/api/interviews/${body.interview.id}`)).status).toBe(404);
    expect((await a.call('GET', '/api/team/interviews')).status).toBe(403);
    expect((await ta.call('GET', '/api/team/interviews')).body.rows).toHaveLength(1);
    await a.call('POST', '/api/interviews', {}); await a.call('POST', '/api/interviews', {});
    const over = await a.call('POST', '/api/interviews', {});
    expect(over.status).toBe(429);
    expect(over.body.error.details.resetsAt).toBeTruthy();
    const exp = await ta.call('GET', '/api/team/export');
    expect(String(exp.body).trim().split('\n')).toHaveLength(3);
  });

  it('talk-back: the owner scores themselves and objects; nobody else can, and staff can read', async () => {
    const app = makeApp();
    const a = client(app), b = client(app), ta = client(app);
    await a.signIn('a@example.edu'); await b.signIn('b@example.edu'); await ta.signIn('ta@example.edu');
    await a.call('POST', '/api/notice');
    const started = await a.call('POST', '/api/interviews', { length: 'short' });
    const id = started.body.interview.id;
    let turn = started.body.turn;
    while (turn) {
      const f = new FormData();
      f.set('turnId', turn.id);
      f.set('recordingMs', '45000');
      f.set('audio', new Blob(['Um, I led the move to a new database and, like, cut costs by 30 percent.'], { type: 'text/plain' }), 'a.txt');
      turn = (await a.call('POST', `/api/interviews/${id}/answer`, undefined, f)).body.next;
    }
    const report = (await a.call('POST', `/api/interviews/${id}/report`, {})).body.report;
    const turnId = report.answers[0].turnId;

    expect((await a.call('POST', `/api/interviews/${id}/self-rating`, { turnId, score: 4 })).body.grade).toMatchObject({ metric: 'self_score', score: 4 });
    expect((await a.call('POST', `/api/interviews/${id}/self-rating`, { turnId, score: 9 })).status).toBe(400);
    const back = await a.call('POST', `/api/interviews/${id}/talk-back`, {
      target: { kind: 'fix', reportId: report.id, index: 0 }, kind: 'disagree', comment: 'I did give a number.',
    });
    expect(back.status).toBe(200);
    expect(back.body.grade.metric).toBe('disagreement');
    expect(back.body.reply.comment.length).toBeGreaterThan(10);
    const view = await a.call('GET', `/api/interviews/${id}`);
    expect(view.body.feedback.map((g: { metric: string }) => g.metric).sort()).toEqual(['disagreement', 'reply', 'self_score']);

    // Another account is refused, with a 404 that says nothing about the interview.
    expect((await b.call('POST', `/api/interviews/${id}/self-rating`, { turnId, score: 5 })).status).toBe(404);
    expect((await b.call('POST', `/api/interviews/${id}/talk-back`, { target: { kind: 'fix', reportId: report.id, index: 0 }, kind: 'disagree' })).status).toBe(404);
    expect((await b.call('GET', '/api/team/user-feedback')).status).toBe(403);
    // Staff read it; the user's own grades are not the team's average.
    const feedback = await ta.call('GET', '/api/team/user-feedback');
    expect(feedback.body.grades.map((g: { metric: string }) => g.metric).sort()).toEqual(['disagreement', 'reply', 'self_score']);
    expect((await ta.call('GET', '/api/team/summary')).body.averageRating).toBeNull();
  });

  it('dev mode: the password in Target role unlocks testing switches for that session only', async () => {
    const app = makeApp({ DEV_PASSWORD: 'open-sesame' });
    const a = client(app), other = client(app);
    await a.signIn('a@example.edu'); await other.signIn('b@example.edu');
    await a.call('POST', '/api/notice');
    expect((await a.call('GET', '/api/dev')).status).toBe(403);
    expect((await a.call('POST', '/api/dev/unlock', { password: 'nope' })).status).toBe(403);

    // Start with the password as the role: unlocks, starts nothing.
    const unlocked = await a.call('POST', '/api/interviews', { targetRole: ' open-sesame ' });
    expect(unlocked.status).toBe(200);
    expect(unlocked.body.dev.viewAs).toBe('staff');
    expect((await a.call('GET', '/api/interviews')).body.interviews).toHaveLength(0);
    expect((await a.call('GET', '/api/team/interviews')).status).toBe(200);
    expect((await other.call('GET', '/api/dev')).status).toBe(403);

    // Switches: short answers, one main question, no cap.
    await a.call('PUT', '/api/dev', { maxAnswerSec: 20, mainQuestions: 1, viewAs: 'user' });
    const me = (await a.call('GET', '/api/me')).body;
    expect(me.config.maxAnswerMs).toBe(20_000);
    expect(me.config.warnAtMs).toBe(10_000);
    expect(me.cap.exempt).toBe(true);
    expect((await a.call('GET', '/api/team/interviews')).status).toBe(403);
    for (let i = 0; i < 4; i++) expect((await a.call('POST', '/api/interviews', {})).status).toBe(201);
    const info = (await a.call('GET', '/api/dev')).body;
    expect(info.server.envKeys).toContain('DEV_PASSWORD');
    expect(JSON.stringify(info)).not.toContain('open-sesame');

    // A forced interviewer failure runs the real failed path.
    await a.call('PUT', '/api/dev', { fail: 'interviewer' });
    const failed = await a.call('POST', '/api/interviews', {});
    expect(failed.status).toBe(503);
    expect(failed.body.error.code).toBe('ai_unavailable');

    await a.call('POST', '/api/dev/exit');
    expect((await a.call('GET', '/api/me')).body.account.dev).toBeNull();
  });

  it('dev mode: off without DEV_PASSWORD, and locked after 10 wrong guesses', async () => {
    const off = client(makeApp());
    await off.signIn('a@example.edu');
    expect((await off.call('POST', '/api/dev/unlock', { password: '' })).status).toBe(403);

    const c = client(makeApp({ DEV_PASSWORD: '1984' }));
    await c.signIn('a@example.edu');
    for (let i = 0; i < 10; i++) await c.call('POST', '/api/dev/unlock', { password: String(i) });
    expect((await c.call('POST', '/api/dev/unlock', { password: '1984' })).status).toBe(403);
  });

  it('dev mode: a parallel wave of wrong guesses cannot outrun the limit (AUDIT 1.3)', async () => {
    const c = client(makeApp({ DEV_PASSWORD: '1984' }));
    await c.signIn('wave@example.edu');
    const wave = await Promise.all([
      ...Array.from({ length: 40 }, (_, i) => c.call('POST', '/api/dev/unlock', { password: `guess-${i}` })),
      c.call('POST', '/api/dev/unlock', { password: '1984' }),
    ]);
    expect(wave.every((r) => r.status === 403)).toBe(true);
    expect((await c.call('POST', '/api/dev/unlock', { password: '1984' })).status).toBe(403);
  });

  it('malformed bodies are a 400, and every response carries a CSP', async () => {
    const app = makeApp();
    const c = client(app);
    await c.signIn('s@example.edu');
    await c.call('POST', '/api/notice');
    const { body } = await c.call('POST', '/api/interviews', {});
    const cookie = (await app.request('/auth/dev', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":"t@example.edu"}' })).headers.get('set-cookie')!.split(';')[0]!;
    const res = await app.request(`/api/interviews/${body.interview.id}/events`, {
      method: 'POST', headers: { 'x-requested-with': 'isim', 'content-type': 'application/json', cookie }, body: '{not json',
    });
    expect(res.status).toBe(400);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
  });
});

describe('Report links', () => {
  /** Sign in, accept the notice, run a short interview to a report; return the client and id. */
  async function withReport(app: ReturnType<typeof makeApp>, email = 'sam@example.edu') {
    const c = client(app);
    await c.signIn(email);
    await c.call('POST', '/api/notice');
    const started = await c.call('POST', '/api/interviews', { targetRole: 'Data analyst', questions: 3 });
    const id = started.body.interview.id;
    let turn = started.body.turn;
    while (turn) {
      const f = new FormData();
      f.set('turnId', turn.id);
      f.set('recordingMs', '45000');
      f.set('audio', new Blob(['I led the move to a new database and cut costs by 30 percent, and the client renewed the contract.'], { type: 'text/plain' }), 'a.txt');
      const r = await c.call('POST', `/api/interviews/${id}/answer`, undefined, f);
      turn = r.body.next;
    }
    await c.call('POST', `/api/interviews/${id}/report`, {});
    return { c, id };
  }

  it('the owner creates a link; a stranger cannot', async () => {
    const app = makeApp();
    const { c, id } = await withReport(app);
    const share = await c.call('POST', `/api/interviews/${id}/shares`, { days: 7 });
    expect(share.status).toBe(201);
    expect(share.body.url).toMatch(/^\/share\/[A-Za-z0-9_-]{22}$/);
    const stranger = client(app);
    await stranger.signIn('other@example.edu');
    expect((await stranger.call('POST', `/api/interviews/${id}/shares`, {})).status).toBe(404);
  });

  it('lists and revokes the owner’s links', async () => {
    const app = makeApp();
    const { c, id } = await withReport(app);
    const share = await c.call('POST', `/api/interviews/${id}/shares`, {});
    expect((await c.call('GET', `/api/interviews/${id}/shares`)).body.shares).toHaveLength(1);
    expect((await c.call('DELETE', `/api/shares/${share.body.id}`)).status).toBe(200);
    expect((await c.call('GET', `/api/interviews/${id}/shares`)).body.shares[0].active).toBe(false);
  });

  it('serves the shared report publicly with the right headers and only allowed content', async () => {
    const app = makeApp();
    const { c, id } = await withReport(app);
    const share = await c.call('POST', `/api/interviews/${id}/shares`, {});
    const token = share.body.url.slice('/share/'.length);
    const res = await app.request(`/api/share/${token}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('content-security-policy')).toBeTruthy(); // the global headers still apply
    const text = await res.text();
    const { view } = JSON.parse(text);
    expect(view.owner.firstName).toBe('sam');
    expect(view.interview.targetRole).toBe('Data analyst');
    expect(text).not.toContain('sam@example.edu'); // never the email
    expect(text).not.toContain(id); // no interview id
    expect(text).not.toContain('audio/'); // no storage key
    // Everything was ticked, so the recordings play, by turn, with no sign-in.
    const turn = view.turns.find((t: any) => t.answer?.audioKey);
    const audio = await app.request(`/api/share/${token}/turns/${turn.id}/audio`);
    expect(audio.status).toBe(200);
    expect(audio.headers.get('cache-control')).toContain('no-store');
  });

  it('a link without recordings plays none', async () => {
    const app = makeApp();
    const { c, id } = await withReport(app);
    const share = await c.call('POST', `/api/interviews/${id}/shares`, { parts: { recordings: false } });
    const token = share.body.url.slice('/share/'.length);
    const { view } = await (await app.request(`/api/share/${token}`)).json() as any;
    expect(view.parts).toEqual({ scores: true, feedback: true, transcripts: true, recordings: false });
    expect(view.turns.every((t: any) => !t.answer?.audioKey)).toBe(true);
    expect((await app.request(`/api/share/${token}/turns/${view.turns[0].id}/audio`)).status).toBe(404);
  });

  it('wrong and revoked tokens are the same 404', async () => {
    const app = makeApp();
    const { c, id } = await withReport(app);
    const share = await c.call('POST', `/api/interviews/${id}/shares`, {});
    const token = share.body.url.slice('/share/'.length);
    const wrong = await app.request('/api/share/nope123');
    expect(wrong.status).toBe(404);
    await c.call('DELETE', `/api/shares/${share.body.id}`);
    const revoked = await app.request(`/api/share/${token}`);
    expect(revoked.status).toBe(404);
    const body = await wrong.json() as any;
    expect(await revoked.json()).toEqual(body); // a guess learns nothing
    expect(body.error.message).toContain('not valid or has expired');
  });

  it('rate limits the public route per client IP', async () => {
    const app = makeApp();
    const headers = { 'cf-connecting-ip': '203.0.113.7' };
    for (let i = 0; i < SHARE_VIEWS_PER_HOUR; i++) {
      expect((await app.request('/api/share/whatever', { headers })).status).toBe(404); // wrong token, but within the limit
    }
    expect((await app.request('/api/share/whatever', { headers })).status).toBe(429);
  });

  it('only a share link and the sample are public; the management routes need sign-in', async () => {
    const app = makeApp();
    expect((await app.request('/api/interviews/x/shares')).status).toBe(401);
    expect((await app.request('/api/interviews/x/shares', { method: 'POST', headers: { 'x-requested-with': 'isim' } })).status).toBe(401);
    expect((await app.request('/api/share/bad')).status).toBe(404); // public: 404 on a bad token, not 401
    expect((await app.request('/api/sample')).status).toBe(404); // no sample set
  });

  it('shows the configured interview as the sample, whole', async () => {
    const env = { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', AUTH_DEV: '1' };
    const { sim, repo, strategies } = createNodeSimulator({ env });
    const plain = createApp({ sim, repo, ...configFromEnv(env, strategies) });
    const { id } = await withReport(plain);
    const app = createApp({ sim, repo, ...configFromEnv({ ...env, SAMPLE_INTERVIEW_ID: id }, strategies) });
    const res = await app.request('/api/sample');
    expect(res.status).toBe(200);
    const { view } = await res.json() as any;
    expect(view.parts).toEqual({ scores: true, feedback: true, transcripts: true, recordings: true });
    const turn = view.turns.find((t: any) => t.answer?.audioKey);
    expect((await app.request(`/api/sample/turns/${turn.id}/audio`)).status).toBe(200);
  });

  it('Cloudflare runs the worker for share links, so it can add their headers', () => {
    const config = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
    expect(config).toMatch(/run_worker_first = .*"\/share\/\*"/);
    expect(config).toMatch(/SAMPLE_INTERVIEW_ID = "/);
  });
});
