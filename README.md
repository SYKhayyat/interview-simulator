# AI Interview Simulator

A spoken mock job interview. You talk, an AI interviewer asks questions and follow-ups, and at the end you get a report: a score in plain words, the three things to work on next, what went well and what to change in each answer, quotes from your own answers, and measures for each answer (length, filler words, rambling, pace, pauses, repeated words), and a chart of your pitch and speed against your words.

**Live:** https://interview.siachshai.online · works on a phone and a laptop.

Built for MCON 368. [docs/DECISIONS.md](docs/DECISIONS.md) lists where the app differs from the spec and why. [docs/SPEC-ISSUES.md](docs/SPEC-ISSUES.md) lists the places where the v1 spec contradicts itself or reads like AI output, and the choice made for each one.

## Where the app differs from the spec

Each line is a requirement changed on purpose, with the reason; the full critique is in [docs/SPEC-ISSUES.md](docs/SPEC-ISSUES.md) and the decisions table in [docs/DECISIONS.md](docs/DECISIONS.md).

- **A3, check 9:** at most 3 interviews a day → at most 10 main questions a day (`DAILY_QUESTIONS`), because a one-question interview should not cost the same as a full one; follow-ups are free and an unfinished interview holds its questions.
- **S3:** Short (3) or Standard (5) → Short, Standard and Custom (1 to 10), so one question or a long run can be practised.
- **I6:** 3:00 answer limit with a warning at 2:30 → 10:00 with a warning at 9:30, because a hard stop is only needed to end a forgotten recording and bound cost.
- **Measures:** answer length flagged under 30 s or over 2 min → each question's expected length in words is set by the analyzer, because a broad question deserves a longer answer than a narrow follow-up.
- **I1, I5:** the question and live transcript are always shown → Practice shows both, while Interview is by ear only with one repeat per question and no pause, skip, timer or count.
- **S4, failure cases, check 12:** a working microphone is required before starting → Start will not create an interview unless the browser opens a microphone. The five-second sound test is offered but not required, so returning users do not have to retest every visit.
- **H3, A4, check 13:** Delete only hides the interview from History → two buttons, **Hide from my history** (the spec's delete) and **Delete permanently**, because a delete that erases nothing is misleading and people should be able to remove their voice recordings.
- **D1:** everything in the table is saved → AI call logs and timeline events are purged after 90 days, because they hold copies of transcripts and grow fastest; interviews, audio and reports stay.
- **Out of scope:** no feedback on vocal tone or delivery → pitch and speed are reported against the words as an addition, not a replacement for the spec's content feedback.
- **Privacy:** no opt-out from AI provider training → we do not set `mip_opt_out` or `data_collection: deny`, because the owner puts cost and reliability first and the notice and privacy page say so plainly.
- **Addition:** **Delete all my data** erases the account, interviews and audio on request.

## Features

- **Voice interview.** The interviewer speaks (browser speech by default, or a Deepgram Aura or OpenAI voice; if that fails, the browser voice takes over). You answer by voice, with a live mic level. An answer stops at 10 minutes, with a warning first.
- **Role and level.** Type the role you are preparing for and how senior it is (intern, entry, mid, senior or lead). The level sets how deep the questions go (an intern can still be asked about leading, at their own scale: a class project or a club) and the report grades the answers by what that level expects: a concrete small story can be a 5 for an intern, while a senior needs judgement, scope and a measured result. A pasted job posting adds the skills it asks for.
- **Real follow-ups.** You pick Short (3 main questions), Standard (5) or your own number up to 10. After each answer the interviewer decides whether to follow up, leaning towards at least one and up to three per question: it looks for what the answer left out and for details that do not add up, and it may say what it noticed before asking. A complete answer gets none.
- **Three kinds of interview.** *Practice* shows each question and lets you skip the reading, pause your answer, and see a timer and a live transcript, with a 30-second warm-up first that leads straight into the first question; each of these can be turned off before you start. *Interview* is like real life: you only hear the question (and can ask to hear it once more), with no pause, skip, timer or transcript.
  *One-way interview*: what some employers send as a link, with nobody on the other end. The question is shown and read out, 30 seconds to think, then one take of up to two minutes, with no follow-ups and no second try. It is audio only, and says so: the point is knowing the format before you meet it.
- **Kinds of questions.** The app picks them for you, or with 3 or more questions you can tick your own, in either mode: about you, why this role, your experience (always included), what would you do, and your own questions at the end, which the interviewer answers out loud.
- **Grounded report.** Every quote in the report is checked against the transcript. Measures such as word count, filler rate and rambling come from rules, so they stay the same from one run to the next. The LLM writes the coaching.
- **A check-in, mid-interview.** In Practice, press **How am I doing so far?** and the interview pauses while you read the report so far: a score, a verdict, the three things to work on, a stronger way to say one answer, and the answers you have given up to now. One button takes you back to the same question, and the final report is still written afresh when the interview ends.
- **A goal, if you want one.** At the check-in you can pick one goal, such as fewer filler words. The final report then has one line with the number before and after: "Your goal was fewer filler words: 6 a minute before, 3 after."
- **Watch it back.** The report opens a player that runs the interview from the start: the words appear as they were spoken, each filler word and long silence pops up as it happens, and each answer's score, note and advice stay up long enough to read before the next one plays. **Hear this moment** beside a quote in the report opens the player right there.
- **Hear your own moments.** Each filler word in the transcript is a button that jumps the recording to that second.
- **A tip on your last answer (Practice).** While the next question is being written, the app looks back at the answer just given: did it run long, was it your own part, did every sentence start the same way. If there is something to say, a small closed control, **Tip on your last answer**, appears, and opens only if you press it. The sentences are written in the app; a decision model only returns codes (`DECIDER`), and with no key the rules answer instead, saying only what they can count. It can be turned off before you start.
- **Trends.** History shows your score, filler words, pace, time to start, typical answer length and voice variety across your last interviews.
- **History.** Replay your own recordings and reports, regenerate a report that failed, rate a report, and either hide an interview from your history or delete it permanently.
- **Daily cap.** Each person gets a limited number of main questions per day (10 by default), counted in a fixed time zone. Follow-ups are free, ending early only costs the questions that were asked, and an unfinished interview holds its questions.
- **Team view.** Team members see every interview, a trace of each one (turns, events, AI calls with tokens, cost and time), and can grade each answer (rambling, quality) and the whole interview. They can also export everything as JSONL.
- **Pick your models.** Gemini, Claude, OpenAI, DeepSeek, Qwen, Kimi, GLM, Groq, OpenRouter, Ollama or LM Studio for the LLM; Deepgram, OpenAI Whisper, Groq or a local Whisper server for speech-to-text. Everything falls back to a mock with no keys, so the app runs offline.
- **Plugin.** The same core runs as a CLI, an MCP server (for opencode, Claude Code and similar tools) and a REST API. See [docs/PLUGIN.md](docs/PLUGIN.md).

## Quick start

Needs Node 22+.

```sh
npm install
cp apps/server/.dev.vars.example apps/server/.dev.vars   # optional: add keys
AUTH_DEV=1 npm run dev                                   # http://localhost:8787
```

With no keys everything runs on mocks: the interviewer asks scripted questions, transcripts are canned and reports are rule-based. `AUTH_DEV=1` adds an email-only sign-in, so you don't need Google OAuth on your machine.

Try it without a browser:

```sh
npm run cli -- interview --role "Backend engineer" --questions 3
npm run cli -- history
```

## Architecture

```
packages/core       domain: Simulator facade, ports (interfaces), interviewer + analyzer strategies,
                    measures (fillers, rambling), labels. No I/O, no framework.
packages/adapters   strategy implementations: LLM providers, STT/TTS, SQL repository (D1 + node:sqlite),
                    blob stores (R2 + filesystem), and registry.ts, which builds everything from env vars.
apps/server         Hono HTTP app (controllers only): Google OAuth, sessions, REST API.
                    Entry points: worker.ts (Cloudflare) and node.ts (local).
apps/web            Preact SPA. Screens are views; interview/ holds the controller state machine
                    and the recorder; api.ts is the only place that calls the server.
apps/agent          CLI, MCP server, and the offline evaluator, all on the same core.
migrations          D1 / SQLite schema.
```

- **MVC.** The model is `packages/core`, the controllers are the Hono routes and the web interview controller, and the views are the Preact screens. The core has no I/O, so it is tested with in-memory adapters and a fixed clock.
- **Strategy pattern.** Each pluggable part is a port in `packages/core/src/ports.ts`: `LlmStrategy`, `SttStrategy`, `TtsStrategy`, `VocabularyStrategy`, `InterviewerStrategy`, `AnalyzerStrategy`, `Repository`, `BlobStore` and `RolePolicy`. `packages/adapters/src/registry.ts` picks the implementations from env vars, so switching models is a config change with no code edit.
- **Traces.** Every AI call goes through a logging decorator that records the provider, model, prompt version, tokens, cost and time. Each grade points at the exact part it judges: an interview, a turn, a time span inside a recording, a report, a fix or a note.

## Configuration

Set these in `apps/server/.dev.vars` locally, or as Cloudflare vars and secrets in production. All of them are optional.

| Variable | Default | What it does |
|---|---|---|
| `LLM_PROVIDER` | first provider with a key, else `mock` | `gemini`, `anthropic`, `openai`, `deepseek`, `qwen`, `kimi`, `glm`, `groq`, `openrouter`, `ollama`, `lmstudio`, `mock` |
| `LLM_MODEL` | `gemini-2.5-flash` / `claude-haiku-4-5` / `gpt-5-mini` / preset | model for the interviewer (and for the report, unless overridden) |
| `LLM_BASE_URL` | preset | any other OpenAI-compatible endpoint |
| `REPORT_PROVIDER`, `REPORT_MODEL` | same as LLM | a different (e.g. stronger) model for the report |
| `JUDGE_*`, `EVAL_AUDIO_*` | report model | the /eval judge, and a model that listens to recordings (Gemini, or e.g. `xiaomi/mimo-v2.6-flash` on OpenRouter) |
| `<PREFIX>_REASONING` | model default | thinking effort (`none`, `low`, `high`, …) for any of the above; thinking tokens count against the reply's cap |
| `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, … | — | `<PROVIDER>_API_KEY`; `LLM_API_KEY` is the fallback |
| `STT_PROVIDER` | `deepgram` if its key is set, else `openai`, else `mock` | `deepgram`, `openai`, `groq`, `local`, `mock` |
| `DEEPGRAM_API_KEY` | — | Deepgram nova-3 (cheapest, and it keeps filler words) |
| `STT_MODEL`, `STT_BASE_URL` | provider default | e.g. a local faster-whisper server for `local` |
| `TTS_PROVIDER` | `browser` | `browser` (free, in the page), `deepgram` (Aura-2, about $0.03 per 1,000 characters), `openai`, `mock` |
| `TTS_MODEL`, `TTS_VOICE` | provider default | for `deepgram`, `TTS_VOICE` is an Aura-2 voice: `athena` (default), `pluto`, `vesta`, `odysseus`, `hyperion`, `harmonia`, … |
| `VOCABULARY` | `llm` | `llm` asks the model for words likely in the target role and gives them to the transcriber so it spells them right (Deepgram charges about $0.0013 per minute extra); `off` |
| `EXTRACTOR` | `llm` | `llm` reads a pasted job posting for the skills it asks for (one short call, at most 20 a day per person); `off` |
| `INTERVIEWER` | `llm` | `llm` or `scripted` |
| `ANALYZER` | `hybrid` | `hybrid` (rules + LLM coaching) or `rules` (no LLM) |
| `DECIDER` | `rules` | what reads an answer between two questions: `rules` (free, offline), `openrouter` (a decision model, see below) or `off` |
| `DECIDER_MODEL` | `google/gemini-decision-2` | the decision model, with `OPENROUTER_API_KEY`; it answers a fixed list of yes/no and choice questions and writes no text, so every line the candidate reads is written in the app |
| `DAILY_QUESTIONS` | `10` | main questions per person per day |
| `DAILY_COST_USD` | `2` | rough cap on AI spend per person per day; team and dev sessions are exempt |
| `LLM_FALLBACKS` | — | comma-separated providers to try when the primary is overloaded (429/5xx), e.g. `openrouter,gemini` |
| `CAP_TIME_ZONE` | `America/New_York` | the time zone that defines "a day" |
| `AI_TIMEOUT_MS`, `REPORT_TIMEOUT_MS` | `20000`, `50000` | per-call limits; on timeout the user gets a retry option |
| `TEAM_EMAILS`, `INSTRUCTOR_EMAILS` | — | comma-separated; these accounts see the team view |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | — | Google sign-in |
| `PUBLIC_URL` | request origin | base for the OAuth redirect |
| `AUTH_DEV` | off | `1` enables email-only sign-in (never in production) |
| `DEV_PASSWORD` | off | typed in **Target role**, opens dev mode for that session (set as a secret) |
| `DATA_DIR` | `apps/server/data` | SQLite file and recordings when running on Node |

With a server voice, the interviewer also says a short acknowledgement ("Mm-hmm, right.", "Hmm, okay.") when the next question takes more than 2.5 s to write. Those are recorded once into `apps/web/public/fillers/` by `npm run make-fillers` (it reads `DEEPGRAM_API_KEY`, or the file named after `--`, and speaks with `TTS_VOICE`), so playing one costs nothing and starts instantly; a request made at the moment it is needed would arrive after the wait instead of covering it. Listen to the clips once after recording them: a voice sometimes spells "Mm-hmm" out loud. Wording lives in `packages/core/src/fillers.ts`; keep it neutral, because a clip plays before anything has read the answer.

API keys only ever live on the server. The browser never sees them.

## Deploy (Cloudflare)

```sh
npx wrangler login
npx wrangler d1 create interview-simulator        # paste the id into apps/server/wrangler.toml
npx wrangler r2 bucket create interview-simulator-audio
npm run db:migrate
cd apps/server
for s in GEMINI_API_KEY DEEPGRAM_API_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET TEAM_EMAILS INSTRUCTOR_EMAILS; do npx wrangler secret put $s; done
cd ../.. && npm run deploy
```

In the Google Cloud console, create an OAuth client of type *Web application* with the redirect URI `https://<your-worker-url>/auth/google/callback`.

## Testing

```sh
npm test            # core, adapters (full simulator flows), server routes, agent CLI + eval
npm run typecheck
npm run check       # both, plus the web build
```

Every push to `main` runs the check and, if it passes, deploys (`.github/workflows/deploy.yml`; needs the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets). A push with a new migration does not deploy until `npm run db:migrate` has been run.

Tests use the mock strategies, a fixed clock and in-memory SQLite. They make no network calls.

**Dev mode** (manual testing on a live server): sign in, type the `DEV_PASSWORD` value in **Target role** and press Enter (or Start). The `/dev` page then lets this session skip the daily cap and the mic check, see the app as a team member or a student, shorten the answer limit (e.g. 20 s, to see the warning and the timeout quickly), set the number of main questions, make the interviewer, transcription or report fail on purpose, show the recording notice again, and read the server's strategies and settings. The password is checked on the server and never sent to the browser. After 10 wrong guesses in a day an account can't unlock dev mode any more. The password is also checked when you press Start, so a target role that is not the password counts as one of those guesses.

To check report quality against real data, export interviews from the team view (or run `npm run cli -- export out.jsonl`), then run `npm run cli -- eval out.jsonl`. It re-runs the analyzer and reports how many quotes matched the transcript, how well its rambling flags agree with team grades, and the time and cost.

To check the interviewer itself, run `npm run cli -- eval-interviewer` (`--only name,...`, `--runs n`, `--verbose`, `--json`). It plays a few set answers (complete, vague, dodged, contradictory, off-topic, an intern asked about leadership) through the real interviewer, has the judge model answer yes/no questions about the follow-ups, and grades one answer at intern and senior level to check that the bar moves. It works on free models, e.g. in `apps/server/.dev.vars`: `LLM_PROVIDER=openrouter`, `LLM_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free`, `LLM_REASONING=none`, `VOCABULARY=off`, plus `OPENROUTER_API_KEY`. Free models allow 20 requests a minute; the eval waits and retries once when it hits that.
