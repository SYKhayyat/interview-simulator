# Audit: concurrency, code quality, speed

Read-only audit of the tree at `7be31de`. Baseline: `npx vitest run` → 29 tests, 4 files, all pass.
Every race below marked **proven** was reproduced with a script run against the real modules
(`node:sqlite` in memory, mock LLM/STT). Scripts are listed in the appendix; they live in `/tmp`, not
in this repo.

Term used below: **TOCTOU** = time-of-check to time-of-use, i.e. code reads a value, decides on it,
and another request changes it before the write lands.

## Headline

| # | Finding | Where | Severity |
|---|---|---|---|
| 1 | Daily cap is not enforced under concurrency: 6 starts pass a cap of 3 (**proven**) | `packages/core/src/simulator.ts:168-183` | Critical (cost) |
| 2 | Answer submission is not idempotent: two submits both succeed, duplicate turn index, 2× AI spend (**proven**) | `simulator.ts:191-243` | Critical (cost + bad data) |
| 3 | Dev-password lockout is bypassable by guessing in parallel (**proven**) | `apps/server/src/app.ts:141-151` | High (security) |
| 4 | Report generation has no single-flight: 2 concurrent calls → 2 LLM calls, 2 stored reports (**proven**) | `simulator.ts:361-390` | High (cost) |
| 5 | Stale-snapshot writes: an interview the user ended flips to `completed` (**proven**) | `simulator.ts:269`, `282-291` | High (wrong data) |
| 6 | Storage port cannot express a conditional write or a transaction, so 1–5 cannot be fixed cheaply | `packages/adapters/src/sql/repository.ts:9-12` | High (structural) |
| 7 | Team view: 203 SELECTs per call, 406 per page load; export: 1401 sequential SELECTs at 200 interviews (**measured**) | `simulator.ts:450-507` | High (speed) |
| 8 | Interviewer prompt re-sends the whole transcript every turn: O(n²) input tokens | `packages/core/src/prompts.ts:24,34` | Medium (cost + latency) |
| 9 | Timeouts do not abort the underlying HTTP call; `retryOnce` pays twice and the first call keeps running | `packages/core/src/decorators.ts:77-95` | Medium (cost) |
| 10 | An interview idle >15 min is settled on the *read* that acceptance depends on, so a real answer is rejected | `simulator.ts:293-300`, `323-331` | Medium (UX) |

Shortcuts taken that would be costly to reverse: the `SqlDriver` port
(`packages/adapters/src/sql/repository.ts:9-12`) exposes only `all` and `run`, with `run` returning
`void`. That single choice is why items 1, 2, 3 and 5 have no local fix; everything else on this list
can be fixed without moving a file.

---

## 1. Concurrency and races

### 1.1 The daily cap can be exceeded — proven

```ts
// simulator.ts:168-183
const cap = await this.capStatus(account);              // SELECT COUNT(*) …
if (!cap.exempt && cap.remaining <= 0) throw …;
…
await this.repo.saveInterview(interview);               // INSERT
```

`capStatus` counts rows started since local midnight (`repository.ts:123-128`), then `start` inserts.
Nothing sits between the two. Two tabs, two clicks that race the disabled button, a script, or the
`POST /api/interviews` the web app fires from `Setup.start` (`apps/web/src/screens/setup.tsx:70`) all
produce the same result.

Probe: 6 `sim.start()` in one `Promise.all` against `DAILY_CAP=3`:

```
[cap] used before=0 started ok=6 rejected=0 rows=6 (cap 3)
[cap] capStatus after = {"exempt":false,"limit":3,"used":6,"remaining":0,…}
```

The cap is the product's only control on paid AI per person. Every extra interview started is an
interviewer LLM call plus one STT call per answer.

Fix, in preference order:
1. **A cap ledger with a uniqueness constraint** (works on both drivers, no transaction needed):
   `cap_uses(owner_id, day, seq, interview_id, PRIMARY KEY(owner_id, day, seq))`; insert seq=1..N
   until a constraint violation, or `INSERT … SELECT` guarded by
   `WHERE (SELECT COUNT(*) …) < :limit` and check `meta.changes === 1`.
2. Decrement-and-fail in one statement: `UPDATE cap_counters SET used = used + 1 WHERE owner_id = ?
   AND day = ? AND used < :limit` and treat 0 changed rows as `daily_cap`. Requires `run` to return
   the changed-row count (item 6).

Either way `countStartedSince` stays as the display path.

### 1.2 An answer can be submitted twice — proven

```ts
// simulator.ts:191-243
const turns = await this.repo.listTurns(interviewId);
const turn = turns[turns.length - 1];
if (!turn || turn.id !== input.turnId) throw conflict;
if (turn.answer) throw new DomainError('conflict', 'That question was already answered.'); // check
…                                                                            // 20 s of STT here
await this.repo.saveTurn(answered);                                            // use
… const next = await this.askNext(interview, all, account);
```

The check and the write are separated by the STT call (up to `AI_TIMEOUT_MS` = 20 s, twice with the
retry). Both requests read `answer === null`, both transcribe (two Deepgram charges), both write, and
both call `askNext`, which uses `index: turns.length` from the same stale list.

Probe: same `turnId` submitted twice in parallel:

```
[answer] results=["ok","ok"] turns=3 indexes=[0,1,1]
[answer] duplicate turn indexes: YES
```

Consequences: 2× STT and 2× interviewer spend; two turns at `idx=1` with no constraint to stop it
(`migrations/0001_init.sql:36,43` — `idx` is not unique); `listTurns` orders ties by rowid, so the
"current" turn is arbitrary; the turn nobody answers stays `answer=null`, so report and plan (both
derived from `turns.length` / `planNext`) disagree with what the user saw.

Fix: make the write the check.
- `UPDATE turns SET answer = ? WHERE id = ? AND answer IS NULL` and require one changed row.
- Or `claim` first: `UPDATE turns SET answer = '{}' WHERE id = ? AND answer IS NULL`, 0 rows → 409,
  then fill it in.
- Add `CREATE UNIQUE INDEX turns_interview_idx ON turns(interview_id, idx)` so the second `askNext`
  fails loudly instead of writing a duplicate. Both drivers support `meta.changes`; `run` must return it.

Also note the client can send this request twice: `InterviewController.done` checks `phase` at
`apps/web/src/interview/controller.ts:125` but only sets `phase: 'uploading'` at line 130, *after*
`await this.recorder.stop()`. Two calls in that window both get past the guard, and the second
`recorder.stop()` rejects (`media.ts:104`), producing an unhandled rejection. Set the phase before the
first `await`.

### 1.3 The dev-password lockout can be bypassed — proven

```ts
// app.ts:141-151
const state = await d.repo.getDevSession(token);      // SELECT failures
if (state.failures >= DEV_MAX_FAILURES) return null;  // check
if (await isDevPassword(guess)) { …unlock… }          // use
if (count) await d.repo.addDevFailure(token);         // increment (this one *is* atomic)
```

`addDevFailure` is an atomic `failures = failures + 1` (`repository.ts:93-99`), but the read that
gates the comparison is not. Send every guess at once: they all read `failures = 0` and all get
compared. The counter ends up at 10 after the fact; the password has already been tested.

Probe at HTTP level, `DEV_PASSWORD=open-sesame`, 40 wrong guesses and the right one in a single wave:

```
[devlock-http] statuses: 1 unlocked, 40 refused
[devlock-http] dev mode after the wave: ON
[devlock-http] sequential: unlocked=0 (expected 0: locked out after 10)
```

So the lockout is real sequentially and worthless in parallel, which is how it would be attacked.

Two related weaknesses:
- The counter is keyed by **session token** (`dev_sessions.token`). Signing out and in again issues a
  new token (`app.ts:60-68`), so the lockout resets for free; `AUTH_DEV=1` makes those sessions free too.
- `/api/interviews` (`app.ts:230-236`) counts a failure only when the guess also fails *start* with
  `daily_cap`. A guess for a user under the cap costs nothing at all, so that path is an unmetered
  oracle that does not need parallelism.

Fix: make the increment the gate —
`INSERT INTO dev_sessions(token, failures) VALUES(?,1) ON CONFLICT(token) DO UPDATE SET failures =
failures + 1 WHERE failures < 10` and compare only when it changed a row; on unlock `DELETE` the row.
Key the counter by account id, not token, so re-signing in does not reset it.

### 1.4 Report generation is not single-flight — proven

```ts
// simulator.ts:361-367
const existing = latestReport(await this.repo.listReports(id));
if (existing && existing.status === 'ready' && !opts.force) return existing;
return this.produceReport(interview, this.deps.analyzer, account);   // 10–50 s of LLM
```

`produceReport` reads, calls the analyzer, then inserts (`simulator.ts:382`). Two callers both see "no
ready report". The web client makes this easy: `ReportScreen` auto-generates on mount
(`apps/web/src/screens/report.tsx:37`) and the same `generate` is bound to the retry button
(`report.tsx:18`).

Probe: `Promise.all([sim.report(...), sim.report(...)])`:

```
[report] report AI calls added: 2 (1 needed), distinct reports stored: 2, same id returned: false
```

Two paid report calls, two rows in `reports`, and the two callers get different ids — the newest wins
in `latestReport`, so the screen can change under the user. At `REPORT_TIMEOUT_MS=50000` and two
retries (`retryOnce`), a provider outage multiplies this by 2 per caller.

Fix: claim before working. `reports` row with `status='generating'` and a unique index on
`(interview_id) WHERE status = 'generating'`; a second caller returns 409 or waits. In-process,
a `Map<interviewId, Promise<Report>>` in the Simulator covers the single-isolate case — but see 1.6,
the Worker builds a new Simulator per request, so the map must live outside it.

### 1.5 Whole-row writes from stale snapshots — proven

`saveInterview` always writes every column from the object in hand
(`repository.ts:100-109`). Three call sites pass a snapshot that predates an `await`:

- `simulator.ts:269` — `askNext` on `end`: `saveInterview({ ...interview, status: 'completed' })`
  where `interview` is the snapshot taken at the top of `answer()`, before the STT call and before
  the interviewer call.
- `simulator.ts:282-285` — `fail()` re-reads first, so it is safe.
- `simulator.ts:287-291` — `touch()` re-reads first, so it is safe.
- `simulator.ts:293-300` — `settle()` re-reads nothing after its decision; it writes `status` and
  `endedAt` from the snapshot it decided on.
- `simulator.ts:352-356` — `delete()` writes the row it read at the top of `ownInterview`.

Probe: answer the last turn, then call `end()` while `askNext`'s LLM call is in flight:

```
[2] end() said ended_early at 00:03:41.105Z
[3] askNext wrote status=completed, endedAt=00:03:41.145Z
[4] row now: status=completed
```

The user asked to end and was told "ended early"; the row says completed. That feeds
`teamSummary.started/completed/endedEarly` (`simulator.ts:465-479`), the status chip in History and
the report header. The same shape of bug applies to `settle` and `delete`.

Fix: write only the columns a call owns. `UPDATE interviews SET status = ?, ended_at = ? WHERE id =
? AND status = 'in_progress'` (0 rows changed → the interview moved on, do not fight it). That needs
`run` to return the count.

### 1.6 The Worker builds a new app, repository and Simulator on every request

`apps/server/src/worker.ts:21-24`. Correctness is fine — D1 and R2 are stateless handles — but any
in-process state is per request: the single-flight of 1.4, a memoised `Intl.DateTimeFormat` (see
3.2), a `Set` of in-flight requests. It also re-runs `buildStrategies` and `createApp` (route
registration) per request. Module scope is the place for all of it; keep only the per-request `req`
in `fetch`.

### 1.7 Settling on read rejects a real answer

`ownInterview` → `settle` runs *before* the status check in `answer` (`simulator.ts:323-331`,
`:192-193`). `settle` compares `lastActivityAt`, which only `touch` moves (on a saved answer). A user
who sits on a question for 16 minutes and then submits gets `ended_early` written by their own answer
request, then `conflict: This interview has already ended`, and the recording is dropped. The client
caps an answer at 3:00, so the reachable window is small, but the same code runs on every `view` and
`history` call (`simulator.ts:293`, `:314-331`, `:450-462`); any reader can end someone's interview.

If the intent is "abandoned after 15 min", settle on writes only, or use `max(lastActivityAt,
submittedAt)` when the request carries an answer.

### 1.8 Smaller races

- **Client upload retry without idempotency** (`controller.ts:150-153`). A `network` error retries the
  same blob with the same `turnId`. If the first request was in fact processed and only the response
  was lost, the retry gets `conflict: already answered` and the UI shows "Something went wrong" for an
  answer that is saved. On `conflict`, refetch the view and continue with the next turn instead.
- **End during upload** (`controller.ts:165-181`). `end()` can run while an upload is in flight
  (`askEnd` is disabled on `uploading`, but a confirmation dialog opened before it is not). The upload's
  `ask()` then fails with `conflict` and sets `phase: 'failed'` after `end()` set `finished`. Last writer
  wins on the UI phase.
- **`api.event` is fire-and-forget with no cap** (`apps/web/src/api.ts:96-99`); the server stores every
  one (`app.ts:266-270`). A stuck client can fill `events`.
- **`saveReportGrades` fires every grade at once** (`simulator.ts:411`): 4 grades per answer plus one per
  filler, so ~40+ concurrent INSERTs in one invocation for a 9-turn interview. D1 serialises statements
  in an invocation and has documented concurrency and subrequest limits; `db.batch()` is the intended
  shape and turns 40 round trips into one.
- **`addDevFailure` returns a read** (`repository.ts:97`) — harmless, but the call site counts on the
  value it does not use.

---

## 2. Speed

Measured with a query counter around a real repository; timings on local sqlite, so treat the
*counts* as the finding and the milliseconds as a lower bound (D1 over the wire is 1–5 ms/statement).

### 2.1 Team view is N+1 and the page loads it twice

```ts
// simulator.ts:450-462
const [interviews, accounts, costs] = await Promise.all([listInterviews, listAccounts, aiCostByInterview]);
return Promise.all(interviews.map(async (i) => {
  const settled = await this.settle(i);            // may write
  const grades = await this.repo.listGrades(i.id); // 1 query per interview
  …
}));
```

```
[B] teamList: 200 interviews, 203 SELECTs, 9 ms
[B] teamSummary: 203 SELECTs, 11 ms (calls teamList again)
```

`apps/web/src/screens/team.tsx:14-18` fetches `/team/interviews` and `/team/summary` together, and
`teamSummary` recomputes `teamList` (`simulator.ts:465-466`). So one page view is ~406 statements, two
full `ai_calls` scans, and two account scans, with all 200 `listGrades` calls unbounded in parallel.
The average-rating figure the summary needs can come from the rows the first call already built.

Fix: one `SELECT interview_id, … FROM grades WHERE metric = 'usefulness'` grouped in memory, or
`listGradesForInterviews(ids)` with an `IN (…)`; have `teamSummary` take rows rather than refetch.

### 2.2 Export is a sequential scan of everything

```
[B] exportJsonl: 1401 SELECTs at 200 interviews, 81 ms local
```

`exportJsonl` (`simulator.ts:500-506`) loops interviews and awaits `traceOf` per interview, which
issues six queries (`simulator.ts:485-494`). 7 statements per interview, strictly sequential, all
held in memory, then one string. On D1 that is 1401 sequential round trips for 200 interviews (tens
of seconds), and Workers cap subrequests per invocation — a few hundred interviews will fail rather
than be slow. Stream it: `ReadableStream`, one interview at a time, and batch the six reads into one
`db.batch()` per interview.

### 2.3 The interviewer prompt grows quadratically

`transcriptForPrompt` (`packages/core/src/prompts.ts:24-29`) renders every turn with its full
transcript, and `interviewerUser` (`:34`) puts it at the head of *every* call. Call k carries
answers 1..k-1. For a 12-turn interview with ~600-character answers that is ~6× the input tokens the
information needs, on every follow-up, plus TTFT for each. Trim: keep the last two answers verbatim
and reduce older ones to their question and first sentence, or to the measures block that
`analyzerUser` already computes.

### 2.4 Timeouts do not cancel anything

`withTimeout` (`decorators.ts:87-95`) races a timer against the promise; the provider call keeps
running and is still paid for. `retryOnce` (`:77-83`) wraps it, so a 20 s timeout followed by a retry
means up to double spend with the first request orphaned. Pass an `AbortSignal` through
`postJson`/`transcribe`/`synthesize` and abort on timeout. `loggedLlm` also `await`s the log insert
(`decorators.ts:30`, `:48`, `:65`) on the critical path of every AI call; fire and forget it.

### 2.5 Client render churn

`levelMeter` (`apps/web/src/lib/media.ts:57-72`) calls `onLevel` on every animation frame, and
`Setup`'s handler does `setLevel(l)` (`setup.tsx:40-43`), so the whole setup screen re-renders ~60×/s,
including a 28-bar `Wave`. Throttle to ~10–15 Hz (the threshold it feeds only needs a few samples), or
write the height straight to a ref/CSS variable. The live screen is fine (a 200 ms tick,
`controller.ts:102-117`).

### 2.6 Small ones

- `tzOffsetMs` constructs an `Intl.DateTimeFormat` per call (`packages/core/src/time.ts:2-8`) and
  `dayBounds` calls it twice, on every `capStatus` — i.e. every `/api/me`, every start, every dev view.
  Cache one formatter per time zone at module scope.
- `latestReport` copies and sorts the report list on every call (`simulator.ts:526-528`), including a
  comparator with an inconsistent tie-break.
- `listInterviews` orders by `started_at DESC`; the only index is `(owner_id, started_at)`
  (`migrations/0001_init.sql:31`), so the team listing (no owner) is a full scan and sort. Add
  `interviews(started_at DESC)`.
- A failed report re-triggers generation on every page view (`report.tsx:35-38`). With a provider
  outage that is 2 × 50 s of dead time per visit. Gate it behind the retry button.
- `/api/tts` (1000 chars per call, `app.ts:285-289`), `/report?force=true` and `/events` have no limit
  per account. `force` in particular lets one user re-run the analyzer for unlimited paid spend.

---

## 3. Code quality and correctness

Ordered by what it would cost to be wrong.

### 3.1 `eval` always reports $0 cost

`apps/agent/src/eval.ts:71` computes per-interview cost with `repo.listAiCalls(t.interview.id)` — the
*local* repository, opened in memory (`cli.ts:41`). The interview ids come from an exported file and
do not exist there, so the column is always `0`. The trace being evaluated already carries
`t.aiCalls`; sum that.

### 3.2 Two different definitions of "the latest report"

- `simulator.ts:526-528` — sort by `createdAt` desc, then prefer `ready`.
- `eval.ts:36` — `[...reports].reverse().find(ready)`.

The app shows one and the evaluator scores against the other whenever an interview has a failed
report followed by a ready one, or two ready ones in the same second. Move `latestReport` to core,
export it, delete the copy.

### 3.3 Unguarded request bodies → 500 instead of 400

`apps/server/src/app.ts:268` (`events`), `:277` (`rating`), `:286` (`tts`), `:303` (`grades`) call
`c.req.json()` without `.catch`, and `:251` calls `c.req.formData()`. A malformed body hits
`app.onError`'s `console.error` + 500 branch (`:44-47`) — a client error reported as a server fault,
and a log line that hides real faults. Validate and return `invalid: 400`.

### 3.4 Grades accept targets that do not exist

`simulator.grade` (`simulator.ts:431-443`) validates the metric name but not `target.turnId`,
`target.reportId`, or the score. A staff account can attach a grade to another interview's turn, and
`eval.ts:44-50` will then count it as a human label for the wrong answer. Check that the turn or
report id belongs to `id`.

### 3.5 Missing `key` props (Preact will warn, and re-renders remount)

`apps/web/src/screens/report.tsx:95` (`report.fixes.map` → `<li>`), `:258` (`trace.aiCalls.map` →
`<tr>`); `history.tsx:44` and `team.tsx:61` (`<tr>`); `dev.tsx:127,132` (fragment pairs from
`Object.entries`, and the `envKeys` `<code>` list).

### 3.6 Duplication worth removing

- `isStaff` is defined in `packages/core/src/simulator.ts:99` and re-implemented in
  `apps/web/src/api.ts:112` with the same logic. If one changes, the UI and the server disagree about
  who is staff — exactly the kind of bug that shows up as a 403 on a page that rendered.
- Millisecond formatting exists three times: `formatMs` (`core/measures.ts:164`), `duration` and
  `seconds` (`web/lib/format.ts:3-13`), `secs` (`apps/agent/src/format.ts:4`), with different output
  (`2:03` vs `123.0 s`).
- `apps/web/src/screens/report.tsx` `generate` and `TracePanel` both hardcode the "could not load"
  message shape; fine, but the error copy in `report.tsx:24` and `:38` already differs for the same
  failure.

### 3.7 No client timeout

`apps/web/src/api.ts:24-44` — `fetch` with no `AbortSignal`. A hung request leaves the UI on
"Saving your answer…" forever with no way out except reload; on `upload` that costs the answer.

### 3.8 Smaller ones

- `apps/web/src/screens/dev.tsx:58` — `setTimeout(() => setSaved(false), 1200)` with no cleanup.
- `ReportScreen`'s `tick` (`report.tsx:42-46`) exists only to force a re-render for the elapsed
  seconds; fine, but the elapsed time then comes from `Date.now() - rl.since` inside render.
- `worker.ts:20` — `Object.fromEntries(Object.entries(env).filter(…))` runs per request; module scope.
- `node.ts` (server) mounts `serveStatic('*')` and a catch-all before nothing else, so every asset
  request pays an `existsSync` and a stat. Fine at this size; note it.
- No `Content-Security-Policy` header. The set in `app.ts:51-56` is good
  (`nosniff`, `referrer-policy`, `permissions-policy`); CSP is the one that would actually bound a
  script injection, and the app has no inline scripts except Vite's bundle.
- Sessions and `dev_sessions` rows are never deleted on expiry; `getSession` only refuses them
  (`repository.ts:74-79`). A year of sign-ins is a year of rows.

### 3.9 Test gaps

The suite covers sequential behaviour well (cap by count, retry-once, privacy, settle-after-15-min,
export/replay). Nothing in it can fail for the reasons in section 1, because every test awaits one
call at a time. The four probes in the appendix are close to ready as tests — the cap one is six
lines.

---

## 4. What is already sound

Worth stating so it does not get refactored away:

- **Layering holds.** `packages/core` has no I/O and no framework import; the only clock, ids and
  storage it sees are ports. The MVC note in the README is true of the code.
- **Errors are one shape.** `DomainError` with a code, mapped to status codes in one table
  (`app.ts:34-37`), and the client reads `code` rather than message text (`api.ts:41-45`).
- **The rating write is idempotent by construction** — `rating:${reportId}:${accountId}` as the grade
  id plus `ON CONFLICT DO UPDATE` (`simulator.ts:421-422`, `repository.ts:153-161`). This is the pattern
  items 1.1–1.4 need, applied in the one place it was obvious.
- **Every AI call is logged with cost and timing** through a decorator rather than sprinkled through
  callers (`decorators.ts:24-72`), which is what makes the spend findings above measurable at all.
- **The dev password is compared by SHA-256 with a constant-time loop** (`app.ts:133-139`) and the
  secret never reaches the client (`app.test.ts:110` asserts it).
- **CSRF is a header check plus same-site cookies** (`app.ts:111-114`), not a token dance — correct for
  this shape of API.
- **`settle`, `fail` and `touch` re-read before writing** — the majority of the model's writers already
  avoid the stale-snapshot mistake; only `askNext`, `settle`'s own write and `delete` do not.

---

## 5. Suggested order

1. `SqlDriver.run` returns `{ changes }`; add `turns(interview_id, idx)` unique and
   `interviews(started_at)` indexes. (One migration, one interface, two call sites.)
2. Cap ledger (1.1) and turn write-guard (1.2) — the two that spend money.
3. Dev failure counter as the gate (1.3).
4. Report claim (1.4).
5. Targeted `UPDATE`s for `askNext` / `settle` / `delete` (1.5).
6. Team view and export (2.1, 2.2): one grouped read, streamed export.
7. Prompt trim (2.3), abort on timeout (2.4).
8. The quality list (3.1–3.7) as one pass, with the four probes as tests.

Everything in 1–5 is unreachable without the first item, which is why it is first.

---

## Appendix: reproducing

Probe scripts were run from the repo root with `npx tsx`, against `node:sqlite` in memory:

| File | Proves |
|---|---|
| `/tmp/probe/race.mts` | 1.1 cap, 1.2 double answer, `addDevFailure` under parallelism |
| `/tmp/probe/race2.mts` | 1.3 HTTP lockout bypass, 1.4 duplicate reports, 2.1 team N+1 |
| `/tmp/probe/race3.mts` | 2.1/2.2 query counts, per-request SELECT counts |
| `/tmp/probe/race5.mts` | 1.5 `end()` overwritten by an in-flight `askNext` |

```
cd /home/shaul/projects/interview-simulator
npx tsx /tmp/probe/race.mts     # needs .mts: top-level await
```

They are not part of the repo. The first three findings are short enough to live in
`packages/adapters/test/simulator.test.ts` as regressions once the fixes land — each one is
`Promise.all` over two or six calls plus an assertion on the row count.
