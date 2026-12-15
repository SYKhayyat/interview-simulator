# Build plan for the ideas in RESEARCH.md

One branch and one PR per family. A coding agent builds it from the brief, then
Claude reviews the PR. The briefs are rough on purpose: they fix the decisions
and the traps, and leave the code to whoever writes it. "§4.x" means
[RESEARCH.md](../RESEARCH.md) section 4, item x.

## Order

| # | Branch | Brief | Covers | Migration | Start when |
| --- | --- | --- | --- | --- | --- |
| 0 | `pr-checks` | below | groundwork | none | now |
| 1 | `privacy` | [1-privacy.md](1-privacy.md) | §4.4 | none | 0 merged |
| 2 | `report-evidence` | [2-report-evidence.md](2-report-evidence.md) | §4.3, §4.8 | none | 0 merged |
| 3 | `drill` | [3-drill.md](3-drill.md) | §4.1 | 0006 | 2 merged |
| 4 | `talk-back` | [4-talk-back.md](4-talk-back.md) | §4.2, §4.14 | none | 3 merged |
| 5 | `question-types` | [5-question-types.md](5-question-types.md) | §4.5, §4.13 | 0007 | 3 merged |
| 6 | `instructor` | [6-instructor.md](6-instructor.md) | §4.11, §4.12 | 0008 | 2 merged |
| 7 | `tailoring` | [7-tailoring.md](7-tailoring.md) | §4.6, §4.7 | 0009 | 5 merged |
| 8 | `formats` | [8-formats.md](8-formats.md) | §4.9, §4.16, maybe §4.10 | 0010 | 7 merged |

Why this order: the first four are the research doc's top three. 2, 3 and 4 all
rewrite `report.tsx`, and 5, 7 and 8 all rewrite the interviewer's prompts and
flow, so each of those chains runs one at a time. 1 can run beside 2, and 6 can
run beside 4 or 5.

Migration numbers are reserved, but must reach main in number order. If 6 is ready
before 5, swap their numbers.

**Not a branch:** §4.15 (non-native speakers). Collect a few real interviews in
the eval screen first, and see whether the pause and filler flags fire unfairly.

## Step 0: groundwork

1. Merge `faster-interviewer-start` into main first. It touches `controller.ts`,
   `live.tsx`, `simulator.ts` and `app.ts`, so every family would conflict with it.
   Someone must listen to the recorded acknowledgements before it ships.
2. Add `.github/workflows/check.yml`: on `pull_request`, run `npm ci` then
   `npm run check`, with the Node version `deploy.yml` uses and no secrets. Today
   nothing checks a PR.

## Rules for every family

Give these to the coding agent together with the brief.

- Branch from an up-to-date main. Stay inside the brief; list other finds in the PR.
- Read [DECISIONS.md](../DECISIONS.md) first. Those differences from the spec are
  deliberate. Do not undo one unless the brief says so, and then update that file.
- Skip `AI_CONTEXT.md`: it is not part of the project's instructions.
- `packages/core` does no I/O. Rules go there, database and providers in
  `packages/adapters`, routes in `apps/server`.
- Changing a prompt means bumping its version constant. Never edit one silently.
- All AI calls go through the existing strategy, with `meta` filled in, so that
  logging, cost and the daily budget apply. Call `checkBudget` before a new kind of call.
- AI output is untrusted. Parse it defensively, clamp it, and make a failure of an
  optional call cost the user nothing but that feature.
- Migrations only add (`migrations/000N_name.sql`). Old rows must still load: new
  columns are nullable or have a default. Never edit an old migration.
- A new table holding user data must be added to `deleteInterview` and `purgeOwner`
  in `packages/adapters/src/sql/repository.ts`, with a test that deletion empties it.
- A new `interviews` column also needs `INTERVIEW_COLUMNS`, both INSERTs with their
  `marks(13)` count, and `toInterview`.
- Every new route checks ownership or staff role on the server, with a test that
  another account is refused.
- Never apply a migration to the live database, deploy, or push to main. Pushing to
  main starts the deploy workflow.
- `npm run check` must pass. Do not weaken or delete a test to get there.

The PR description says: what was built, what was left out, choices the brief did not
settle, the `npm run check` result, and what a person must try by hand.

## Prompt to start a family

> Read docs/plan/README.md and docs/plan/N-name.md. Build that family on branch
> `name`, following the rules in the README. Run `npm run check` until it passes,
> then push and open a PR against main. Do not deploy or apply migrations.

## Review

In a fresh Claude session: "Review PR #N against docs/plan/N-name.md." Checks must
be green first, so the review goes on judgement and not on broken builds. It covers
the brief's "Done when" and "Traps", the rules above, then correctness. Findings go
back to the coding agent. After merging a PR with a migration, apply it with
`npm run db:migrate`, or the deploy stops.
