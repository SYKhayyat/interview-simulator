// One repository for any SQLite-dialect database. Drivers adapt D1,
// node:sqlite, bun:sqlite, libSQL/Turso… to the three methods below.
//
// Every write that races is one conditional statement whose changed-row count
// is the answer (docs/AUDIT.md §1): the write is the check.
import type {
  Account, AiCall, Answer, Assignment, CapGuard, Cohort, DevSettings, EvalRun, FinishInterview, Grade, Interview, InterviewFilter, Report, ReportShare, Repository,
  TraceEvent, TraceParts, Turn,
} from '@isim/core';

export type SqlValue = string | number | null;
export interface SqlStatement { sql: string; params?: SqlValue[] }

export interface SqlDriver {
  all<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  /** Runs one statement and reports how many rows it inserted, updated or deleted. */
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  /** Runs the statements in one transaction and one round trip. */
  batch(statements: SqlStatement[]): Promise<void>;
}

/** Bound parameters per IN (…) list; D1 allows 100 per statement. */
const CHUNK = 90;
const chunks = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK));
const marks = (n: number) => Array(n).fill('?').join(', ');

type Row = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
const json = <T>(v: unknown): T => JSON.parse(String(v)) as T;

const toAccount = (r: Row): Account => ({
  id: String(r.id), subject: String(r.subject), email: String(r.email), name: String(r.name),
  role: r.role as Account['role'], createdAt: String(r.created_at), noticeAcceptedAt: s(r.notice_accepted_at),
});

const toInterview = (r: Row): Interview => ({
  id: String(r.id), ownerId: String(r.owner_id), targetRole: s(r.target_role),
  mode: r.mode as Interview['mode'], questions: Number(r.questions),
  status: r.status as Interview['status'], startedAt: String(r.started_at), endedAt: s(r.ended_at),
  lastActivityAt: String(r.last_activity_at), deletedByUser: Number(r.deleted_by_user) === 1,
  failureReason: s(r.failure_reason), strategies: json(r.strategies), assignmentId: s(r.assignment_id),
});

const toTurn = (r: Row): Turn => ({
  id: String(r.id), interviewId: String(r.interview_id), index: Number(r.idx), kind: r.kind as Turn['kind'],
  mainIndex: Number(r.main_index), prompt: String(r.prompt), askedAt: String(r.asked_at),
  answer: r.answer ? json(r.answer) : null,
});

const toEvalRun = (r: Row): EvalRun => ({
  ...json<EvalRun>(r.body),
  notes: String(r.notes ?? ''),
  review: r.review ? json(r.review) : null,
  judge: r.judge ? json(r.judge) : null,
});

const toGrade = (r: Row): Grade => ({
  id: String(r.id), interviewId: String(r.interview_id), reportId: s(r.report_id), source: r.source as Grade['source'],
  author: String(r.author), metric: String(r.metric), target: json(r.target),
  score: r.score === null || r.score === undefined ? null : Number(r.score), label: s(r.label), comment: s(r.comment),
  createdAt: String(r.created_at),
});

const toEvent = (r: Row): TraceEvent => ({
  id: String(r.id), interviewId: String(r.interview_id), at: String(r.at), type: String(r.type), turnId: s(r.turn_id),
  data: json<Record<string, unknown>>(r.data),
});

const toCohort = (r: Row): Cohort => ({
  id: String(r.id), instructorId: String(r.instructor_id), name: String(r.name),
  joinCode: String(r.join_code), createdAt: String(r.created_at),
});

const toAssignment = (r: Row): Assignment => ({
  id: String(r.id), cohortId: String(r.cohort_id), instructorId: String(r.instructor_id),
  targetRole: s(r.target_role), mode: r.mode as Assignment['mode'], questions: Number(r.questions),
  dueAt: s(r.due_at), createdAt: String(r.created_at),
});

const toShare = (r: Row): ReportShare => ({
  id: String(r.id), interviewId: String(r.interview_id), ownerId: String(r.owner_id),
  tokenHash: String(r.token_hash), createdAt: String(r.created_at), expiresAt: String(r.expires_at),
  revokedAt: s(r.revoked_at),
});

// assignment_id is appended last (drill also appends columns; whoever merges later recounts the marks).
const INTERVIEW_COLUMNS = 'id, owner_id, target_role, mode, questions, length, status, started_at, ended_at, last_activity_at, deleted_by_user, failure_reason, strategies, assignment_id';
const interviewValues = (i: Interview): SqlValue[] => [
  i.id, i.ownerId, i.targetRole, i.mode, i.questions, 'custom', i.status, i.startedAt, i.endedAt, i.lastActivityAt, i.deletedByUser ? 1 : 0, i.failureReason, JSON.stringify(i.strategies), i.assignmentId,
];
/** A day's total carried over from interviews deleted for good (see deleteInterview). Params: key, day start. */
const CARRIED = 'COALESCE((SELECT count FROM rate_limits WHERE key = ? AND window_start >= ?), 0)';

/** Main questions interview `i` got to. */
const ASKED = "(SELECT COUNT(*) FROM turns t WHERE t.interview_id = i.id AND t.kind = 'question')";
const gradeStatement = (g: Grade): SqlStatement => ({
  sql: `INSERT INTO grades (id, interview_id, report_id, source, author, metric, target, score, label, comment, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET score = excluded.score, label = excluded.label, comment = excluded.comment, created_at = excluded.created_at`,
  params: [g.id, g.interviewId, g.reportId, g.source, g.author, g.metric, JSON.stringify(g.target), g.score, g.label, g.comment, g.createdAt],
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
    await this.db.batch([
      { sql: 'DELETE FROM sessions WHERE token = ?', params: [token] },
      { sql: 'DELETE FROM dev_sessions WHERE token = ?', params: [token] },
    ]);
  }
  async getDevSettings(token: string) {
    const [r] = await this.db.all('SELECT settings FROM dev_sessions WHERE token = ?', [token]);
    return r?.settings ? json<DevSettings>(r.settings) : null;
  }
  async setDevSettings(token: string, settings: DevSettings | null) {
    await this.db.run(
      `INSERT INTO dev_sessions (token, settings) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET settings = excluded.settings`,
      [token, settings ? JSON.stringify(settings) : null],
    );
  }
  async purgeExpired(nowIso: string, olderThanIso: string, retentionBeforeIso: string) {
    await this.db.batch([
      { sql: 'DELETE FROM sessions WHERE expires_at < ?', params: [nowIso] },
      { sql: 'DELETE FROM dev_sessions WHERE token NOT IN (SELECT token FROM sessions)' },
      { sql: "DELETE FROM rate_limits WHERE window_start != '' AND window_start < ?", params: [olderThanIso] },
      { sql: 'DELETE FROM claims WHERE at < ?', params: [olderThanIso] },
      // Retention (AUDIT-REFRESH §2): old logs and events age out; the empty-window
      // per-interview event counters go with the interview they belonged to.
      { sql: 'DELETE FROM ai_calls WHERE created_at < ?', params: [retentionBeforeIso] },
      { sql: 'DELETE FROM events WHERE at < ?', params: [retentionBeforeIso] },
      { sql: "DELETE FROM rate_limits WHERE key LIKE 'events:%' AND substr(key, 8) NOT IN (SELECT id FROM interviews)" },
    ]);
  }

  async createInterview(i: Interview, cap: CapGuard | null) {
    if (!cap) {
      await this.db.run(`INSERT INTO interviews (${INTERVIEW_COLUMNS}) VALUES (${marks(14)})`, interviewValues(i));
      return true;
    }
    // Count and insert in one statement, so parallel starts cannot all see room.
    // One in progress counts whole, however idle: it can still be resumed.
    // Same window as questionsUsed (AUDIT-REFRESH §7): an idle in-progress interview
    // counts only the questions it actually asked, so the UI's `remaining` matches.
    const { changes } = await this.db.run(
      `INSERT INTO interviews (${INTERVIEW_COLUMNS}) SELECT ${marks(14)}
       WHERE (SELECT COALESCE(SUM(CASE WHEN i.status = 'in_progress' AND i.last_activity_at > ? THEN i.questions ELSE ${ASKED} END), 0)
              FROM interviews i WHERE i.owner_id = ? AND i.started_at >= ? AND i.status != 'failed')
             + ${CARRIED} + ? <= ?`,
      [...interviewValues(i), cap.activeSinceIso, i.ownerId, cap.sinceIso, `deleted:${i.ownerId}`, cap.sinceIso, i.questions, cap.limit],
    );
    return changes === 1;
  }
  async finishInterview(id: string, f: FinishInterview, ifLastActivityAt?: string) {
    const { changes } = await this.db.run(
      `UPDATE interviews SET status = ?, ended_at = ?, last_activity_at = COALESCE(?, last_activity_at), failure_reason = COALESCE(?, failure_reason)
       WHERE id = ? AND status = 'in_progress'${ifLastActivityAt === undefined ? '' : ' AND last_activity_at = ?'}`,
      [f.status, f.endedAt, f.lastActivityAt ?? null, f.failureReason ?? null, id, ...(ifLastActivityAt === undefined ? [] : [ifLastActivityAt])],
    );
    return changes === 1;
  }
  async setStrategies(id: string, strategies: Interview['strategies']) {
    await this.db.run('UPDATE interviews SET strategies = ? WHERE id = ?', [JSON.stringify(strategies), id]);
  }
  async touchInterview(id: string, at: string) {
    await this.db.run("UPDATE interviews SET last_activity_at = ? WHERE id = ? AND status = 'in_progress'", [at, id]);
  }
  async hideInterview(id: string, endedAt: string) {
    await this.db.run(
      `UPDATE interviews SET deleted_by_user = 1,
         ended_at = CASE WHEN status = 'in_progress' THEN ? ELSE ended_at END,
         status = CASE WHEN status = 'in_progress' THEN 'ended_early' ELSE status END
       WHERE id = ?`,
      [endedAt, id],
    );
  }
  async restoreInterview(id: string) {
    await this.db.run('UPDATE interviews SET deleted_by_user = 0 WHERE id = ?', [id]);
  }
  async getInterview(id: string) {
    const [r] = await this.db.all('SELECT * FROM interviews WHERE id = ?', [id]);
    return r ? toInterview(r) : null;
  }
  private interviewWhere(f: InterviewFilter): { where: string[]; params: SqlValue[] } {
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (f.ownerId) { where.push('owner_id = ?'); params.push(f.ownerId); }
    if (!f.includeDeleted) where.push('deleted_by_user = 0');
    return { where, params };
  }
  async listInterviews(f: InterviewFilter) {
    const { where, params } = this.interviewWhere(f);
    // id breaks ties so paging by offset is stable when two rows share a timestamp.
    const sql = `SELECT * FROM interviews ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?`;
    params.push(f.limit ?? 1000, f.offset ?? 0);
    return (await this.db.all(sql, params)).map(toInterview);
  }
  async countInterviews(f: InterviewFilter) {
    const { where, params } = this.interviewWhere(f);
    const sql = `SELECT COUNT(*) AS n FROM interviews ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const [r] = await this.db.all(sql, params);
    return Number(r?.n ?? 0);
  }
  async questionsUsed(ownerId: string, sinceIso: string, activeSinceIso: string) {
    const [r] = await this.db.all(
      `SELECT COALESCE(SUM(${ASKED}), 0) AS used,
              COALESCE(SUM(CASE WHEN i.status = 'in_progress' AND i.last_activity_at > ? THEN MAX(i.questions - ${ASKED}, 0) ELSE 0 END), 0) AS held
       FROM interviews i WHERE i.owner_id = ? AND i.started_at >= ? AND i.status != 'failed'`,
      [activeSinceIso, ownerId, sinceIso],
    );
    const [c] = await this.db.all(`SELECT ${CARRIED} AS n`, [`deleted:${ownerId}`, sinceIso]);
    return { used: Number(r?.used ?? 0) + Number(c?.n ?? 0), held: Number(r?.held ?? 0) };
  }

  async addTurn(t: Turn) {
    const { changes } = await this.db.run(
      `INSERT INTO turns (id, interview_id, idx, kind, main_index, prompt, asked_at, answer) SELECT ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM interviews WHERE id = ? AND status = 'in_progress')
       ON CONFLICT DO NOTHING`,
      [t.id, t.interviewId, t.index, t.kind, t.mainIndex, t.prompt, t.askedAt, t.answer ? JSON.stringify(t.answer) : null, t.interviewId],
    );
    return changes === 1;
  }
  async answerTurn(turnId: string, answer: Answer) {
    const { changes } = await this.db.run('UPDATE turns SET answer = ? WHERE id = ? AND answer IS NULL', [JSON.stringify(answer), turnId]);
    return changes === 1;
  }
  async updateAnswer(turnId: string, answer: Answer) {
    const { changes } = await this.db.run('UPDATE turns SET answer = ? WHERE id = ? AND answer IS NOT NULL', [JSON.stringify(answer), turnId]);
    return changes === 1;
  }
  async turnsAndReports(ids: string[]) {
    const out = new Map<string, { turns: Turn[]; reports: Report[] }>(ids.map((id) => [id, { turns: [], reports: [] }]));
    await Promise.all(chunks(ids).map(async (part) => {
      const [turns, reports] = await Promise.all([
        this.db.all(`SELECT * FROM turns WHERE interview_id IN (${marks(part.length)}) ORDER BY idx`, part),
        this.db.all(`SELECT interview_id, body FROM reports WHERE interview_id IN (${marks(part.length)}) ORDER BY created_at`, part),
      ]);
      for (const r of turns) out.get(String(r.interview_id))!.turns.push(toTurn(r));
      for (const r of reports) out.get(String(r.interview_id))!.reports.push(json<Report>(r.body));
    }));
    return out;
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
    const st = gradeStatement(g);
    await this.db.run(st.sql, st.params);
  }
  async saveGrades(gs: Grade[]) {
    await this.db.batch(gs.map(gradeStatement));
  }
  async latestRatings() {
    const rows = await this.db.all(
      "SELECT interview_id, score FROM grades WHERE metric = 'usefulness' AND source = 'user' AND score IS NOT NULL ORDER BY created_at, rowid",
    );
    return new Map(rows.map((r) => [String(r.interview_id), Number(r.score)]));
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
    // Eval reruns are the team's spending, not the interview's.
    const rows = await this.db.all("SELECT interview_id, SUM(cost_usd) AS cost FROM ai_calls WHERE interview_id IS NOT NULL AND step != 'eval' AND cost_usd IS NOT NULL GROUP BY interview_id");
    return new Map(rows.map((r) => [String(r.interview_id), Number(r.cost)]));
  }

  async saveEvent(e: TraceEvent) {
    await this.db.run('INSERT INTO events (id, interview_id, at, type, turn_id, data) VALUES (?, ?, ?, ?, ?, ?)', [e.id, e.interviewId, e.at, e.type, e.turnId, JSON.stringify(e.data)]);
  }
  async listEvents(interviewId: string) {
    return (await this.db.all('SELECT * FROM events WHERE interview_id = ? ORDER BY at, rowid', [interviewId])).map(toEvent);
  }

  async traceParts(ids: string[]) {
    const out = new Map<string, TraceParts>(ids.map((id) => [id, { turns: [], reports: [], grades: [], aiCalls: [], events: [] }]));
    await Promise.all(chunks(ids).map(async (part) => {
      const q = (sql: string) => this.db.all(sql.replace('(?)', `(${marks(part.length)})`), part);
      const [turns, reports, grades, aiCalls, events] = await Promise.all([
        q('SELECT * FROM turns WHERE interview_id IN (?) ORDER BY idx'),
        q('SELECT interview_id, body FROM reports WHERE interview_id IN (?) ORDER BY created_at'),
        q('SELECT * FROM grades WHERE interview_id IN (?) ORDER BY created_at, rowid'),
        q('SELECT * FROM ai_calls WHERE interview_id IN (?) ORDER BY created_at, rowid'),
        q('SELECT * FROM events WHERE interview_id IN (?) ORDER BY at, rowid'),
      ]);
      const into = <T>(rows: Row[], key: keyof TraceParts, map: (r: Row) => T) => {
        for (const r of rows) (out.get(String(r.interview_id))![key] as T[]).push(map(r));
      };
      into(turns, 'turns', toTurn);
      into(reports, 'reports', (r) => json<Report>(r.body));
      into(grades, 'grades', toGrade);
      into(aiCalls, 'aiCalls', toAiCall);
      into(events, 'events', toEvent);
    }));
    return out;
  }

  async claim(key: string, owner: string, atIso: string, staleBeforeIso: string) {
    const { changes } = await this.db.run(
      `INSERT INTO claims (key, owner, at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET owner = excluded.owner, at = excluded.at WHERE claims.at < ?`,
      [key, owner, atIso, staleBeforeIso],
    );
    return changes === 1;
  }
  async release(key: string, owner: string) {
    await this.db.run('DELETE FROM claims WHERE key = ? AND owner = ?', [key, owner]);
  }

  async hit(key: string, limit: number, windowStart: string) {
    // SET expressions read the old row, so both CASEs see the old window.
    const { changes } = await this.db.run(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start < excluded.window_start THEN 1 ELSE rate_limits.count + 1 END,
         window_start = MAX(rate_limits.window_start, excluded.window_start)
       WHERE rate_limits.window_start < excluded.window_start OR rate_limits.count < ?`,
      [key, windowStart, limit],
    );
    return changes === 1;
  }
  async refund(key: string) {
    await this.db.run('UPDATE rate_limits SET count = count - 1 WHERE key = ? AND count > 0', [key]);
  }
  async resetHits(key: string) {
    await this.db.run('DELETE FROM rate_limits WHERE key = ?', [key]);
  }

  async deleteInterview(id: string, daySinceIso: string) {
    // The daily limits are counted from the rows about to go, so today's share is
    // carried over first; otherwise delete-and-restart would reset them.
    const carry = (prefix: string, amount: string, where: string, params: SqlValue[]) => ({
      sql: `INSERT INTO rate_limits (key, window_start, count)
            SELECT '${prefix}:' || owner_id, ?, ${amount} FROM interviews WHERE id = ?${where}
            ON CONFLICT(key) DO UPDATE SET
              count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + excluded.count ELSE excluded.count END,
              window_start = excluded.window_start`,
      params,
    });
    await this.db.batch([
      carry('deleted', "(SELECT COUNT(*) FROM turns WHERE interview_id = ? AND kind = 'question')",
        " AND started_at >= ? AND status != 'failed'", [daySinceIso, id, id, daySinceIso]),
      carry('spent', "(SELECT CAST(ROUND(COALESCE(SUM(cost_usd), 0) * 1000000) AS INTEGER) FROM ai_calls WHERE interview_id = ? AND created_at >= ? AND step != 'eval')",
        '', [daySinceIso, id, daySinceIso, id]),
      ...['turns', 'reports', 'grades', 'ai_calls', 'events', 'eval_runs', 'report_shares', 'report_reviews'].map((t) => ({ sql: `DELETE FROM ${t} WHERE interview_id = ?`, params: [id] })),
      { sql: 'DELETE FROM rate_limits WHERE key = ?', params: [`events:${id}`] },
      { sql: 'DELETE FROM interviews WHERE id = ?', params: [id] },
    ]);
  }

  async purgeOwner(ownerId: string) {
    await this.db.batch([
      { sql: 'DELETE FROM turns WHERE interview_id IN (SELECT id FROM interviews WHERE owner_id = ?)', params: [ownerId] },
      { sql: 'DELETE FROM reports WHERE interview_id IN (SELECT id FROM interviews WHERE owner_id = ?)', params: [ownerId] },
      { sql: 'DELETE FROM grades WHERE interview_id IN (SELECT id FROM interviews WHERE owner_id = ?)', params: [ownerId] },
      { sql: 'DELETE FROM ai_calls WHERE interview_id IN (SELECT id FROM interviews WHERE owner_id = ?)', params: [ownerId] },
      { sql: 'DELETE FROM events WHERE interview_id IN (SELECT id FROM interviews WHERE owner_id = ?)', params: [ownerId] },
    { sql: 'DELETE FROM eval_runs WHERE interview_id IN (SELECT id FROM interviews WHERE owner_id = ?)', params: [ownerId] },
    // Share links and review marks die with the account's interviews (and the account's own marks).
    { sql: 'DELETE FROM report_shares WHERE interview_id IN (SELECT id FROM interviews WHERE owner_id = ?) OR owner_id = ?', params: [ownerId, ownerId] },
    { sql: 'DELETE FROM report_reviews WHERE interview_id IN (SELECT id FROM interviews WHERE owner_id = ?) OR reviewer_id = ?', params: [ownerId, ownerId] },
    // The account's cohort memberships, and everything about cohorts it teaches.
    { sql: 'DELETE FROM cohort_members WHERE account_id = ? OR cohort_id IN (SELECT id FROM cohorts WHERE instructor_id = ?)', params: [ownerId, ownerId] },
    { sql: 'DELETE FROM assignments WHERE instructor_id = ? OR cohort_id IN (SELECT id FROM cohorts WHERE instructor_id = ?)', params: [ownerId, ownerId] },
    { sql: 'DELETE FROM cohorts WHERE instructor_id = ?', params: [ownerId] },
    // Event counters are keyed 'events:<interviewId>'; clear them before the interviews are gone.
    { sql: "DELETE FROM rate_limits WHERE key IN (SELECT 'events:' || id FROM interviews WHERE owner_id = ?)", params: [ownerId] },
      { sql: 'DELETE FROM rate_limits WHERE key IN (?, ?)', params: [`deleted:${ownerId}`, `spent:${ownerId}`] },
      { sql: 'DELETE FROM interviews WHERE owner_id = ?', params: [ownerId] },
      { sql: 'DELETE FROM sessions WHERE account_id = ?', params: [ownerId] },
      { sql: 'DELETE FROM dev_sessions WHERE token NOT IN (SELECT token FROM sessions)' },
      { sql: 'DELETE FROM accounts WHERE id = ?', params: [ownerId] },
    ]);
  }
  async costTodayByOwner(ownerId: string, sinceIso: string) {
    const [r] = await this.db.all(
      `SELECT COALESCE(SUM(a.cost_usd), 0) AS cost FROM ai_calls a JOIN interviews i ON i.id = a.interview_id
       WHERE i.owner_id = ? AND a.created_at >= ? AND a.step != 'eval'`,
      [ownerId, sinceIso],
    );
    // 'spent:' holds, in millionths of a dollar, today's cost of interviews since deleted for good.
    const [c] = await this.db.all(`SELECT ${CARRIED} AS n`, [`spent:${ownerId}`, sinceIso]);
    return Number(r?.cost ?? 0) + Number(c?.n ?? 0) / 1e6;
  }

  async saveEvalRun(r: EvalRun) {
    const { notes, review, judge, ...body } = r;
    await this.db.run(
      `INSERT INTO eval_runs (id, interview_id, kind, commit_sha, created_at, body, notes, review, judge) VALUES (${marks(9)})
       ON CONFLICT(id) DO UPDATE SET body = excluded.body`,
      [r.id, r.interviewId, r.kind, r.commit, r.createdAt, JSON.stringify(body), notes, review ? JSON.stringify(review) : null, judge ? JSON.stringify(judge) : null],
    );
  }
  async getEvalRun(id: string) {
    const [r] = await this.db.all('SELECT * FROM eval_runs WHERE id = ?', [id]);
    return r ? toEvalRun(r) : null;
  }
  async listEvalRuns(interviewIds: string[]) {
    const out: EvalRun[] = [];
    for (const part of chunks(interviewIds)) {
      out.push(...(await this.db.all(`SELECT * FROM eval_runs WHERE interview_id IN (${marks(part.length)})`, part)).map(toEvalRun));
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async updateEvalRun(id: string, patch: Partial<Pick<EvalRun, 'notes' | 'review' | 'judge'>>) {
    const sets: string[] = [];
    const params: SqlValue[] = [];
    if (patch.notes !== undefined) { sets.push('notes = ?'); params.push(patch.notes); }
    if (patch.review !== undefined) { sets.push('review = ?'); params.push(patch.review ? JSON.stringify(patch.review) : null); }
    if (patch.judge !== undefined) { sets.push('judge = ?'); params.push(patch.judge ? JSON.stringify(patch.judge) : null); }
    if (sets.length === 0) return;
    await this.db.run(`UPDATE eval_runs SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  }

  // ---- Instructor: cohorts, members, assignments, share links, review marks ----

  async createCohort(c: Cohort) {
    await this.db.run(
      'INSERT INTO cohorts (id, instructor_id, name, join_code, created_at) VALUES (?, ?, ?, ?, ?)',
      [c.id, c.instructorId, c.name, c.joinCode, c.createdAt],
    );
  }
  async getCohort(id: string) {
    const [r] = await this.db.all('SELECT * FROM cohorts WHERE id = ?', [id]);
    return r ? toCohort(r) : null;
  }
  async getCohortByJoinCode(code: string) {
    const [r] = await this.db.all('SELECT * FROM cohorts WHERE join_code = ?', [code]);
    return r ? toCohort(r) : null;
  }
  async listCohortsByInstructor(instructorId: string) {
    return (await this.db.all('SELECT * FROM cohorts WHERE instructor_id = ? ORDER BY created_at', [instructorId])).map(toCohort);
  }
  async listCohortsByMember(accountId: string) {
    return (await this.db.all(
      'SELECT c.* FROM cohorts c JOIN cohort_members m ON m.cohort_id = c.id WHERE m.account_id = ? ORDER BY c.created_at',
      [accountId],
    )).map(toCohort);
  }
  async addCohortMember(cohortId: string, accountId: string, joinedAt: string) {
    await this.db.run(
      'INSERT INTO cohort_members (cohort_id, account_id, joined_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      [cohortId, accountId, joinedAt],
    );
  }
  async isCohortMember(cohortId: string, accountId: string) {
    const [r] = await this.db.all('SELECT 1 AS x FROM cohort_members WHERE cohort_id = ? AND account_id = ?', [cohortId, accountId]);
    return !!r;
  }
  async listCohortMemberAccounts(cohortId: string) {
    return (await this.db.all(
      'SELECT a.* FROM accounts a JOIN cohort_members m ON m.account_id = a.id WHERE m.cohort_id = ? ORDER BY a.name',
      [cohortId],
    )).map(toAccount);
  }
  async countCohortMembers(cohortId: string) {
    const [r] = await this.db.all('SELECT COUNT(*) AS n FROM cohort_members WHERE cohort_id = ?', [cohortId]);
    return Number(r?.n ?? 0);
  }

  async createAssignment(a: Assignment) {
    await this.db.run(
      'INSERT INTO assignments (id, cohort_id, instructor_id, target_role, mode, questions, due_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [a.id, a.cohortId, a.instructorId, a.targetRole, a.mode, a.questions, a.dueAt, a.createdAt],
    );
  }
  async getAssignment(id: string) {
    const [r] = await this.db.all('SELECT * FROM assignments WHERE id = ?', [id]);
    return r ? toAssignment(r) : null;
  }
  async listAssignmentsByCohort(cohortId: string) {
    return (await this.db.all('SELECT * FROM assignments WHERE cohort_id = ? ORDER BY created_at', [cohortId])).map(toAssignment);
  }
  async countAssignments(cohortId: string) {
    const [r] = await this.db.all('SELECT COUNT(*) AS n FROM assignments WHERE cohort_id = ?', [cohortId]);
    return Number(r?.n ?? 0);
  }
  async listInterviewsByAssignments(assignmentIds: string[]) {
    if (!assignmentIds.length) return [];
    const out: Interview[] = [];
    for (const part of chunks(assignmentIds)) {
      out.push(...(await this.db.all(`SELECT * FROM interviews WHERE assignment_id IN (${marks(part.length)})`, part)).map(toInterview));
    }
    return out;
  }

  async createShare(sh: ReportShare) {
    await this.db.run(
      'INSERT INTO report_shares (id, interview_id, owner_id, token_hash, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [sh.id, sh.interviewId, sh.ownerId, sh.tokenHash, sh.createdAt, sh.expiresAt, sh.revokedAt],
    );
  }
  async getShareByTokenHash(hash: string) {
    const [r] = await this.db.all('SELECT * FROM report_shares WHERE token_hash = ?', [hash]);
    return r ? toShare(r) : null;
  }
  async listSharesByOwner(ownerId: string) {
    return (await this.db.all('SELECT * FROM report_shares WHERE owner_id = ? ORDER BY created_at DESC', [ownerId])).map(toShare);
  }
  async revokeShare(id: string, ownerId: string, at: string) {
    const { changes } = await this.db.run(
      'UPDATE report_shares SET revoked_at = ? WHERE id = ? AND owner_id = ? AND revoked_at IS NULL',
      [at, id, ownerId],
    );
    return changes === 1;
  }

  async saveReview(interviewId: string, reviewerId: string, at: string) {
    await this.db.run(
      'INSERT INTO report_reviews (interview_id, reviewer_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      [interviewId, reviewerId, at],
    );
  }
  async deleteReview(interviewId: string, reviewerId: string) {
    await this.db.run('DELETE FROM report_reviews WHERE interview_id = ? AND reviewer_id = ?', [interviewId, reviewerId]);
  }
  async listReviewedInterviewIds() {
    const rows = await this.db.all('SELECT DISTINCT interview_id FROM report_reviews');
    return new Set(rows.map((r) => String(r.interview_id)));
  }
}
