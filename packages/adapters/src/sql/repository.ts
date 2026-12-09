// One repository for any SQLite-dialect database. Drivers adapt D1,
// node:sqlite, bun:sqlite, libSQL/Turso… to the two methods below.
import type {
  Account, AiCall, DevSettings, Grade, Interview, InterviewFilter, Report, Repository, TraceEvent, Turn,
} from '@isim/core';

export type SqlValue = string | number | null;

export interface SqlDriver {
  all<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  run(sql: string, params?: SqlValue[]): Promise<void>;
}

type Row = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
const json = <T>(v: unknown): T => JSON.parse(String(v)) as T;

const toAccount = (r: Row): Account => ({
  id: String(r.id), subject: String(r.subject), email: String(r.email), name: String(r.name),
  role: r.role as Account['role'], createdAt: String(r.created_at), noticeAcceptedAt: s(r.notice_accepted_at),
});

const toInterview = (r: Row): Interview => ({
  id: String(r.id), ownerId: String(r.owner_id), targetRole: s(r.target_role), length: r.length as Interview['length'],
  status: r.status as Interview['status'], startedAt: String(r.started_at), endedAt: s(r.ended_at),
  lastActivityAt: String(r.last_activity_at), deletedByUser: Number(r.deleted_by_user) === 1,
  failureReason: s(r.failure_reason), strategies: json(r.strategies),
});

const toTurn = (r: Row): Turn => ({
  id: String(r.id), interviewId: String(r.interview_id), index: Number(r.idx), kind: r.kind as Turn['kind'],
  mainIndex: Number(r.main_index), prompt: String(r.prompt), askedAt: String(r.asked_at),
  answer: r.answer ? json(r.answer) : null,
});

const toGrade = (r: Row): Grade => ({
  id: String(r.id), interviewId: String(r.interview_id), reportId: s(r.report_id), source: r.source as Grade['source'],
  author: String(r.author), metric: String(r.metric), target: json(r.target),
  score: r.score === null || r.score === undefined ? null : Number(r.score), label: s(r.label), comment: s(r.comment),
  createdAt: String(r.created_at),
});

const toAiCall = (r: Row): AiCall => ({
  id: String(r.id), interviewId: s(r.interview_id), step: r.step as AiCall['step'], provider: String(r.provider),
  model: String(r.model), promptVersion: s(r.prompt_version), input: String(r.input), output: String(r.output),
  ms: Number(r.ms), costUsd: r.cost_usd === null || r.cost_usd === undefined ? null : Number(r.cost_usd),
  error: s(r.error), createdAt: String(r.created_at),
});

export class SqlRepository implements Repository {
  constructor(private readonly db: SqlDriver) {}

  async getAccount(id: string) {
    const [r] = await this.db.all('SELECT * FROM accounts WHERE id = ?', [id]);
    return r ? toAccount(r) : null;
  }
  async getAccountBySubject(subject: string) {
    const [r] = await this.db.all('SELECT * FROM accounts WHERE subject = ?', [subject]);
    return r ? toAccount(r) : null;
  }
  async upsertAccount(a: Account) {
    await this.db.run(
      `INSERT INTO accounts (id, subject, email, name, role, created_at, notice_accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET email = excluded.email, name = excluded.name, role = excluded.role, notice_accepted_at = excluded.notice_accepted_at`,
      [a.id, a.subject, a.email, a.name, a.role, a.createdAt, a.noticeAcceptedAt],
    );
  }
  async listAccounts() {
    return (await this.db.all('SELECT * FROM accounts ORDER BY created_at')).map(toAccount);
  }

  async createSession(token: string, accountId: string, expiresAt: string) {
    await this.db.run('INSERT INTO sessions (token, account_id, expires_at) VALUES (?, ?, ?)', [token, accountId, expiresAt]);
  }
  async getSession(token: string) {
    const [r] = await this.db.all('SELECT account_id, expires_at FROM sessions WHERE token = ?', [token]);
    return r ? { accountId: String(r.account_id), expiresAt: String(r.expires_at) } : null;
  }
  async deleteSession(token: string) {
    await this.db.run('DELETE FROM sessions WHERE token = ?', [token]);
    await this.db.run('DELETE FROM dev_sessions WHERE token = ?', [token]);
  }
  async getDevSession(token: string) {
    const [r] = await this.db.all('SELECT settings, failures FROM dev_sessions WHERE token = ?', [token]);
    return { settings: r?.settings ? json<DevSettings>(r.settings) : null, failures: Number(r?.failures ?? 0) };
  }
  async setDevSettings(token: string, settings: DevSettings | null) {
    await this.db.run(
      `INSERT INTO dev_sessions (token, settings) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET settings = excluded.settings`,
      [token, settings ? JSON.stringify(settings) : null],
    );
  }
  async addDevFailure(token: string) {
    await this.db.run(
      `INSERT INTO dev_sessions (token, failures) VALUES (?, 1) ON CONFLICT(token) DO UPDATE SET failures = failures + 1`, [token],
    );
    return (await this.getDevSession(token)).failures;
  }

  async saveInterview(i: Interview) {
    await this.db.run(
      `INSERT INTO interviews (id, owner_id, target_role, length, status, started_at, ended_at, last_activity_at, deleted_by_user, failure_reason, strategies)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET target_role = excluded.target_role, status = excluded.status, ended_at = excluded.ended_at,
         last_activity_at = excluded.last_activity_at, deleted_by_user = excluded.deleted_by_user, failure_reason = excluded.failure_reason,
         strategies = excluded.strategies`,
      [i.id, i.ownerId, i.targetRole, i.length, i.status, i.startedAt, i.endedAt, i.lastActivityAt, i.deletedByUser ? 1 : 0, i.failureReason, JSON.stringify(i.strategies)],
    );
  }
  async getInterview(id: string) {
    const [r] = await this.db.all('SELECT * FROM interviews WHERE id = ?', [id]);
    return r ? toInterview(r) : null;
  }
  async listInterviews(f: InterviewFilter) {
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (f.ownerId) { where.push('owner_id = ?'); params.push(f.ownerId); }
    if (!f.includeDeleted) where.push('deleted_by_user = 0');
    const sql = `SELECT * FROM interviews ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY started_at DESC LIMIT ?`;
    params.push(f.limit ?? 1000);
    return (await this.db.all(sql, params)).map(toInterview);
  }
  async countStartedSince(ownerId: string, sinceIso: string) {
    const [r] = await this.db.all(
      "SELECT COUNT(*) AS n FROM interviews WHERE owner_id = ? AND started_at >= ? AND status != 'failed'",
      [ownerId, sinceIso],
    );
    return Number(r?.n ?? 0);
  }

  async saveTurn(t: Turn) {
    await this.db.run(
      `INSERT INTO turns (id, interview_id, idx, kind, main_index, prompt, asked_at, answer) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET prompt = excluded.prompt, answer = excluded.answer`,
      [t.id, t.interviewId, t.index, t.kind, t.mainIndex, t.prompt, t.askedAt, t.answer ? JSON.stringify(t.answer) : null],
    );
  }
  async listTurns(interviewId: string) {
    return (await this.db.all('SELECT * FROM turns WHERE interview_id = ? ORDER BY idx', [interviewId])).map(toTurn);
  }

  async saveReport(r: Report) {
    await this.db.run(
      `INSERT INTO reports (id, interview_id, created_at, status, body) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET status = excluded.status, body = excluded.body`,
      [r.id, r.interviewId, r.createdAt, r.status, JSON.stringify(r)],
    );
  }
  async listReports(interviewId: string) {
    return (await this.db.all('SELECT body FROM reports WHERE interview_id = ? ORDER BY created_at', [interviewId])).map((r) => json<Report>(r.body));
  }

  async saveGrade(g: Grade) {
    await this.db.run(
      `INSERT INTO grades (id, interview_id, report_id, source, author, metric, target, score, label, comment, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET score = excluded.score, label = excluded.label, comment = excluded.comment, created_at = excluded.created_at`,
      [g.id, g.interviewId, g.reportId, g.source, g.author, g.metric, JSON.stringify(g.target), g.score, g.label, g.comment, g.createdAt],
    );
  }
  async listGrades(interviewId: string) {
    return (await this.db.all('SELECT * FROM grades WHERE interview_id = ? ORDER BY created_at, rowid', [interviewId])).map(toGrade);
  }

  async saveAiCall(c: AiCall) {
    await this.db.run(
      `INSERT INTO ai_calls (id, interview_id, step, provider, model, prompt_version, input, output, ms, cost_usd, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [c.id, c.interviewId, c.step, c.provider, c.model, c.promptVersion, c.input, c.output, c.ms, c.costUsd, c.error, c.createdAt],
    );
  }
  async listAiCalls(interviewId: string) {
    return (await this.db.all('SELECT * FROM ai_calls WHERE interview_id = ? ORDER BY created_at, rowid', [interviewId])).map(toAiCall);
  }
  async aiCostByInterview() {
    const rows = await this.db.all('SELECT interview_id, SUM(COALESCE(cost_usd, 0)) AS cost FROM ai_calls WHERE interview_id IS NOT NULL GROUP BY interview_id');
    return new Map(rows.map((r) => [String(r.interview_id), Number(r.cost)]));
  }

  async saveEvent(e: TraceEvent) {
    await this.db.run('INSERT INTO events (id, interview_id, at, type, turn_id, data) VALUES (?, ?, ?, ?, ?, ?)', [e.id, e.interviewId, e.at, e.type, e.turnId, JSON.stringify(e.data)]);
  }
  async listEvents(interviewId: string) {
    return (await this.db.all('SELECT * FROM events WHERE interview_id = ? ORDER BY at, rowid', [interviewId])).map((r) => ({
      id: String(r.id), interviewId: String(r.interview_id), at: String(r.at), type: String(r.type), turnId: s(r.turn_id), data: json<Record<string, unknown>>(r.data),
    }));
  }
}
