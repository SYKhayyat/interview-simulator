# Research: what to build next

Market, user and evidence research behind the proposals below, December 2026,
checked against the code on `main` (f6311fa).

**How to read this.** Every claim is labelled by how strong its source is:

- **[code]**: checked in this repository.
- **[primary]**: a paper, official documentation or the vendor's own page.
- **[secondary]**: journalism, or a university page.
- **[vendor]**: a competitor's or seller's blog. It has a motive, so treat it as a hint.

Reddit could not be read directly: reddit.com and old.reddit.com refuse
automated fetches, and the Arctic Shift archive API rejected every query
tried. Reddit posts were read through the PullPush archive, where 2 of 6
searches answered (§2.5), and through news coverage of threads. It is
anecdote, not a survey.

---

## 1. Where the app stands today

What the app already does **[code]**:

- **Interviewer.** An LLM interviewer (DeepSeek via OpenRouter) fits each
  question to the free-text target role. It rotates through behavioral themes
  (teamwork, conflict, failure, leadership, deadlines, initiative, ambiguity)
  without repeating one, and asks follow-ups that refer to a specific detail
  of the answer (`packages/core/src/prompts.ts`). The 10-question scripted
  bank in `interviewers.ts` is only the no-AI fallback.
- **Report.** Rule-based measures (fillers, length per question, pace,
  pauses, time to start), STAR coverage, quotes checked against the
  transcript, a confidence field on the verdict (`verdict.ts`), and a sample
  rewrite of one answer (`rewrite.ts`).
- **Around the interview.** A history with sparklines, practice and interview
  modes, a 1-question quick practice, a team view for instructors, a consent
  notice, self-serve erasure, a record of every AI call, and an LLM-judge
  eval screen.
- **Accent.** The app never grades accent. This is a written rule in
  `delivery.ts` and the prompts.

Limits that shape any product promise **[code]**:

- **Daily caps.** 10 main questions, 20 reports and about $2 of AI spend per
  account per day (`DEFAULT_CONFIG`, `DAILY_QUESTIONS`). The app is free, but
  it is **not unlimited**. Every feature below that adds LLM calls has to
  fit inside that budget.
- **Provider training is not turned off.** Audio goes to Deepgram (speech to
  text and the interviewer's voice), and text goes to OpenRouter. The code
  sets neither Deepgram's `mip_opt_out=true` nor OpenRouter's no-training
  data policy.
- **The privacy page is out of date.** `public/privacy.html` still names
  "Google Gemini" as the AI provider.

Gaps **[code]**:

- Only behavioral "tell me about a time" questions are asked.
- There is no job-description or resume input.
- "Practice again" links to a fresh, unrelated interview
  (`report.tsx:192`).
- Nothing compares one attempt at a question with the next.
- A start that takes more than 10 s is flagged as a problem in the measures
  and the fixes (`measures.ts:8`, `analyzers.ts:43`).
- Evidence and details sit in nested `<details>` blocks on the report.

---

## 2. What the research shows

### 2.1 The market

- **Google Interview Warmup is gone.** Google's free, no-signup practice tool
  now redirects to a tips page that points to Gemini Live. Sources agree it
  closed in 2026, most say around April, with no formal announcement found
  **[vendor/secondary]**
  ([Final Round](https://www.finalroundai.com/blog/google-interview-warmup-discontinued-alternatives),
  [ResumeHog](https://resumehog.com/blog/posts/july-2026-tool-reviews-yoodli-forage-and-the-fall-of-google-warmup.html),
  [grow.google](https://grow.google/interview-warmup)).
  Career centers that linked to it
  ([Penn](https://careerservices.upenn.edu/resources/interview-warmup/))
  have lost a free resource.
- **Yoodli.** It is strongest on delivery: fillers, pace, tracking progress.
  Its free tier is reported as 5 roleplays *lifetime*. Pro is about $8/mo
  billed annually with about 10 roleplays a week, and Advanced is about
  $20/mo for unlimited **[secondary/vendor]**
  ([Techpresso](https://academy.techpresso.co/reviews/is-yoodli-worth-it),
  [G2](https://g2.com/products/yoodli-inc-yoodli/reviews)).
  - Its privacy page says data is not used for AI training on its advanced
    and enterprise plans **[primary]** ([yoodli.ai/privacy](https://yoodli.ai/privacy)).
  - The earlier draft of this doc spoke of a Toastmasters "privacy backlash".
    The only source was an unsourced aggregator page, so it was removed.
- **Final Round AI and similar.** These sell practice and live-interview
  copilots. Their most common complaints are price and cancellation
  **[vendor]**
  ([Trustpilot](https://ie.trustpilot.com/review/finalroundai.com),
  [G2](https://www.g2.com/products/final-round-ai/reviews)).
- **What practice tools hear from users.** People find AI practice "not
  realistic but helpful compared to no mock". The doubt they repeat is
  whether the feedback is specific enough to change a real interview
  **[secondary, anecdotal]**
  ([Blind](https://www.teamblind.com/post/anyone-here-tried-interview-ai-practice-tools-worth-it-or-overhyped-22wuiifa),
  [Blind](https://www.teamblind.com/post/how-effective-is-ai-interview-help-looking-for-real-experiences-bn0czzbr)).
  We found no survey that ranks complaints, so "generic feedback" is a
  recurring worry, not a proven #1.

### 2.2 Hiring is adopting AI and async screens, and candidates dislike them

- **How common AI interviews are.** Estimates range from about 18% to 34% of
  US employers, depending on the survey and how "AI interview" is defined.
  - A June 2026 Resume Genius poll of 1,000 hiring managers: 18% use
    AI-assisted video interviews, and 23% use automated pre-screens
    **[secondary]**
    ([Resume Genius](https://resumegenius.com/blog/job-hunting/ai-impact-on-hiring-2026),
    [CPA Practice Advisor](https://www.cpapracticeadvisor.com/2026/03/03/8-in-10-hiring-managers-say-they-use-ai-during-the-recruitment-process/179155/)).
  - The "67%" figure in the earlier draft came from a vendor and was removed.
- **Async interviews drive applicants away.** In a field experiment with over
  3,000 applicants, randomly assigned asynchronous audio or video interviews
  deterred **44–53%** of applicants from continuing, against 9% for a live
  Zoom interview. The drop included the most qualified applicants and was
  largest for women. The cause was perceived unfairness and competitiveness
  **[primary]**
  (Avery, Ip, Leibbrandt & Vecci,
  [Monash WP 05-26, 2026](https://www.monash.edu/__data/assets/pdf_file/0009/4296042/wp05-26.pdf)).
- **Candidates say the same.**
  - A Reddit post in r/jobsearchhacks with more than 31,000 upvotes advised
    refusing one-way video interviews and asking for a 15-minute call
    instead **[secondary, anecdotal]**
    ([Daily Dot](https://dailydot.com/redditor-says-job-seekers-should-skip-one-way-video-interviews-it-was-one-of-the-best-decisions-i-made)).
  - In one report, candidates who described themselves as neurodivergent or
    socially anxious all said they hated the format **[secondary]**
    ([ERE](https://www.ere.net/articles/is-a-video-interview-an-interview-if-its-asynchronous)).
- **Cheating pushes employers toward probing.** Candidates read AI-written
  answers during video interviews, so employers are moving toward
  verification, in-person rounds and follow-up probing **[secondary]**
  ([The Atlantic, "Job Interviews Are Broken", via AOL](https://www.aol.com/articles/people-using-ai-cheat-job-195944140.html),
  [Wharton](https://knowledge.wharton.upenn.edu/opinion/cheating-in-hiring-its-a-messy-expensive-ai-world/)).
- **Regulation.** Facial and tone analysis in scoring is legally risky: NYC
  Local Law 144 (bias audits), the Illinois AI Video Interview Act (notice
  and consent), and the EU AI Act, which classes hiring AI as high-risk.

### 2.3 Evidence on what works

- **Structured interviews predict job performance best of the common
  methods.** The revised mean validity is r = .42, against about .19 for
  unstructured interviews. The spread between studies is wide (±.24)
  **[primary]**
  (Sackett et al. 2022, *J. Applied Psychology* 107(11);
  [SIOP summary](https://www.siop.org/tip-article/is-cognitive-ability-the-best-predictor-of-job-performance)).
  Behavioral and situational questions are both standard parts of a
  structured interview.
- **The opening minutes matter.** Rapport built early predicted later
  evaluations and job offers (Barrick, Swider & Stewart 2010, *JAP*)
  **[primary]**.
- **Reappraising nerves as excitement** ("I am excited") improved
  performance more than trying to calm down (Brooks 2014, *JEP: General*)
  **[primary]**. Interview anxiety is measurable and lowers performance
  (McCarthy & Goffin 2004) **[primary]**.
- **AI practice improves performance, but the anxiety effect is
  unconfirmed.** In a quasi-experimental study with ESL students, AI
  practice groups improved their mock-interview performance. They *said*
  they felt less anxious, but the anxiety scale and heart rate showed no
  significant drop **[primary]**
  ([Columbia dissertation](https://academiccommons.columbia.edu/doi/10.7916/nqdq-re66)).
  A randomized trial with nursing students is registered, with no results
  yet ([NCT07061132](https://clinicaltrials.gov/study/NCT07061132)).
  So we should not market "cures anxiety".
- **Dialogic feedback beats one-way feedback.** Conversate, an LLM practice
  app, let users annotate their own answers and then *discuss* the feedback
  with the AI. In a 19-person study, users said this made them feel less
  judged, let them disagree, and curbed excessive self-criticism
  **[primary]**
  (Daryanto et al., [arXiv 2410.05570](https://arxiv.org/abs/2410.05570),
  ACM DOI 10.1145/3701188). The study is small, but the design is directly
  usable here.
- **Accent bias is real; the evidence on pauses is mixed.**
  - A meta-analysis found that standard-accented candidates are rated more
    hireable, more so for jobs that involve a lot of communication, and
    that comprehensibility did not explain the gap **[primary]**
    ([PSPB 2022](https://journals.sagepub.com/doi/10.1177/01461672221130595)).
    This supports the existing never-judge-accent rule.
  - On pauses, listeners judged long pauses as less fluent in native *and*
    non-native speakers alike (van Os et al. 2020) **[primary]**. We found no
    study isolating non-native pause length in interviews. So any ESL
    threshold change should be tested, not assumed.
- **Practicing out loud and preparing a few stories** to cover the common
  behavioral themes is standard career-center advice. Advisers and
  candidates repeat it **[secondary]**
  ([Yale OCS](https://ocs.yale.edu/blog/2025/11/19/what-i-heard-from-hr-practice-practice-practice/),
  [Duke](https://careerhub.students.duke.edu/blog/2022/10/05/how-to-respond-to-so-tell-me-about-yourself-in-a-job-interview/)).
  It is practitioner advice, not an experimental finding.

### 2.4 Career centers

- **Staffing.** NACE's 2022 benchmark put the average at about 2,263 students
  per professional career-services staff member **[secondary, via vendor]**
  ([Prentus](https://prentus.com/blog/career-services-ai-transformation)).
- **How centers use AI tools.** They use them as a first pass before human
  time, not instead of it:
  - Middlebury launched Big Interview
    ([Middlebury](https://www.middlebury.edu/center-careers-and-internships/cci-launches-big-interview-new-ai-powered-interview-practice-tool)).
  - FAU blends AI with human coaching
    ([FAU](https://www.fau.edu/newsdesk/articles/careercenterpreparesstudents)).
  - One counselor sees students in person only after they have practiced
    with a bot (Chronicle, Dec 2026) **[secondary]**.
- No independent data on waitlists was found. The earlier draft's "waitlists
  no team could clear" quote came from a vendor and was removed.

### 2.5 Reddit, through the PullPush archive

A thin sample. Only the r/cscareerquestions "mock interview AI" search and
the r/jobs "interview practice" search returned data. The Yoodli, HireVue,
r/interviews and comment searches timed out. Most matching posts have low
scores, some were later deleted, and none names a specific practice tool.
**[anecdotal]**

- **AI mocks expose vague answers.** One poster found an AI mock interviewer
  exposed how often their STAR stories said "we" instead of "I"
  ([r/cscareerquestions, May 2026](https://reddit.com/r/cscareerquestions/comments/1thhuv2/i_just_realized_how_much_my_star_answers_were/),
  later deleted). Our interviewer already probes "I" vs "we" **[code]**.
- **Recordings reveal habits.** A candidate who kept reaching final rounds
  reviewed their recordings and found they over-explained and thought aloud
  too much. They wanted live mocks where the coach *interrupts* when they go
  off track. Human coaching they priced at $300–500 a week, with big firms
  near $10k
  ([r/cscareerquestions, Jul 2026](https://reddit.com/r/cscareerquestions/comments/1uweaug/made_multiple_final_rounds_since_january_looking/)).
- **Scripted answers backfire.** A recruiter says candidates who rehearse the
  same scripted lines often can't recall a line of their own CV when asked
  about it
  ([r/jobs, Oct 2026](https://reddit.com/r/jobs/comments/1x1ered/this_question_is_for_job_seekers_please_share/)).
- **AI practice gets recommended for weak speakers.** "Use AI to practice mock
  interviews as well, especially if you have weak speaking/presenting
  skills", alongside a running doc of weaknesses reviewed daily
  ([r/cscareerquestions, Aug 2026](https://reddit.com/r/cscareerquestions/comments/1vznroy/got_an_offer_2026/)).
- **One post's wish list** for a mock tool: voice practice, specific
  feedback, tailoring to the role, and a fair price
  ([r/cscareerquestions, Mar 2026](https://reddit.com/r/cscareerquestions/comments/1s0qrc2/what_to_actually_look_for_in_a_mock_practice/)).

These fit the plan rather than change it:

- The answers-compared-over-time and "weakness doc" habits support the drill
  loop (§4.1) and per-type history (§4.13).
- The interrupt wish suggests an optional nudge in practice mode (§4.16).
- The scripted-answer warning is an argument for follow-ups that go off
  script (§4.6, §4.10).

---

## 3. Problems we can solve

1. **"Practice again" isn't practice.** Deliberate practice means repeating
   the same skill with feedback. Our report names a fix, then sends the user
   to an unrelated new interview. Nothing shows whether the fix worked.
2. **Feedback is a verdict, not a conversation.** Users can't say "that's not
   what I meant", can't rate themselves, and can't ask why. The research on
   dialogic feedback (Conversate) says that is what makes feedback feel fair
   and get used. It is also the best answer to "AI feedback is generic".
3. **Our evidence is hidden.** Quotes checked against the transcript and
   rule-based measures are our strongest answer to distrust. They sit inside
   collapsed `<details>` blocks.
4. **Only one question type.** Real interviews also have:
   - the opener ("tell me about yourself", where first impressions form);
   - motivation ("why us");
   - situational questions ("what would you do if…", part of structured
     interviews);
   - the candidate's own questions at the end.
5. **Questions fit a role name, not a posting.** The interviewer adapts to
   "Software intern" but not to the competencies a real job ad lists.
6. **Nothing prepares the stories.** The slow-start fix already says "prepare
   four or five stories", but there is no place to build them, and no way to
   see which common themes have no story yet.
7. **Pausing is treated as a fault.** A start over 10 s is flagged, yet
   taking a moment to think is normal. The flag should coach ("a pause is
   fine; prepared stories make starting easier"), not penalise.
8. **Candidates dread async screens, and many abandon them.** The 44–53%
   drop-out is the employer's problem, but a candidate who has rehearsed the
   format faces less unknown. Whether practice reduces drop-out is untested.
9. **The privacy story can't be told yet.** "We don't let anyone train on
   your voice" would be a real difference from the market. It needs the two
   provider settings turned on and the privacy page corrected first.
10. **Instructors see results, not priorities.** The team view shows
    interviews after the fact. There is no assignment, and nothing points
    them to the reports where a human review matters most.

---

## 4. Features we can introduce

Rough cost is noted: **free** means no new AI calls; **+LLM** means it adds
calls inside the daily budget.

1. **Answer it again (drill loop)**: free to cheap. From any fix on the
   report, one click asks the same question again (or a close variant) and
   records a new answer. The report then shows the old and new attempts side
   by side: fillers, length, STAR parts, pace. The measures are rule-based,
   so the comparison is honest. It needs no new AI except an optional
   one-answer report.
2. **Talk back to the feedback**: +LLM, small. After the report, the user can:
   - rate each answer 1–5 before seeing our score (self-calibration);
   - mark a point "I disagree" or "what do you mean?";
   - get a short reply that cites the transcript.

   We store the self-ratings and disagreements as eval data: they are free
   labels for the judge loop.
3. **Evidence first on the report**: free. Put the transcript quote and the
   measured number next to each claim, open by default. Move the long
   explanations behind disclosure instead.
4. **Privacy you can state**: free, prerequisite to marketing.
   - Add `mip_opt_out=true` to Deepgram requests.
   - Set `provider.data_collection: "deny"` on OpenRouter calls (or the
     account setting).
   - Fix `privacy.html` (it still says Gemini).
   - Then say on the notice screen: "Your recordings are never used to train
     AI models."
   - Check that DeepSeek has a non-training endpoint on OpenRouter, or the
     deny setting may leave no route for that model.
5. **Question-type mix**: +LLM, prompt work.
   - An opener turn ("tell me about yourself") and one motivation question
     in interview mode.
   - Situational questions ("what would you do if…") alongside behavioral
     ones.
   - A closing turn where the candidate asks a question and gets brief
     feedback on it.
6. **Job posting → interview**: +LLM, one extraction call per interview.
   - Paste a job ad, and one call extracts 4–6 competencies.
   - The interviewer targets them, and the report says which ones the
     answers showed.
   - It also feeds the existing vocabulary hints.
7. **Story bank and theme coverage**: free storage, +LLM tagging.
   - The user saves 4–6 stories, tagged by theme. Past answers can be tagged
     automatically.
   - The report shows themes with no story yet ("no conflict story yet").
   - The interviewer can ask about uncovered themes.
8. **Kinder pause coaching**: free.
   - Reword the slow-start fix to say a pause is fine.
   - Consider raising or dropping the "slow start" problem score while
     keeping the measured time visible.
   - Add an optional 30-second "say 'I am excited'" card before a real
     interview (Brooks 2014).
9. **Async one-way mode**: free to +TTS.
   - The question is shown and spoken, then a thinking countdown, then a
     timed recording with no follow-ups. This is the HireVue-style format.
   - Add a short checklist for talking to a camera.
   - Present it as "know the format before you face it", not as gaming
     the screen.
10. **Pushback persona**: +LLM, prompt only.
    - The skeptical interviewer challenges claims ("what part of that was
      you?"). That is the probing employers now use against memorised
      answers.
    - This reopens a decision in `PLAN-REPORT-INTELLIGENCE.md` §7 Q3
      ("skip pressure modes… for now"), so it needs the user's say-so.
11. **Instructor assignments + review queue**: free.
    - Assign a role, length and due date to a cohort.
    - Show completion and the most common fix.
    - Rank interviews by low report confidence, so a human reviews where
      the AI is least sure. The confidence field already exists.
12. **Shareable report**: free. An expiring read-only link or a print view
    for a mentor or adviser. Audio is excluded by default, and sharing needs
    explicit consent.
13. **Per-question-type history**: free. Group answers by theme in history,
    for example "failure questions: fillers 9→4/min, result stated 1→3 times".
14. **Hear the stronger answer**: TTS cost. Play the sample rewrite in the
    interviewer's voice.
15. **Non-native speakers**: test first. Language choice for interviewer,
    speech to text and voice is a larger project. The cheap step is to
    collect a few ESL interviews in the eval screen and check whether the
    pause and filler flags fire unfairly before changing thresholds.
16. **Off-track nudge (practice mode only)**: free.
    - When an answer runs well past the expected length for its question,
      the interviewer politely cuts in ("Let me stop you there. What was
      the result?").
    - It trains concision live, as a coach would (§2.5).
    - Never in interview mode, which should stay realistic.

---

## 5. What not to build

- **A live-interview copilot.** It is a detection arms race that employers
  are fighting. It contradicts "for practice, not to replace a real
  interviewer". And it would destroy the trust story in §4.4.
- **Facial or tone scoring.** It carries legal risk (NYC LL144, Illinois
  AIVIA, EU AI Act). Accent bias in hiring is documented, and the app's
  never-judge-accent rule is right.
- **Training on recordings, or "unlimited" in the copy.** The first breaks
  the privacy promise. The second is false while the daily caps exist.
- **Anxiety claims.** Self-reported relief is real, but measured anxiety
  didn't drop in the one controlled study found. Say "practice the format
  so it's less unknown", not "beat your nerves".

---

## 6. If you only build three

1. **Answer it again (§4.1).** It closes the practice loop, needs almost no
   new AI, and the comparison is honest because the measures are rule-based.
2. **Talk back to the feedback + evidence first (§4.2, §4.3).** It is the
   research-backed answer to "AI feedback is generic". The self-ratings also
   become eval labels.
3. **Privacy you can state (§4.4).** It is about an hour of work, the claim
   is true once done, and it is the clearest difference from paid tools now
   that Warmup is gone.

Next in line: question-type mix (§4.5) and instructor review queue (§4.11).

---

## Sources not linked inline

- Barrick, Swider & Stewart (2010), "Initial evaluations in the interview",
  *Journal of Applied Psychology* 95(6).
- Brooks (2014), "Get excited: Reappraising pre-performance anxiety as
  excitement", *Journal of Experimental Psychology: General* 143(3).
- McCarthy & Goffin (2004), "Measuring job interview anxiety", *Personnel
  Psychology* 57(3).
- van Os, de Jong & Bosker (2020), on pause and fluency perception in native
  and non-native speech.
- Deepgram Model Improvement Program and `mip_opt_out`:
  [developers.deepgram.com](https://developers.deepgram.com/docs/the-deepgram-model-improvement-partnership-program).
- OpenRouter provider data policy and no-training routing:
  [openrouter.ai/docs](https://openrouter.ai/docs/guides/privacy/provider-logging).
