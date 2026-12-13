# Audit refresh — HEAD `c310249`

A read-only re-audit of the tree at `c310249` (the commit after the practice/interview
and report work). It follows `docs/AUDIT.md`, which audited the older tree `7be31de`.
The point of this pass is three things: confirm the old findings are actually fixed in
code, find what is new, and list what still deserves work.

> **Status:** every item below was fixed on the `audit-fixes` branch (§1 paging,
> §2 retention, §3 replay limit, §4 README, §5 headers, §6/§8 metering, §7 cap window,
> §9 grade ids; U1–U10), with regression tests added. This document is kept as the
> record of what was found and why.

**Baseline run while auditing:**

```
npx vitest run          → 11 files, 78 tests, all pass
npx tsc -p tsconfig.json --noEmit → clean
```

Term used below: **N+1** = one query per row instead of one per page; **TOCTOU** =
time-of-check to time-of-use.

---

## Headline

The concurrency findings from `AUDIT.md` §1 are fixed in code and now have tests that
fail if they regress. What remains is a set of correctness/scale/cleanup issues, none of
which spend money on their own, plus one process finding (an injected-instruction file).

| # | Finding | Where | Severity |
|---|---|---|---|
| 1 | Export and team view silently drop interviews beyond 1000 (no pagination) | `repository.ts:191`, `simulator.ts:696,733` | Medium (data loss) |
| 2 | Nothing purges `ai_calls`, `events` or recordings; per-interview event rate-limit rows never expire | `repository.ts:134`, `simulator.ts:495` | Medium (growth + privacy) |
| 3 | `replay({save:true})` runs a paid analyzer with no per-day limit | `simulator.ts:762` | Low–Medium (cost, staff-only) |
| 4 | Every interview start with a target role consumes a dev-unlock guess; README says it does not | `app.ts:166,249-253` | Low (doc/code mismatch) |
| 5 | `permissions-policy` / `referrer-policy` reach API JSON but never the HTML document on Cloudflare | `worker.ts:34` vs `app.ts:71-72` | Low (header on wrong response) |
| 6 | Live screen hardcodes "30 seconds left" while the real warn point is derived | `live.tsx:130` vs `app.ts:180` | Low (UI text) |
| 7 | `capStatus.held` and the insert guard use different windows for an idle in-progress interview | `repository.ts:151`, `simulator.ts` capStatus | Low (transient over-report) |
| 8 | Failed report attempts still consume the daily report allowance | `simulator.ts:568` | Low (UX under outage) |
| 9 | Force-reruns insert a fresh set of rule/AI grades each time; grade rows accumulate | `simulator.ts:617` | Low (bloat) |

Interface and intuitiveness findings are in their own section below (U1–U10).

Shortcuts taken that would be costly to reverse: none observed in the current tree. The
one structural choice that constrains the future — `listInterviews` having no offset —
is easily widened (finding 1).

---

## Status of the previous audit

Everything below was checked against the current code, not assumed:

| Old finding | Status now | Evidence |
|---|---|---|
| 1.1 daily cap under concurrency | **Fixed** | `createInterview` counts+inserts in one statement (`repository.ts:151`); test at `simulator.test.ts:275` |
| 1.2 double answer | **Fixed** | `claim('turn:…')` + `answerTurn … WHERE answer IS NULL` (`simulator.ts:287-330`, `repository.ts:170`); test `:286` |
| 1.3 dev lockout bypass | **Fixed** | guess counted by `hit()` before comparing, keyed by account (`app.ts:162-172`) |
| 1.4 report single-flight | **Fixed** | `exclusive('report:'+id)` with a stale takeover (`simulator.ts:555-571`); test `:299` |
| 1.5 stale-snapshot writes | **Fixed** | `finishInterview … WHERE status='in_progress'` + `persistSettled` (`repository.ts:159`) |
| 1.6 per-request app build | **Accepted, documented** | `worker.ts:26-33` — all shared state lives in D1 by design |
| 1.7 settle rejects a real answer | **Fixed** | `answer()` reads the stored row, not the settled view (`simulator.ts:286`) |
| 2.1 team N+1 | **Fixed** | `traceParts` + `aiCostByInterview` + `latestRatings` (`repository.ts`), 4 queries |
| 2.2 export sequential scan | **Fixed** | `exportLines` streams, 50 interviews per round (`simulator.ts:728`) |
| 2.3 quadratic prompt | **Fixed** | `transcriptForPrompt` keeps last 2 answers verbatim, rest as gist (`prompts.ts:27-53`) |
| 2.4 timeouts orphan the call | **Fixed** | `withTimeout` passes an `AbortSignal` into `postJson` (`decorators.ts`, `http.ts:11`) |
| 2.5 level-meter churn | **Fixed** | `levelMeter` throttles to ~12 Hz (`media.ts:63-88`) |
| 3.1 eval cost always $0 | **Fixed** | `eval.ts:72` sums `t.aiCalls` |
| 3.2 two "latest report" defs | **Fixed** | one `latestReport` (`latest.ts`), used by app and evaluator |
| 3.3 unguarded bodies → 500 | **Fixed** | `jsonBody()` returns `invalid:400` (`app.ts:52-61`) |
| 3.4 grades on foreign targets | **Fixed** | `checkTarget()` (`simulator.ts`) |
| 3.5 missing `key` props | **Fixed** | keys present in `report.tsx`, `history.tsx`, `team.tsx`, `dev.tsx` |
| 3.6 duplicated helpers | **Fixed** | `isStaff`/`formatMs` now single-sourced |
| 3.7 no client timeout | **Fixed** | `AbortSignal.timeout` per route (`api.ts:37-38`) |
| CSP header missing | **Fixed** | `CSP` sent on app and static responses |

The four probes from the old appendix are now real regression tests (`simulator.test.ts:275,286,299`).

---

## Findings

### 1. Export and team view silently drop interviews beyond 1000 — Medium

```ts
// repository.ts:190-191
const sql = `SELECT * FROM interviews ${…} ORDER BY started_at DESC LIMIT ?`;
params.push(f.limit ?? 1000);
```

The two callers that mean "everything" pass no limit, so they inherit 1000:

- `teamList` — `simulator.ts:696`
- `exportAll` (used by `/api/team/export`, `simulator.ts:733`, and by `isim export`)

There is no `OFFSET` anywhere in `InterviewFilter` (`ports.ts`), so once an account set
passes 1000 interviews the team view and the JSONL export simply end early, with no
warning and no way to reach the rest. For a course tool with a 10/day cap this is
reachable (≥100 days of use across all students), and the export is the input to
`isim eval`, so an eval can quietly run on a truncated corpus.

Fix: give `listInterviews` keyset pagination (`WHERE started_at < :cursor ORDER BY
started_at DESC LIMIT :n`) and have `exportAll`/`teamList` page through it. The port
already threads `limit`, so this is a filter addition plus a loop.

### 2. No retention for AI logs, events or recordings — Medium

`purgeExpired` (`repository.ts:134`) deletes expired sessions, orphan dev rows, stale
claims and dated rate windows. It does **not** touch `ai_calls`, `events`, `interviews`
or the recordings in R2. Two consequences:

- **Growth.** Every turn writes interviewer + STT + TTS + report calls, each storing up
  to 20 000 chars of prompt and output (`decorators.ts` `MAX_LOGGED`). Nothing ages out.
- **Leak.** Per-interview event counters use `hit('events:'+id, …, '')` with an empty
  window (`simulator.ts:495`); the purge query deliberately keeps `window_start = ''`
  rows, so there is one permanent `rate_limits` row per interview, forever, even after
  the interview is removed from history. Recordings are never deleted on "Remove from
  history" (disclosed by the notice, and intended), but there is also no erasure path at
  all for a right-to-erasure request.

Fix: a periodic purge (ride it on sign-in as the others do) with a retention window for
`ai_calls`/`events`, and `DELETE FROM rate_limits WHERE key LIKE 'events:%'` for
interviews that are gone. Decide the recording retention policy explicitly.

### 3. `replay({save:true})` bypasses the report allowance — Low–Medium

`report()` meters itself: `limit('report:'+account.id, reportsPerDay=20, …)`
(`simulator.ts:568`). `replay(..., { save: true })` calls the same `produceReport` inside
`exclusive` but **never calls `limit`** (`simulator.ts:756-762`). It is staff/admin only,
so this is not a public spend lever, but it is an unbounded paid path from the CLI/MCP
and the team API. Add the same `limit` call (a separate `replay:` key or reuse `report:`).

### 4. Starting an interview spends a dev-unlock guess — Low

```ts
// app.ts:249-253
api.post('/interviews', async (c) => {
  const dev = await tryUnlock(c, role);   // hits 'dev:<acct>' before comparing (app.ts:166)
```

`tryUnlock` calls `d.repo.hit(key, 10, …)` before `isDevPassword`, so any start with a
non-empty target role counts one of the ten daily guesses — even for a student who will
never unlock dev mode. `README.md` states the opposite ("A guess made by pressing Start,
while under the cap, … doesn't count toward those 10"). Either count only genuine
`/dev/unlock` attempts, or fix the README. Low impact, but it is a documented behaviour
that the code contradicts.

### 5. Security headers land on the wrong responses on Cloudflare — Low

`createApp` sets `referrer-policy` and `permissions-policy: microphone=(self)`
(`app.ts:71-72`) on every response of the Hono app — i.e. on `/api/*` and `/auth/*`
JSON. The HTML document is served earlier, in the Worker's ASSETS branch, which sets only
CSP and `nosniff` (`worker.ts:33-37`). So the header meant to scope the microphone for the
page is never actually sent on the page. The Node entry (`node.ts`) serves static through
the same Hono app, so there it *is* set — the two entry points disagree. No functional
break (browsers default the microphone policy to `self`), but the intent is unmet. Set the
same headers in the ASSETS branch.

### 6. "30 seconds left" is hardcoded — Low

`live.tsx:130` always says "30 seconds left". The real warn point is
`warnAtMs = maxAnswerMs - min(30_000, maxAnswerMs/2)` (`app.ts:180`), so in dev mode with
a shortened answer limit the warning fires at, say, 10 s but still reads "30 seconds".
Render the real gap.

### 7. `held` and the insert guard disagree for an idle interview — Low

`capStatus.held` counts an in-progress interview's remaining questions only while it saw
activity in the last 15 min (`questionsUsed`, "activeSince"). The insert guard in
`createInterview` (`repository.ts:151`) counts an in-progress interview's **full**
`questions` regardless of idleness. So a stale in-progress interview makes the UI report
more `remaining` than the insert will allow. `start()` recovers by calling
`endAbandoned()` and retrying, so the user still gets in — but the number on the setup
card can be optimistic. Align the two windows.

### 8. A failed report still spends the daily allowance — Low

`limit('report:'+account.id, …)` runs before `produceReport`, so a report that then fails
(provider outage) has already consumed one of the 20 daily generations. Under an outage a
user can exhaust the day's retries on failures. Consider metering on success, or refunding
on failure.

### 9. Grade rows accumulate on force-rerun — Low

`saveReportGrades` (`simulator.ts:617`) mints a new random id per grade every run and
batches inserts. Forcing a report (retry, replay-save) inserts a second full set of rule
and AI grades for the same turns alongside the first; nothing dedupes them. The user
rating is idempotent by construction (`rating:<report>:<acct>`), so team averages are
unaffected, but the `grades` table grows per rerun. Key rule/AI grades by
`(reportId, turnId, metric)` with `ON CONFLICT DO UPDATE`.

---

## UI and intuitiveness findings

These are about the person using the app, judged from the screen code and the shared CSS.
Severity reflects friction or lost work, not correctness of the data.

| # | Finding | Where | Severity |
|---|---|---|---|
| U1 | Microphone check is a hard gate before Start, lost on reload, and needs two loud readings with no explanation | `setup.tsx:58-75,193` | Medium |
| U2 | "Interview type: Behavioral" is a dead control styled exactly like the real fields | `setup.tsx:129-132` | Medium |
| U3 | Enter in the Target role field silently does nothing (unless it is the dev password) | `setup.tsx:126` | Low–Medium |
| U4 | Rating a report: clicking a star does not save; a separate button must be found | `report.tsx:262-289` | Low–Medium |
| U5 | Consent notice has no link to the full privacy page | `notice.tsx` vs `public/privacy.html` | Low–Medium |
| U6 | Live warning always reads "30 seconds left" though the warn point is derived | `live.tsx:130` | Low |
| U7 | Four nested `<details>` per answer in the report; summary is a run-on | `report.tsx:152,172,178`, `prosody.tsx:31` | Low |
| U8 | "Remove from history" deletes with no undo or success feedback; the row just vanishes | `history.tsx:52-64` | Low |
| U9 | Eval table uses cryptic "J 3 · H 4", clickable whole rows (no keyboard), tooltips-only legend | `eval.tsx:151,Row` | Low (admin) |
| U10 | `btn-sm` touch targets are 36px, under the 44px guideline; rating radios lack arrow-key nav | `styles.css:73,219`, `report.tsx:277` | Low (a11y) |

### U1. The microphone check gates Start and is easy to fail silently — Medium

`canStart` requires `micOk` (`setup.tsx:75`), and `micOk` is only true after the meter
sees **two** readings above 0.12 (`setup.tsx:58-61`). So: a returning user who reloads must
re-run the check every visit before Start is enabled (`setup.tsx:193` tells them to), and a
person on a quiet laptop or headset can sit on "Say something, like ‘testing one two
three’…" forever with Start disabled and no hint that it needs *volume*, not just speech.
The mic is opened again anyway in `controller.listen()`. The check is doing double duty as
a permission prompt and a gate; making Start available and doing the permission prompt at
first answer would remove the retest, and the meter hint should say "louder" when quiet.

### U2. "Interview type: Behavioral" looks like a control but is a label — Medium

```tsx
// setup.tsx:129-132
<div class="field">
  <span class="field-label">Interview type</span>
  <div class="pill">Behavioral</div>
</div>
```

The surrounding `field` blocks are the Target role input, the Mode radios and the question
stepper — all interactive. A non-interactive `.pill` in the same slot reads as a dropdown
or a selectable chip. Either make it a real (disabled) select with one option, or move the
word into the description text so it is clearly a statement and not a choice.

### U3. Enter does nothing in the Target role field — Low–Medium

The role field's Enter handler calls `tryDev()` only (`setup.tsx:126`); unless the text is
the dev password, pressing Enter gives no feedback and does not start. Typing a role and
pressing Enter is the natural expectation on a setup form. Wire Enter to `start()` (when
Start is enabled), and keep the silent dev-unlock as a fallback.

### U4. Rating needs two steps and is easy to lose — Low–Medium

A star click only sets local `score` (`report.tsx:278-279`); the user must then press
"Save rating" (`:286`). A user who clicks a star and leaves (or reloads) loses the rating
with no warning. Either save on star click (the endpoint is already idempotent by
`rating:<report>:<acct>`), or show an explicit "unsaved" state near the stars.

### U5. Consent screen does not link the privacy page — Low–Medium

`Notice` states the data use in four bullets and offers only "I accept" / "Sign out"
(`notice.tsx:34-37`). `apps/web/public/privacy.html` exists but is unreachable from the
consent screen. For a screen whose purpose is informed consent, link the full policy
before the accept button.

### U6. Fixed "30 seconds left" text — Low

Same defect as backend finding 6, seen from the screen: `live.tsx:130` hardcodes the gap.
Render `maxAnswerMs - warnAtMs` instead.

### U7. Report answer cards are four disclosure levels deep — Low

Each answer is `<details>` (card) → `<details class="answer-details">` → `<details
class="transcript-details">`, and pitch/speed is a fourth (`prosody.tsx:31`). On a phone
that is a lot of tapping to reach the transcript, and the outer summary string is a run-on
("Details: recording, measurements, transcript"). Consider one disclosure level for the
measurements and a plain tab or link for the transcript.

### U8. Remove from History has no undo or confirmation of success — Low

`history.tsx:52-64` confirms inline, then the row disappears with no toast and no undo.
Because the removal is not reversible from the user's side (the team keeps the copy), an
"Undo" affordance or a success message is worth having.

### U9. Eval table is cryptic and mouse-only — Low (admin)

`eval.tsx:151` renders cells as "J 3 · H 4"; the only legend is a `title` tooltip. The
whole `<tr onClick>` (`Row`) is clickable but not focusable, so the detail cannot be opened
by keyboard. Admin-only, but it is the screen where a person does careful judgement work.

### U10. Touch targets and rating keyboard navigation — Low (a11y)

`.btn-sm` is `min-height: 36px` (`styles.css:73`), below the 44px touch guideline; the star
buttons are 44px (good) but the rating group is `role="radiogroup"`/`role="radio"` with no
arrow-key movement between radios (`report.tsx:276-280`). Steppers and stars are fine;
`btn-sm` is the one to raise.

---

## What is genuinely sound

Stated so it does not get refactored away:

- **The concurrency model is now the right one.** Every write that races is a single
  conditional statement whose changed-row count is the decision (`repository.ts` header
  comment), and both drivers report `changes` correctly (`d1.ts:18`, `node-sqlite.ts:15`).
  This is what closed §1 of the old audit and it should be the pattern for every new write.
- **Layering holds.** `packages/core` still imports no framework and no I/O; the only
  clock, ids and storage it sees are ports (`ports.ts`). The MVC claim in the README is
  true of the code.
- **Errors are one shape** (`DomainError` + one status table at `app.ts:32-38`), and the
  client reads `code`, not message text (`api.ts:41-45`).
- **Prompts are versioned data** and every report records the version that made it
  (`prompts.ts`), which is what makes replay/compare meaningful.
- **Quote grounding is enforced twice** — checked against the transcript, one repair
  round, then rule fallback (`analyzers.ts:126-131,143`). A fabricated quote cannot reach
  the report.
- **The client state machine sets its phase before its first `await`** (`controller.ts:207`),
  so the double-Done / double-upload races from the old audit are closed.
- **All AI calls are logged with cost and timing by decorator**, which is why the spend
  findings are measurable at all (`decorators.ts`).

---

## Suggested order

1. **Finding 1** (pagination) — it is the only silent data-loss bug on the list.
2. **Finding 2** (retention) — a purge job and an erasure path; small code, real policy.
3. **Finding 3** (replay limit) then **8** (meter on success) — one-line cost guards.
4. **Finding 5** (headers) and **6** (warn text) — quick correctness/consistency fixes.
5. **Findings 4, 7, 9** — align the two windows, dedupe grades, fix the README.

A short test per fix: pagination crossing 1000 rows, a replay-save counted against the
limit, and a force-rerun not duplicating grades. The concurrency tests that already
exist are the model to copy.

On the interface side, the highest-leverage changes are U1 (let people start without
retesting the mic) and U2 (make the dead "Behavioral" chip stop looking clickable); U3 and
U4 remove two silent dead-ends. None of the UI work touches the domain or the API contract.
