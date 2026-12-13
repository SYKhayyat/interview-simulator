// The eval screen's use cases. One row = one analysis of one interview: the
// report the user saw ("original") or a rerun. A rerun sends the saved
// recordings through today's pipeline again (transcriber, measures, packet,
// analyzer) and never touches the user's own report. Admins only.
import { isAdmin } from './access.ts';
import { withTimeout } from './decorators.ts';
import { DomainError, errorMessage } from './errors.ts';
import { latestReport } from './latest.ts';
import { quoteAppearsIn, timingFromWords } from './measures.ts';
import { answerIds, buildPacket } from './packet.ts';
import type { AnalyzerStrategy, BlobStore, Clock, IdGenerator, JudgeStrategy, Repository, RolePolicy, SttStrategy } from './ports.ts';
import { prosodyOf } from './prosody.ts';
import type { Account, EvalKind, EvalReview, EvalRun, Interview, Report, Turn } from './types.ts';

/**
 * The audio analyzer sends large recordings through Gemini's Files API, so
 * Gemini sets no real cap; this one keeps a rerun inside a Worker's 128 MB of
 * memory (about four hours of browser-recorded Opus).
 */
export const MAX_AUDIO_BYTES = 60 * 1024 * 1024;

/** Time to allow for an analysis: `baseMs` covers about eight answers, longer interviews get more. */
export const reportTimeout = (baseMs: number, answers: number) => Math.round(baseMs * Math.max(1, answers / 8));

export interface BuildInfo {
  commit: string | null;
  dirty: boolean;
}

export interface EvalDeps {
  repo: Repository;
  blobs: BlobStore;
  clock: Clock;
  ids: IdGenerator;
  roles: RolePolicy;
  /** Already logged. */
  stt?: SttStrategy;
  analyzers: { transcript?: AnalyzerStrategy; audio?: AnalyzerStrategy };
  judge?: JudgeStrategy;
  build: BuildInfo;
  aiTimeoutMs: number;
  reportTimeoutMs: number;
  settle(i: Interview): Interview;
  /** Counts one use of a daily allowance; throws when it is used up. */
  limit(key: string, perDay: number, what: string): Promise<void>;
}

export interface EvalInterview {
  interview: Interview;
  owner: { id: string; email: string; name: string; role: Account['role'] };
  /** Answered turns, in order: the row's columns. */
  turns: { id: string; label: string; kind: Turn['kind']; mainIndex: number; prompt: string }[];
}

export interface EvalBoard {
  interviews: EvalInterview[];
  /** Oldest first, originals included. */
  runs: EvalRun[];
  /** What a rerun would use now. */
  setup: { build: BuildInfo; transcript: string | null; audio: string | null; judge: string | null; stt: string | null };
  /** Where the next (older) page of interviews starts; null = there are no more. */
  nextOffset: number | null;
}

export type RerunKind = Exclude<EvalKind, 'original'>;

const ORIGINAL = 'orig:';
const originalId = (interviewId: string, reportId: string) => `${ORIGINAL}${interviewId}:${reportId}`;
const answered = (turns: Turn[]) => turns.filter((t) => t.answer);
const label = (s: SttStrategy | undefined) => (s ? `${s.provider}/${s.model}` : null);

export class Evals {
  constructor(private readonly d: EvalDeps) {}

  private now(): string {
    return this.d.clock.now().toISOString();
  }

  private require(account: Account): void {
    if (!isAdmin(account)) throw new DomainError('forbidden', 'The eval screen is for admin accounts only.');
  }

  /** A page of interviews, newest first, students' included, with every run of each. */
  async board(account: Account, opts: { limit?: number; offset?: number } = {}): Promise<EvalBoard> {
    this.require(account);
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
    const accounts = new Map((await this.d.repo.listAccounts()).map((a) => [a.id, a]));
    const offset = Math.max(Math.floor(opts.offset ?? 0), 0);
    const picked = await this.d.repo.listInterviews({ includeDeleted: true, limit, offset });
    const ids = picked.map((i) => i.id);
    const [parts, stored] = await Promise.all([this.d.repo.turnsAndReports(ids), this.d.repo.listEvalRuns(ids)]);
    const storedIds = new Set(stored.map((r) => r.id));
    const interviews: EvalInterview[] = [];
    const runs: EvalRun[] = [];
    for (const i of picked) {
      const { turns, reports } = parts.get(i.id) ?? { turns: [], reports: [] };
      const done = answered(turns);
      if (done.length === 0) continue;
      const o = accounts.get(i.ownerId);
      const labels = answerIds(done);
      interviews.push({
        interview: this.d.settle(i),
        owner: { id: i.ownerId, email: o?.email ?? '?', name: o?.name ?? '?', role: o?.role ?? 'user' },
        turns: done.map((t, k) => ({ id: t.id, label: labels[k]!, kind: t.kind, mainIndex: t.mainIndex, prompt: t.prompt })),
      });
      const latest = latestReport(reports);
      if (latest && !storedIds.has(originalId(i.id, latest.id))) runs.push(this.original(i, done, latest));
    }
    runs.push(...stored);
    runs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { interviews, runs, setup: this.setup(), nextOffset: picked.length === limit ? offset + limit : null };
  }

  private setup(): EvalBoard['setup'] {
    return {
      build: this.d.build,
      transcript: this.d.analyzers.transcript?.id ?? null,
      audio: this.d.analyzers.audio?.id ?? null,
      judge: this.d.judge?.id ?? null,
      stt: label(this.d.stt),
    };
  }

  /** The report the user saw, as a row. Stored only once someone grades or notes it. */
  private original(i: Interview, turns: Turn[], r: Report): EvalRun {
    return {
      id: originalId(i.id, r.id), interviewId: i.id, kind: 'original', createdAt: r.createdAt, createdBy: null,
      commit: i.strategies.commit ?? null, dirty: !!i.strategies.dirty,
      status: r.status, error: r.error, analyzer: r.analyzer, promptVersion: r.promptVersion, model: r.model,
      stt: i.strategies.stt || null,
      packet: buildPacket(i, turns),
      report: r.status === 'ready' ? { answers: r.answers, fixes: r.fixes, verdict: r.verdict ?? null, sample: r.sample ?? null } : null,
      judge: null, review: null, notes: '', costUsd: null, ms: null, warnings: [],
    };
  }

  /** A stored run, or an original made into one (and stored) so it can be graded. */
  private async run(id: string): Promise<EvalRun> {
    const stored = await this.d.repo.getEvalRun(id);
    if (stored) return stored;
    if (id.startsWith(ORIGINAL)) {
      const [interviewId, reportId] = id.slice(ORIGINAL.length).split(':');
      const i = interviewId ? await this.d.repo.getInterview(interviewId) : null;
      if (i) {
        const [turns, reports] = await Promise.all([this.d.repo.listTurns(i.id), this.d.repo.listReports(i.id)]);
        const r = reports.find((x) => x.id === reportId);
        if (r) {
          const run = this.original(i, answered(turns), r);
          await this.d.repo.saveEvalRun(run);
          return run;
        }
      }
    }
    throw new DomainError('not_found', 'Eval run not found.');
  }

  /**
   * Sends the interview's recordings through the pipeline again: transcribe,
   * measure, build the packet, then each chosen analyzer (and the judge, when
   * one is set up). One new row per analyzer.
   */
  async rerun(account: Account, interviewId: string, kinds: RerunKind[]): Promise<EvalRun[]> {
    this.require(account);
    const chosen = [...new Set(kinds)].filter((k): k is RerunKind => k === 'transcript' || k === 'audio');
    if (chosen.length === 0) throw new DomainError('invalid', 'Pick the transcript analyzer, the audio analyzer, or both.');
    for (const k of chosen) {
      if (!this.d.analyzers[k]) {
        throw new DomainError('invalid', k === 'audio'
          ? 'No audio analyzer is set up. Set EVAL_AUDIO_PROVIDER=gemini and EVAL_AUDIO_MODEL on the server.'
          : 'No transcript analyzer is set up.');
      }
    }
    const stored = await this.d.repo.getInterview(interviewId);
    if (!stored) throw new DomainError('not_found', 'Interview not found.');
    const interview = this.d.settle(stored);
    if (interview.status === 'in_progress') throw new DomainError('conflict', 'The interview is still in progress.');
    await this.d.limit(`eval:${account.id}`, 200, 'eval reruns');

    const started = Date.now();
    const createdAt = this.now();
    const warnings: string[] = [];
    const { turns, audio, sttCost } = await this.retranscribe(interview, answered(await this.d.repo.listTurns(interviewId)), warnings);
    if (turns.length === 0) throw new DomainError('conflict', 'No answers were recorded in this interview.');

    return Promise.all(chosen.map(async (kind): Promise<EvalRun> => {
      const analyzer = this.d.analyzers[kind]!;
      const runWarnings = [...warnings];
      const base = {
        id: this.d.ids.next(), interviewId, kind, createdAt, createdBy: account.email,
        commit: this.d.build.commit, dirty: this.d.build.dirty,
        analyzer: analyzer.id, stt: label(this.d.stt), judge: null, review: null, notes: '',
      };
      let run: EvalRun;
      try {
        const listening = analyzer.listens ? this.audioFor(turns, audio, runWarnings) : undefined;
        const draft = await withTimeout(
          (signal) => analyzer.analyze({ interview, turns, signal, step: 'eval', audio: listening }),
          (analyzer.listens ? 4 : 2) * reportTimeout(this.d.reportTimeoutMs, turns.length), 'The analysis',
        );
        run = {
          ...base, status: 'ready', error: null, promptVersion: draft.promptVersion, model: draft.model,
          packet: draft.packet ?? buildPacket(interview, turns),
          report: { answers: draft.answers, fixes: draft.fixes, verdict: draft.verdict ?? null, sample: draft.sample ?? null, quality: draft.quality },
          costUsd: add(sttCost, draft.costUsd ?? null), ms: 0, warnings: runWarnings,
        };
        if (this.d.judge) {
          try {
            const { costUsd, ...judge } = await withTimeout(
              (signal) => this.d.judge!.judge({ interviewId, packet: run.packet!, report: run.report!, signal }),
              2 * reportTimeout(this.d.reportTimeoutMs, turns.length), 'The judge',
            );
            run = { ...run, judge, costUsd: add(run.costUsd, costUsd) };
          } catch (e) {
            runWarnings.push(`The judge failed: ${errorMessage(e)}`);
          }
        }
      } catch (e) {
        run = {
          ...base, status: 'failed', error: errorMessage(e), promptVersion: analyzer.promptVersion, model: null,
          packet: buildPacket(interview, turns), report: null, costUsd: null, ms: 0, warnings: runWarnings,
        };
      }
      run.ms = Date.now() - started;
      await this.d.repo.saveEvalRun(run);
      return run;
    }));
  }

  /** Each answer transcribed again from its recording; on any trouble it keeps what was stored, with a warning. */
  private async retranscribe(interview: Interview, turns: Turn[], warnings: string[]) {
    const audio = new Map<string, { bytes: Uint8Array; mime: string }>();
    const ids = answerIds(turns);
    let sttCost: number | null = 0;
    const stt = this.d.stt;
    if (!stt) warnings.push('No transcriber is set up: the stored transcripts were used.');
    const out = await Promise.all(turns.map(async (t, k): Promise<Turn> => {
      const a = t.answer!;
      const id = ids[k]!;
      if (!a.audioKey) {
        warnings.push(`${id} has no recording (typed answer): its transcript was used as it was.`);
        return t;
      }
      const blob = await this.d.blobs.get(a.audioKey).catch(() => null);
      if (!blob) {
        warnings.push(`${id}: the recording is missing from storage, so the stored transcript was used.`);
        return t;
      }
      audio.set(t.id, blob);
      if (!stt) return t;
      try {
        const r = await withTimeout(
          (signal) => stt.transcribe({ ...blob, keyterms: interview.strategies.keyterms }, { step: 'eval', interviewId: interview.id, promptVersion: null }, signal),
          2 * this.d.aiTimeoutMs, 'Transcription',
        );
        sttCost = add(sttCost, r.costUsd);
        const transcript = r.transcript.trim();
        if (!transcript) {
          warnings.push(`${id}: the transcriber heard nothing this time, so the stored transcript was used.`);
          return t;
        }
        const durationMs = a.durationMs ?? r.durationMs;
        const timing = timingFromWords(r.words, durationMs);
        return {
          ...t,
          answer: {
            ...a, transcript, words: r.words, durationMs, timeToStartMs: timing.timeToStartMs, answerLengthMs: timing.answerLengthMs,
            prosody: a.pitch ? prosodyOf(a.pitch, r.words) : a.prosody ?? null,
          },
        };
      } catch (e) {
        warnings.push(`${id}: transcription failed (${errorMessage(e)}), so the stored transcript was used.`);
        return t;
      }
    }));
    return { turns: out, audio, sttCost };
  }

  private audioFor(turns: Turn[], audio: Map<string, { bytes: Uint8Array; mime: string }>, warnings: string[]) {
    const total = [...audio.values()].reduce((n, a) => n + a.bytes.length, 0);
    if (audio.size === 0) throw new Error('None of the recordings could be loaded, so there is nothing to listen to.');
    if (total > MAX_AUDIO_BYTES) {
      throw new Error(`The recordings add up to ${(total / 1048576).toFixed(1)} MB; the audio analyzer takes at most ${MAX_AUDIO_BYTES / 1048576} MB.`);
    }
    const missing = turns.filter((t) => !audio.has(t.id)).length;
    if (missing) warnings.push(`${missing} answer(s) had no recording to listen to.`);
    return audio;
  }

  /** Asks the judge about a row (again). */
  async judge(account: Account, runId: string): Promise<EvalRun> {
    this.require(account);
    const judge = this.d.judge;
    if (!judge) throw new DomainError('invalid', 'No judge is set up. Set JUDGE_PROVIDER and JUDGE_MODEL, or a report LLM.');
    const run = await this.run(runId);
    if (!run.report || !run.packet) throw new DomainError('conflict', 'This row has no report to judge.');
    const { costUsd: _, ...result } = await withTimeout(
      (signal) => judge.judge({ interviewId: run.interviewId, packet: run.packet!, report: run.report!, signal }),
      2 * reportTimeout(this.d.reportTimeoutMs, run.packet.answers.length), 'The judge',
    );
    await this.d.repo.updateEvalRun(run.id, { judge: result });
    return { ...run, judge: result };
  }

  /** A person's notes and scores on a row. Only the fields given change. */
  async update(account: Account, runId: string, patch: { notes?: unknown; review?: unknown }): Promise<EvalRun> {
    this.require(account);
    const run = await this.run(runId);
    const change: Partial<Pick<EvalRun, 'notes' | 'review'>> = {};
    if (patch.notes !== undefined) {
      if (typeof patch.notes !== 'string') throw new DomainError('invalid', 'Notes must be text.');
      change.notes = patch.notes.slice(0, 20_000);
    }
    if (patch.review !== undefined) change.review = patch.review === null ? null : this.review(patch.review, run, account);
    await this.d.repo.updateEvalRun(run.id, change);
    return { ...run, ...change };
  }

  private review(v: unknown, run: EvalRun, account: Account): EvalReview {
    if (!v || typeof v !== 'object') throw new DomainError('invalid', 'A review needs scores.');
    const o = v as Record<string, unknown>;
    const score = (x: unknown, what: string): number | null => {
      if (x === null || x === undefined || x === '') return null;
      if (typeof x !== 'number' || !Number.isInteger(x) || x < 1 || x > 5) throw new DomainError('invalid', `${what} must be a whole number from 1 to 5.`);
      return x;
    };
    const turnIds = new Set(run.packet?.answers.map((a) => a.turnId) ?? []);
    const answers: Record<string, number | null> = {};
    const given = o.answers && typeof o.answers === 'object' ? (o.answers as Record<string, unknown>) : {};
    for (const [turnId, x] of Object.entries(given)) {
      if (!turnIds.has(turnId)) throw new DomainError('invalid', 'A score refers to an answer this row does not have.');
      answers[turnId] = score(x, 'An answer score');
    }
    return { overall: score(o.overall, 'The overall score'), answers, by: account.email, at: this.now() };
  }
}

function add(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : Math.round((a + b) * 1e6) / 1e6;
}

/** Aggregate report quality over the eval board (idea 18): judge/human agreement and quote grounding. */
export interface QualityStats {
  runs: number;
  judgeAvg: number | null;
  humanAvg: number | null;
  /** Share of runs where the judge and a human are within one point. */
  agreementPct: number | null;
  /** Share of report quotes that really occur in their transcript. */
  groundingPct: number | null;
  byAnalyzer: { analyzer: string; runs: number; judgeAvg: number | null; humanAvg: number | null }[];
  /** The analyzer to route to (idea 27), or null when the runs cannot yet tell them apart. */
  recommended: { analyzer: string; by: 'human' | 'judge'; interviews: number } | null;
}

/** Fewest interviews, all scored for every analyzer compared, that a recommendation rests on. */
const MIN_SHARED = 3;

/**
 * Compares analyzers only on the same interviews, so an easy set cannot win it
 * for one of them. Human scores decide; the judge's only when there are too few.
 */
function recommend(runs: EvalRun[]): QualityStats['recommended'] {
  for (const by of ['human', 'judge'] as const) {
    const scores = new Map<string, Map<string, number[]>>();
    for (const r of runs) {
      const s = scoresOf(r, by);
      if (r.status !== 'ready' || typeof s !== 'number') continue;
      const mine = scores.get(r.analyzer) ?? new Map<string, number[]>();
      mine.set(r.interviewId, [...(mine.get(r.interviewId) ?? []), s]);
      scores.set(r.analyzer, mine);
    }
    const candidates = [...scores].filter(([, m]) => m.size >= MIN_SHARED);
    if (candidates.length < 2) continue;
    const shared = [...candidates[0]![1].keys()].filter((id) => candidates.every(([, m]) => m.has(id)));
    if (shared.length < MIN_SHARED) continue;
    const [first, second] = candidates
      .map(([analyzer, m]) => ({ analyzer, mean: avgOf(shared.map((id) => avgOf(m.get(id)!)!))! }))
      .sort((a, b) => b.mean - a.mean);
    return first!.mean - second!.mean < 1e-9 ? null : { analyzer: first!.analyzer, by, interviews: shared.length };
  }
  return null;
}

const avgOf = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round2 = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);
const scoresOf = (r: EvalRun, pick: 'judge' | 'human') =>
  (pick === 'judge' ? r.judge?.score : r.review?.overall);

export function boardQuality(board: EvalBoard): QualityStats {
  const runs = board.runs;
  const judges = runs.map((r) => scoresOf(r, 'judge')).filter((x): x is number => typeof x === 'number');
  const humans = runs.map((r) => scoresOf(r, 'human')).filter((x): x is number => typeof x === 'number');

  let pairs = 0, agree = 0;
  for (const r of runs) {
    const j = scoresOf(r, 'judge'), h = scoresOf(r, 'human');
    if (typeof j === 'number' && typeof h === 'number') { pairs++; if (Math.abs(j - h) <= 1) agree++; }
  }

  let gTotal = 0, gOk = 0;
  for (const r of runs) {
    if (!r.report || !r.packet) continue;
    const byTurn = new Map(r.packet.answers.map((a) => [a.turnId, a.transcript]));
    for (const a of r.report.answers) {
      const q = a.quotes[0];
      if (!q) continue;
      gTotal++;
      if (quoteAppearsIn(q, byTurn.get(a.turnId) ?? '')) gOk++;
    }
  }

  const groups = new Map<string, EvalRun[]>();
  for (const r of runs) { const arr = groups.get(r.analyzer); if (arr) arr.push(r); else groups.set(r.analyzer, [r]); }
  const byAnalyzer = [...groups.entries()].map(([analyzer, rs]) => ({
    analyzer, runs: rs.length,
    judgeAvg: round2(avgOf(rs.map((r) => scoresOf(r, 'judge')).filter((x): x is number => typeof x === 'number'))),
    humanAvg: round2(avgOf(rs.map((r) => scoresOf(r, 'human')).filter((x): x is number => typeof x === 'number'))),
  }));

  return {
    runs: runs.length,
    judgeAvg: round2(avgOf(judges)),
    humanAvg: round2(avgOf(humans)),
    agreementPct: pairs ? Math.round((agree / pairs) * 100) : null,
    groundingPct: gTotal ? Math.round((gOk / gTotal) * 100) : null,
    byAnalyzer,
    recommended: recommend(runs),
  };
}
