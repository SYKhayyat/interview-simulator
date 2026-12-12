# Using the simulator from other systems

The core (`packages/core`) has no idea it runs in a web page. There are four ways in, and all of them share the same strategies, config and database:

| Way in | For | Entry |
|---|---|---|
| Web app | people | `npm run dev` / the deployed URL |
| CLI | terminals and scripts | `npm run cli -- <command>` |
| MCP server | opencode, Claude Code, any MCP client | `npm run mcp` (stdio) |
| REST API | other services | `/api/*` on the server |
| Library | your own TypeScript code | `createNodeSimulator()` from `@isim/adapters/node` |

The CLI and the MCP server use the same env files as the server: they read `.env` or `.dev.vars` from the current directory, then from `apps/server/`. Their data goes in `apps/server/data` unless `DATA_DIR` says otherwise, so an interview you run in the terminal also shows up in `npm run dev`. Both run as a local operator account (`operator@localhost`), and that account counts as team.

## CLI

```sh
npm run cli -- interview --role "Data analyst" --questions 3
npm run cli -- history
npm run cli -- report <id>            # Markdown; --json for raw, --again to regenerate
npm run cli -- replay <id> [--save]   # rerun the analyzer, compare with the stored report
npm run cli -- export traces.jsonl
npm run cli -- eval traces.jsonl      # quote accuracy, rambling agreement, time, cost
```

Answers are typed. An empty line ends an answer, and `/end` (or Ctrl-D) ends the interview. Input can be piped:

```sh
printf 'I led the migration...\n\nWe disagreed on...\n\n/end\n' | npm run cli -- interview
```

## MCP server (opencode, Claude Code, …)

Tools:

| Tool | Input | Does |
|---|---|---|
| `start_interview` | `role?`, `questions?` (1–10, default 3) | starts one, returns the first question and its `turn_id` |
| `answer_question` | `interview_id`, `turn_id`, `answer` | submits the user's own words; returns the next question or "done" |
| `end_interview` | `interview_id` | stops early; answered questions still get feedback |
| `get_report` | `interview_id`, `regenerate?` | Markdown report (scores, top 3 fixes, what went well and what to change, quotes, measures) |
| `list_interviews` | — | newest first |
| `replay_report` | `interview_id`, `save?` | reruns the analyzer next to the stored report |

The tool descriptions tell the agent to pass questions to the user exactly as written and never to answer for them.

**opencode** (`opencode.json` in your project, or `~/.config/opencode/opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "interview-simulator": {
      "type": "local",
      "command": ["npx", "tsx", "/path/to/interview-simulator/apps/agent/src/mcp.ts"],
      "enabled": true,
      "environment": { "GEMINI_API_KEY": "{env:GEMINI_API_KEY}" }
    }
  }
}
```

**Claude Code:**

```sh
claude mcp add interview-simulator -- npx tsx /path/to/interview-simulator/apps/agent/src/mcp.ts
```

Then ask: *"Give me a 3-question mock interview for a backend role."*

## REST API

Every route is under `/api` and needs the session cookie (`isim_session`) from signing in. Any request other than GET must also send the header `x-requested-with: isim`, which blocks cross-site request forgery. Errors come back as `{ "error": { "code", "message" } }`, with codes such as `unauthenticated`, `forbidden`, `not_found`, `notice_required`, `daily_cap`, `empty_transcript`, `ai_unavailable`, `invalid` and `conflict`.

| Method | Path | Body / notes |
|---|---|---|
| POST | `/auth/dev` | `{ email, name }`, only when `AUTH_DEV=1` |
| GET | `/auth/google` | starts Google sign-in |
| GET | `/api/me` | account, today's question limit, client config |
| POST | `/api/notice` | accept the recording notice (needed once before starting) |
| POST | `/api/interviews` | `{ targetRole?, mode?, questions? }` (`mode`: `practice` or `interview`; `questions`: 1–10) → `{ interview, turn, cap }` |
| GET | `/api/interviews` | your history |
| GET / DELETE | `/api/interviews/:id` | view / delete |
| POST | `/api/interviews/:id/answer` | multipart: `turnId`, and either `audio` (a file) or `text`; optional `recordingMs`, `timedOut` |
| POST | `/api/interviews/:id/end` | stop early |
| POST | `/api/interviews/:id/report` | `{ force? }`: get the report, generating it if needed |
| POST | `/api/interviews/:id/rating` | `{ score: 1-5, comment? }` |
| GET | `/api/interviews/:id/turns/:turnId/audio` | the recording |
| GET | `/api/team/interviews`, `/api/team/summary`, `/api/team/export` | team only |
| GET | `/api/team/interviews/:id/trace` | turns, events, AI calls, grades |
| POST | `/api/team/interviews/:id/grades` | `{ target, metric, score?, label?, comment? }`; `target` is `{kind:'interview'}`, `{kind:'turn',turnId}`, `{kind:'span',turnId,startMs,endMs}`, `{kind:'report',reportId}`, … |

```sh
B=http://localhost:8787; H='x-requested-with: isim'
curl -c j -H "$H" -H 'content-type: application/json' -d '{"email":"me@example.com","name":"Me"}' $B/auth/dev
curl -b j -H "$H" -X POST $B/api/notice
curl -b j -H "$H" -H 'content-type: application/json' -d '{"mode":"practice","questions":3}' $B/api/interviews
curl -b j -H "$H" -F turnId=<turn id> -F text='My answer…' $B/api/interviews/<id>/answer
```

## As a library

```ts
import { createNodeSimulator } from '@isim/adapters/node';

const { sim } = createNodeSimulator({ env: process.env, db: ':memory:' });
const account = await sim.signIn({ subject: 'my-app:42', email: 'a@b.c', name: 'A' });
await sim.acceptNotice(account);
const { interview, turn } = await sim.start(account, { questions: 3 });
// sim.answer(account, interview.id, { turnId: turn.id, text }) … sim.report(account, interview.id)
```

## Adding a strategy

Each port is a small interface in `packages/core/src/ports.ts`. For example, to add an LLM provider:

1. Implement `LlmStrategy` (`provider`, `model`, `complete(req)`), the way `packages/adapters/src/llm/providers.ts` does. If the provider speaks the OpenAI chat API, skip the code and add an entry to `COMPATIBLE_PRESETS`.
2. Add a `case` to `buildLlm` in `packages/adapters/src/registry.ts`.
3. Select it with `LLM_PROVIDER=<name>`. Logging, cost, timeouts and retries come from the decorators in `packages/core/src/decorators.ts`, so you don't write them again.

STT (`SttStrategy`), TTS (`TtsStrategy`), the interviewer (`InterviewerStrategy`) and the analyzer (`AnalyzerStrategy`) work the same way. To test a new analyzer on real data before shipping it, run `npm run cli -- eval traces.jsonl` with `ANALYZER=<yours>`.
