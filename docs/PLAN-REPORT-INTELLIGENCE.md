# Plan: report intelligence, delivery inference, and the surrounding upgrades

Owner decisions from the ideas list, turned into an implementation plan. This is the
document requested as step 2: **what** each approved idea becomes, **how** it is built
(files, functions, data), how it is **tested**, and in what **order**. Step 1 (research) is
summarised in §1 with sources; step 3 is the code on branch `product-upgrades`.

## Scope decisions (from the review)

| Idea | Decision | Size | Phase |
|---|---|---|---|
| 1 answer rewriting diff | build | S | 1 |
| 2 whole-interview measure panel | build the aggregate; **not** the "one habit drill" | M | 1 |
| 3 STAR as a graded dimension + infer from measures | build | L | 1 |
| 4 verdict band + confidence | build | S | 1 |
| 11 delivery / nerves inference from prosody | build (research-grounded) | L | 1 |
| 14 progress over time (trends) | build | M | 2 |
| 18 quality dashboard on /eval | build | M | 2 |
| 22 quick 1-question practice | build the shortcut | S | 2 |
| 24 stream the report | build staged SSE (token stream where the provider allows) | L | 3 |
| 25 provider fallback + per-account cost budget | build | M | 3 |
| 26 self-serve data erasure | build | M | 3 |
| 28 (you said "interesting") | assumed = eval-driven model routing; **confirm** (Q2) | S | 3 |
| 5,6,7,8,9,10,12,13,15,16,17,23 | skip for now (you said "not yet") | — | — |

Sizes: S ≈ <1 day, M ≈ 1–2 days, L ≈ 2–4 days of focused work.

All of it stays inside the existing rules: `packages/core` has no I/O; every new field
travels in the packet/report JSON; every number is a rule (deterministic, testable) and the
LLM only adds judgement. Nothing here adds a paid call except the STAR question in the
existing analyzer prompt (same call, a few more output tokens).

---

## 1. Research basis

The point of §1 is that the delivery/nervousness piece (idea 11) and the "infer from
speed and pitch" note (idea 3) must be grounded, and hedged the way the evidence requires.

### 1.1 Pitch variation and "flatness"

- Pitch range is measured on a **logarithmic (semitone) scale** to control for individual
  pitch and sex; it is the standard proxy for expressiveness (Nevler et al., *Neurology*
  2017). Their healthy controls spanned **≈5.8 semitones (SD 2.1)**; reduced range (≈4.3 ST)
  tracked impaired prosody.
- Reduced F0 variability is the acoustic correlate of **monotone/flat** speech across
  several conditions (Compton et al., *Schizophrenia Research* 2018; Jørgensen et al.,
  *Nordic J. Psychiatry* 2023). The app already computes per-phrase `pitchRange` in
  semitones — this is exactly the right feature.
- Against over-claiming: a 2024 review (*Perspectives on Psychological Science*) concludes
  the **mapping from acoustics to emotion is still unclear and broad**. So we present a
  *signal*, never a diagnosis, and never grade accent.

### 1.2 Nervousness / arousal markers

Consistent, cross-referenced findings from public-speaking and social-anxiety studies:

- **More pauses, longer silent pauses, more filled pauses** in more anxious speakers
  (Hofmann et al., *J. Anxiety Disorders* 1997; Lewin et al. 1996). This is the single most
  reproducible behavioural cluster and the app already measures pauses and fillers.
- **Reduced voice variability and more pauses** were among the strongest automatic
  indicators of public-speaking anxiety (Wörtwein et al., ACII 2015; r≈0.83 in their model).
- **Mean/max pitch and the proportion of silent pauses rise with state anxiety**, and fall
  again after treatment (Laukka et al., *J. Nonverbal Behavior* 2008).
- **Shimmer** and F0 associate with anxiety (Teferra et al., *JMIR Mental Health* 2022);
  **jitter** is inconsistent (Teferra 2022 found none; Wang et al., *Brain Sciences* 2025
  found a negative relation). → We do **not** use jitter/shimmer; we do not extract them.
- Speech rate's direction under anxiety is **mixed** (some speakers speed up as a
  self-presentation strategy — Hu et al., *J. Voice* 2026). → treat pace as *arousal*, not
  a fixed "nervous = one direction" rule.

What the app can honestly infer from features it already has (pitch track, word timings,
fills): **pauses (silent and filled), pitch range, pace, time-to-start, repeats**. That is
enough for an arousal/hesitancy/energy read expressed as hedged signals.

### 1.3 Speaking-rate norms

- Conversational median **≈153 wpm**; the middle of natural speech clusters **120–180 wpm**
  (Yap speaking-rate dataset, 54 points / 23 sources; Miller et al. 1976 summarises speech
  texts at 120–180). Normal tolerance **170–260 syllables/min** (Yuan, Liberman & Cieri,
  Interspeech 2006).
- Rate depends on age, turn length and topic — so we keep wide comfort bands and compare a
  speaker to **their own** median across answers, not only to a global band.

### 1.4 STAR as a rubric

The hiring side treats STAR as a **completeness check scored per element**:

- **Situation** — specific, real, with stakes (not "we had a deadline" but "four weeks out,
  two engineers down").
- **Task** — the candidate's **own** responsibility; the tell is the pronoun shift
  "we decided" → "I had to decide". This is directly measurable (count "I" vs "we").
- **Action** — concrete, personal steps a listener could re-enact; most of the answer.
- **Result** — a measured outcome tied to those actions, ideally how they know, plus a
  reflection/lesson.

Sources: Princeton career-services rubric (4-level), Critical AI STAR template (1–5 per
element with anchors), Revarta scorecard (0–3, adds Relevance and Reflection), FirstHR
"score against written anchors". This is why STAR becomes a *graded dimension* (idea 3),
scored S/T/A/R separately and averaged, alongside the delivery measures.

---

## 2. Data-model changes (core types)

New/changed types in `packages/core/src/types.ts` (everything is JSON on the report, so no
migration is needed for report bodies; grades are rows and use new metric names only):

```ts
/** Per-answer STAR presence, 0–3 each, from the analyzer (rule fallback below). */
export interface Star { situation: number; task: number; action: number; result: number;
  /** true when the element is missing — the coaching hook. */
  missing: ('situation'|'task'|'action'|'result')[]; }

/** One hedged delivery observation derived from measured features (idea 11). */
export interface DeliverySignal {
  kind: 'nervous'|'rushed'|'hesitant'|'flat'|'low_energy'|'steady';
  label: string;            // "Reads as a little nervous"
  detail: string;           // "7 pauses, 6.2 fillers/min, pitch tight at 1.8 semitones"
  drill: string;            // one concrete thing to try
}

/** Whole-interview aggregate (idea 2). */
export interface InterviewAggregate {
  answers: number;
  fillerCount: number; fillerPerMinute: number | null;
  medianAnswerLengthMs: number | null;
  medianWpm: number | null; wpmRange: [number, number] | null;
  medianTimeToStartMs: number | null;
  pauses: number; longestPauseMs: number | null; repeats: number;
  pitchRangeST: number | null;          // median phrase pitch range across answers
  flagged: Record<string, number>;      // e.g. { fillers: 2, tooLong: 1 }
  star: Star | null;                    // mean STAR element rounded
  delivery: DeliverySignal[];           // idea 11
}
```

`Report` gains `band: {label, reason}` and `confidence: {level, reason}` (idea 4), and each
`AnswerFeedback` gains `star: Star | null` and `delivery: DeliverySignal[]` (per-answer
signals; the interview-level list lives in the aggregate). All are optional for backwards
compatibility with stored reports.

New grade metrics (rows only, no schema change): `star_situation`, `star_task`,
`star_action`, `star_result`, `delivery_nervous` … so the team/eval view can grade them
like any other measure.

---

## 3. Item-by-item implementation

### 3.1 Idea 1 — answer rewriting diff (S)

**What:** next to the strong-answer `sample`, show the candidate's own transcript and the
rewrite, with the meaningful differences called out ("switches to *I*", "adds a result").

**Where:** new pure function in `packages/core/src/rewrite.ts`:

```ts
export interface RewriteDelta { switchesToI: boolean; weCount: number; iCount: number;
  addsNumber: boolean; addsPlaceholder: boolean; }
export function rewriteDelta(transcript: string, sampleText: string): RewriteDelta
```
Rules: count `\bI\b` vs `\bwe|our|us\b`; `addsNumber` = sample has a digit/[placeholder]
and transcript does not; `addsPlaceholder` = sample has `[…]`. Deterministic, unit-tested.

**UI:** `report.tsx` `SampleDiff` component: two columns (You said / A stronger version),
the original with `we/our` highlighted (reuse the filler `highlight` pattern), and a
one-line "What changed" from `RewriteDelta`. No LLM call.

**Tests:** unit tests for `rewriteDelta` (I/we swap, number added, placeholder added).

### 3.2 Idea 2 — whole-interview measures panel (M)

**What:** a "Across this interview" panel above the answers summarising every measure over
the whole interview, so the user sees habits, not nine per-answer flags.

**Where:** `packages/core/src/aggregate.ts`:

```ts
export function aggregate(answers: AnswerFeedback[]): InterviewAggregate
```
Medians for length/pace/start, totals for pauses/repeats/fillers, `flagged` counts per
measure, median pitch range, mean STAR, and `delivery` (from §3.5). Pure, over the report's
own `AnswerFeedback[]` — works for old reports too.

**UI:** `report.tsx` `AggregatePanel` with tiles (reuse `Tile`): filler rate, typical
length, pace, start, pauses, pitch range; plus a small "flagged in 3 of 6 answers" bar per
measure. Also add the same block to `apps/agent/src/format.ts` `renderReport` (plain text)
so CLI/MCP get it.

**Tests:** `aggregate` on a fixture of two answers (known medians/flags).

### 3.3 Idea 3 — STAR as a graded dimension (L)

**What:** every answer is scored on S/T/A/R (0–3 each) like it is scored on speed and
pitch, shown per answer and averaged for the interview; missing elements become the
coaching hook.

**Where:**
1. **Prompt** (`prompts.ts` `analyzerSystem`/`analyzerUser`): ask for a `star` object per
   answer with four 0–3 integers and a `missing` list; add the rubric anchors from §1.4 to
   the system prompt (one short paragraph). Bump `ANALYZER_PROMPT_VERSION`.
2. **Parse** (`analyzers.ts` `ask`): read `star`, clamp 0–3, derive `missing`.
3. **Rules fallback** (`star.ts`): when the LLM omits it (rules analyzer, or repair
   failed), infer a coarse score so the feature never shows blank:
   - result: 3 if a number/percent in transcript and near the end, else 1–2 by presence of
     "so/which meant/finally".
   - action: `iCount/(iCount+weCount)` scaled, plus past-tense verb density.
   - situation: presence of time/place markers ("when", "last", "at my", "during").
   - task: "I had to", "my job", "responsible", "needed to".
   Deterministic and unit-tested; the LLM score wins when present.
4. **Grade** (`simulator.ts` `saveReportGrades`): add four `star_*` grades per answer
   (source `ai` when from the model, else `rule`), same id scheme.

**UI:** `report.tsx` per-answer a compact `S T A R` four-dot row (filled = present) with a
tooltip of the anchor; the aggregate panel shows the interview STAR average. Eval/team
views already render grades.

**Tests:** parse + clamp; rule fallback on transcripts with/without a number and I-vs-we.

### 3.4 Idea 4 — verdict band + confidence (S)

**What:** a stable, data-derived band ("Strong / Almost there / Fair / Needs work") and a confidence
("low/medium/high") next to the prose verdict, so the score is defensible and not just the
model's mood.

**Where:** `packages/core/src/verdict.ts`:

```ts
export function verdictBand(answers: AnswerFeedback[]): { band: {label,reason}, confidence: {level,reason} }
```
- band word from mean `quality`, the same word the score itself gets (>=4 strong, >=3.5
  almost there, >=2.5 fair, else needs work); the STAR result only changes the reason.
- confidence from evidence volume: number of answers, share with measured timings, whether
  the analyzer listened to audio. Low when few answers or no measures.

**UI:** a badge in the report header; keep the LLM verdict below it.

**Tests:** band boundaries; confidence low with 1 answer / high with 5+ measured.

### 3.5 Idea 11 — delivery / nerves inference from prosody (L)

**What:** turn the numbers we already collect into a short, hedged read of how the answer
*sounded*: nervous, rushed, hesitant, flat, low-energy, steady — each with a drill. This is
the "we measure speed and pitch but never infer" gap.

**Where:** `packages/core/src/delivery.ts`:

```ts
export function deliverySignals(a: AnswerFeedback, baseline?: Baseline): DeliverySignal[]
export function interviewDelivery(answers: AnswerFeedback[]): DeliverySignal[]
```

Rules (thresholds in an exported `DELIVERY` table so they are one place and testable),
each phrased as a signal, never a diagnosis:

- **hesitant / nervous**: `fillerPerMinute > 5` **and** (`pauses.length >= 3` or
  `timeToStartMs > 10_000`), or `repeats.length >= 3`. Detail quotes the counts.
- **rushed**: `wpm > 180` (fast) or (`wpm > 160` and `fillerPerMinute > 5`). Nerves can
  speed speech up (Hu 2026), so this is a *possible* tell.
- **flat**: median phrase `pitchRange < 2.0 ST` (Nevler: controls ≈5.8 ST; <2 reads
  monotone). This is the pitch-inference the review asked for.
- **low_energy**: `wpm < 110` **and** `pitchRange < 2.5`.
- **steady**: none of the above and metrics in band ("Pace and pitch looked settled").
- **Baseline**: when the user has prior interviews, compare pitch range and pace to *their*
  median (from history), not only global bands — rate/pitch vary by person (§1.3).

**Integration:** computed in `aggregate()` and attached to each answer; the existing
`HybridAnalyzer` gets a one-line instruction: "the measured delivery signals are in the
packet; comment on them, do not contradict them." Kapable/Pitch tiles already show the
raw numbers; the signals add the *meaning*.

**UI:** per-answer small chips ("Reads as a little nervous — 7 pauses, 6 fillers/min") and
the interview-level delivery read in the aggregate panel. Copy is hedged ("suggests", "often
reads as"), no accent grading.

**Tests:** each signal fires on a crafted `Measures`; steady on a clean answer; phrasing
never asserts diagnosis (snapshot of labels).

### 3.6 Sequencing within Phase 1

`rewrite.ts` → `aggregate.ts` → `star.ts` → `verdict.ts` → `delivery.ts` are all pure and
testable before any UI. Then wire types → analyzer prompt/parse → simulator grades →
report UI → CLI render. One `npm run check` gate at the end of Phase 1.

---

## 4. Phase 2 — history and quality

### 4.1 Idea 14 — progress over time (M)

**What:** History stops being a flat list and gains a trend: filler rate, typical answer
length, pace, time-to-start and overall score across the user's interviews, so practice
shows movement.

**Where (server):** new `Simulator.historySummary(account)` returning one compact row per
interview:

```ts
interface TrendPoint { id: string; startedAt: string; mode: InterviewMode;
  score: number | null; fillerPerMinute: number | null; answerLengthMs: number | null;
  wpm: number | null; timeToStartMs: number | null; }
```
Built from `turnsAndReports(ids)` (batched, 1–2 queries) + `aggregate()` on the latest
ready report's answers. New route `GET /api/history/summary`. Computed once, cheap.

**Where (UI):** `history.tsx` adds a `Trends` strip above the table: a small inline SVG
sparkline per metric (last ~20 interviews), with the current value and the direction vs the
previous session. Pure client chart, no dependency.

**Tests:** `historySummary` shape; a user with 2 reports gets 2 trend points with the
right medians.

### 4.2 Idea 18 — quality dashboard on /eval (M)

**What:** the eval screen already shows per-run judge/human scores; add the aggregate
picture that makes report quality defensible: judge↔human agreement, quote-verification
rate, and a per-analyzer/commit rollup.

**Where:** compute client-side from the existing `EvalBoard` (no new paid calls):
- **Agreement**: share of runs where `|judge.score − review.overall| <= 1`.
- **Quote grounding rate**: for each run, share of `report.answers[].quotes[0]` that appear
  in `packet.answers[].transcript` (same normaliser as `quoteAppearsIn`).
- **Rollup**: group runs by `analyzer`/`commit`; show avg judge, avg human, n, agreement %,
  mean cost. Small pure helpers in `apps/web/src/lib/evalStats.ts`, unit-tested.

**UI:** `eval.tsx` gains a `QualityHeader`: 4 tiles (runs, judge avg, human avg, agreement)
plus a per-analyzer table. No server change.

**Tests:** `evalStats` on a fixture board (agreement, grounding, rollup).

### 4.3 Idea 22 — quick 1-question practice (S)

**What:** a low-friction entry: one question, ~90 seconds, straight in — for a commute or a
coffee break. The stepper already allows 1; this is a shortcut + copy.

**Where:** `setup.tsx` — a secondary button "Quick practice (1 question)" that calls
`api.start({ targetRole, mode: 'practice', questions: 1 })` and navigates to live.
`History`/home copy gets one line pointing at it.

**Tests:** covered by existing start tests (questions:1 already valid); add one assertion
that `questions:1` completes after one answer.

---

## 5. Phase 3 — speed, cost, and erasure

### 5.1 Idea 24 — stream the report (L, staged)

**Why staged:** the report is one long JSON generation; today the user watches a spinner for
10–50 s. True token streaming needs every provider adapter to speak SSE.

- **Stage A (this pass):** an SSE endpoint `POST /api/interviews/:id/report/stream` that
  emits `event: phase` (`reading`, `analyzing`, `saving`), an `event: token` with model
  deltas **when the provider can stream**, and a final `event: report` with the full object.
  `report.tsx` uses `fetch` + `ReadableStream` (EventSource can't POST) and renders tokens
  in the generating card, then swaps to the rendered report.
- **Stage B (documented, not this pass):** extend `AnthropicLlm` and `GeminiLlm` streaming
  so every provider emits tokens; today only the OpenAI-compatible path (OpenRouter, which
  production uses) streams.
- **LlmStrategy change:** add optional `completeStream?(req, onDelta)`; `HybridAnalyzer`
  uses it when present and the caller asked to stream; otherwise unchanged. Cost accounting
  reads the same `usage` on the final chunk.

**Tests:** the stream endpoint yields ordered phases then one report; a provider without
`completeStream` still produces a correct report over the stream.

### 5.2 Idea 25 — provider fallback chain + per-account cost budget (M)

**Fallback:** `registry.ts` builds a `FallbackLlm` around an ordered list (primary then
`LLM_FALLBACKS`, e.g. `openrouter,gemini`). It tries each provider; on a transient error
(429/5xx, already classified by `isTransient`) or timeout it moves to the next, logging
which one answered. Reuses `loggedLlm` inside.

**Cost budget:** add `config.dailyCostUsd` (default **$2**, team/dev exempt) and
`repo.costTodayByOwner(ownerId, sinceIso)` (join `ai_calls`→`interviews` where
`step != 'eval'`). Checked before `start` and before a report run; over budget → the
existing `rate_limited` error with a plain message and a reset time. Config var
`DAILY_COST_USD`.

**Tests:** fallback switches on a mocked 503 and stops at the first success; budget blocks
when the summed cost exceeds the cap.

### 5.3 Idea 26 — self-serve data erasure (M)

**What:** close the "Delete removes nothing" gap with a real, irreversible "Delete all my
data" that also removes recordings.

**Where:** `BlobStore` gains `remove(key)` and `removePrefix(prefix)` (R2 `delete`+
`list`; filesystem `rm`). `repo.purgeOwner(ownerId)` deletes the owner's interviews and
cascades turns/reports/grades/ai_calls/events in one `batch`, then the simulator deletes
their `audio/<interviewId>/…` blobs. Route `POST /api/me/erase` (confirm token in body),
button behind a typed confirmation on a small account/settings area. Note in the privacy
notice that this now erases rather than hides.

**Tests:** after erase, the account has no interviews, no ai_calls, and the blob store
reports the recordings gone; a second account is untouched.

### 5.4 Idea 28 (assumed) — eval-driven model routing (S)

If confirmed as "eval-driven routing": a small config that picks the report/audio analyzer
model by interview length and a target cost, using the eval board's per-commit numbers; no
new UI. Otherwise replaced by whatever #28 was meant to be (see Q2).

---

## 6. Gates, sequencing, rollback

- Phase 1 → `npm run check` (typecheck + 80+ tests + web build), commit, push.
- Phase 2 → same gate, commit, push.
- Phase 3 → per item; streaming and fallback get their own commits.
- Every new pure module (`rewrite`, `aggregate`, `star`, `verdict`, `delivery`, `evalStats`)
  lands with unit tests before it is wired in.
- Rollback: each phase is one commit; the report/packet fields are additive, so an old
  stored report still renders (missing STAR/delivery shows nothing rather than breaking).

## 7. Open questions (blocking the ambiguous items only)

1. **#24 streaming:** accept staged SSE (phases everywhere, token streaming on the
   OpenRouter path now, other providers later), or wait until every provider streams?
2. **#28:** my list ended at 27 — did you mean #27 (eval-driven model routing), or a
   different item? Nothing gets built there until you confirm.
3. **#6–10 "b not yet":** confirm we skip pressure modes, panel interviewers, company/role
   profiles, adaptive difficulty and case interviews for now.
4. **#26 erasure:** is a self-serve, irreversible erase (recordings included) acceptable, or
   should it stay staff/request-only?
5. **#25 budget:** per-account daily AI budget default — **$2/day**, team and dev exempt?
6. **Delivery wording:** confirm the hedged phrasing ("suggests", "often reads as") and no
   accent/confidence grading, per §1.1–§1.2.

Everything in Phase 1 (items 1, 2, 3, 4, 11) is unambiguous and can start immediately once
you answer 6 (wording); the rest waits on 1–5.
