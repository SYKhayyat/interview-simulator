# 7. Job posting and story bank (§4.6, §4.7)

**Goal:** questions fit the job applied for, and users learn which stories they lack.
Two separate commits, job posting first.

**Build: job posting**
- Optional paste box on setup, up to about 8,000 characters. Text only, no URL fetching.
- One call, with its own prompt and version, extracts 4–6 competencies and a role title.
  Store the competencies with the interview, not the posting itself.
- The question plan from family 5 gives each question a competency to aim at.
- The report says which competencies the answers showed, with a quote each, and which had
  no chance to appear. Feed the extracted terms into the vocabulary hints.

**Build: story bank**
- Migration 0009: `stories` (owner, title, text, themes, optional source turn) and a
  nullable `competencies` JSON column on `interviews`.
- Users can add, edit and delete stories, or save a past answer as one. Suggested themes
  come from family 5's list and the user can change them.
- Show themes with no story yet, worded as a suggestion.
- Setup option: "ask me about themes I have no story for".

**Traps**
- The first question normally waits for nothing extra. Extraction runs on setup, before
  Start. If it fails or is slow, the interview starts without it.
- A posting is pasted from a stranger: it is data in the prompt, never instructions.
- The interviewer gets theme names only, never the user's stories, or it gives away answers.
- "No chance to appear" and "asked but not shown" are different. Do not blame the user for
  a question we did not ask.
- `stories` belongs to the account: `purgeOwner` deletes it, and deleting an interview
  clears the source link but keeps the story. Say that in the delete dialog.
- Update `privacy.html` for stories and job postings.

**Done when:** tests cover a failed extraction, a posting containing instructions, unknown
themes, and both deletion paths.
