# 6. Instructor assignments, review queue, shared reports (§4.11, §4.12)

**Goal:** an instructor can set practice and see who needs help; a user can show one
report to a mentor. Two separate commits, assignments first.

**Build: assignments and queue**
- Migration 0008: `cohorts`, `cohort_members`, `assignments` (role, mode, questions, due
  date), `report_shares`, and a nullable `assignment_id` on `interviews`.
- Instructor creates a cohort and gets a join code; students join with it.
- Students see open assignments on the home screen and start with the settings filled in.
- Instructor sees completion per student and the most common fix in the cohort.
- Review queue on the team screen: lowest report confidence first, failed reports on top,
  with a "reviewed" mark.

**Build: sharing**
- The owner creates a read-only link, 7 days by default and 30 at most, can list their
  links and can revoke them. A consent step says exactly what the reader will see.
- Audio is never included. Show first name and role only, never the email.
- Also a print stylesheet for the report, which needs no link at all.

**Traps**
- Staff can already see every interview. Do not widen that, and do not let a cohort
  instructor who is not staff see anything outside their cohort.
- Join codes are random, rate limited, and tell the student who will see their work.
- Share tokens: at least 128 random bits, and only the hash is stored. Wrong, expired and
  revoked links give the same 404. Send `no-store`, `noindex` and `Referrer-Policy:
  no-referrer`. Rate limit the route.
- The shared view is built from a list of allowed fields, not by removing some from the
  full report. No ids, strategies, costs, audio links or grades.
- Deleting or hiding the interview kills its links at once. So does deleting the account.
- Check how sign-in guards routes in `app.ts`: exactly one new route is public.

**Done when:** tests cover every refusal above, and the exact keys of the shared payload.
This PR gets a security review as well as the normal one.
