#!/usr/bin/env -S npx tsx
// isim — the Interview Simulator in a terminal. Same core, same database, typed answers.
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { DEFAULT_QUESTIONS, DomainError, MAIN_QUESTIONS, MAX_QUESTIONS, questionCount, type Turn } from '@isim/core';
import { openLocal } from './local.ts';
import { interviewLine, renderReport } from './format.ts';
import { evaluate, parseTraces, summarize } from './eval.ts';
import { buildLlm } from '@isim/adapters';
import { formatPair, formatScenario, GRADE_PAIRS, runPair, runScenario, SCENARIOS, summarizeRuns, withRateLimit } from './interviewer-eval.ts';

const HELP = `isim — AI Interview Simulator, terminal edition

  isim interview [--role "Backend engineer"] [--level intern|entry|mid|senior|lead] [--questions 1-10]
      Text interview. Finish an answer with an empty line; type /end to stop early.
  isim history                      Your interviews.
  isim report <id> [--json] [--again]
  isim replay <id> [--save]         Rerun the analyzer; compare with the stored report.
  isim export [file.jsonl]          Every interview as a trace (JSON Lines).
  isim eval <file.jsonl> [--json]   Score the current analyzer on exported traces.
  isim eval-interviewer [--only name,...] [--runs n] [--verbose] [--json]
      Scripted candidates against the configured interviewer; a judge model
      (EVAL_* env, else the main LLM) checks what it asked. Grading pairs too.

Providers come from env / .env / .dev.vars exactly as for the server
(LLM_PROVIDER, GEMINI_API_KEY, ANALYZER, ...). With no keys, everything is mock.
Data lives in DATA_DIR (default apps/server/data), shared with \`npm run dev\`.`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    role: { type: 'string' }, level: { type: 'string' }, length: { type: 'string' }, questions: { type: 'string' }, json: { type: 'boolean' },
    again: { type: 'boolean' }, save: { type: 'boolean' }, only: { type: 'string' }, runs: { type: 'string' }, verbose: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  },
});
const [cmd, arg] = positionals;

async function main() {
  if (!cmd || values.help || cmd === 'help') return console.log(HELP);
  const needId = () => { if (!arg) throw new Error(`Usage: isim ${cmd} <interview id>`); return arg; };

  if (cmd === 'eval') {
    if (!arg) throw new Error('Usage: isim eval <file.jsonl>');
    const traces = parseTraces(readFileSync(arg, 'utf8'));
    const { strategies } = await openLocal({ memory: true });
    console.error(`Evaluating ${strategies.analyzer.id} on ${traces.length} interviews…`);
    const rows = await evaluate(traces, strategies.analyzer, (r) => {
      if (!values.json) console.error(`  ${r.interviewId}  ${r.error ? `ERROR ${r.error}` : `${r.quotesVerified}/${r.quotes} quotes real, ${r.ramblingFlags} rambling, ${r.ms}ms`}`);
    });
    const summary = summarize(rows);
    return console.log(values.json ? JSON.stringify({ analyzer: strategies.analyzer.id, summary, rows }, null, 2) : summary);
  }

  if (cmd === 'eval-interviewer') return evalInterviewer();

  const { sim, account, strategies } = await openLocal();

  switch (cmd) {
    case 'interview': return interview(sim, account, strategies.interviewer.id);
    case 'history': {
      const list = await sim.history(account);
      return console.log(list.length ? list.map(interviewLine).join('\n') : 'No interviews yet. Try: isim interview');
    }
    case 'report': {
      const id = needId();
      const report = await sim.report(account, id, { force: !!values.again });
      if (values.json) return console.log(JSON.stringify(report, null, 2));
      return console.log(renderReport((await sim.view(account, id)).turns, report));
    }
    case 'replay': {
      const id = needId();
      const { before, after } = await sim.replay(account, id, strategies.analyzer, { save: !!values.save });
      const turns = (await sim.view(account, id)).turns;
      console.log('# Before\n\n' + (before ? renderReport(turns, before) : '(no stored report)'));
      return console.log('\n# After\n\n' + renderReport(turns, after) + (values.save ? '\n\n(saved as the new report)' : ''));
    }
    case 'export': {
      const body = await sim.exportJsonl(account);
      if (arg) { writeFileSync(arg, body); return console.error(`Wrote ${body.split('\n').filter(Boolean).length} interviews to ${arg}`); }
      return process.stdout.write(body);
    }
    default: throw new Error(`Unknown command "${cmd}".\n\n${HELP}`);
  }
}

async function interview(sim: Awaited<ReturnType<typeof openLocal>>['sim'], account: Awaited<ReturnType<typeof openLocal>>['account'], interviewer: string) {
  // A line iterator buffers input, so piped scripts work as well as typing.
  const rl = createInterface({ input: process.stdin, terminal: process.stdin.isTTY });
  const lines = rl[Symbol.asyncIterator]();
  let eof = false;
  const read = async (prompt: string) => {
    process.stdout.write(prompt);
    const r = await lines.next();
    if (r.done) { eof = true; return '/end'; }
    return r.value as string;
  };
  const ask = async (q: string) => (await read(q)).replace('/end', '').trim();
  const role = values.role ?? (await ask('Target role (optional): '));
  // --length short|standard is the older way to say 3 or 5 questions.
  const asked = values.questions ?? (values.length ? String(MAIN_QUESTIONS[values.length === 'standard' ? 'standard' : 'short'])
    : (await ask(`How many questions, 1 to ${MAX_QUESTIONS}? [${DEFAULT_QUESTIONS}]: `)) || String(DEFAULT_QUESTIONS));
  let { interview, turn } = await sim.start(account, { targetRole: role, level: values.level, questions: Number(asked) });
  console.log(`\nInterview ${interview.id} (${questionCount(interview.questions)}, ${interviewer}). Empty line = done answering, /end = stop.\n`);
  let current: Turn | null = turn;
  try {
    while (current) {
      console.log(`\n${current.kind === 'follow_up' ? '↳ ' : current.kind === 'closing' ? '? Your turn to ask. ' : `Q${current.mainIndex + 1}. `}${current.prompt}\n`);
      const said: string[] = [];
      const started = Date.now();
      for (;;) {
        const line = await read(said.length ? '  ' : '> ');
        if (eof && said.length) break;
        if (line.trim() === '/end') {
          interview = await sim.end(account, interview.id);
          current = null;
          break;
        }
        if (!line.trim() && said.length) break;
        if (line.trim()) said.push(line.trim());
      }
      if (!current) break;
      try {
        const r = await sim.answer(account, interview.id, { turnId: current.id, text: said.join(' '), recordingMs: Date.now() - started });
        interview = r.interview;
        current = r.next;
        if (r.answered.reply) console.log(`\n${r.answered.reply}`);
      } catch (e) {
        if (e instanceof DomainError && e.code === 'empty_transcript') { console.log(e.message); continue; }
        throw e;
      }
    }
  } finally {
    rl.close();
  }
  console.log(`\nInterview ${interview.status.replace('_', ' ')}. Writing your report…\n`);
  try {
    const report = await sim.report(account, interview.id);
    console.log(renderReport((await sim.view(account, interview.id)).turns, report));
  } catch (e) {
    if (e instanceof DomainError && e.code === 'conflict') return console.log(e.message);
    throw e;
  }
}

async function evalInterviewer() {
  const { sim, account, strategies } = await openLocal({ memory: true });
  const env = { ...process.env, EVAL_REASONING: process.env.EVAL_REASONING ?? process.env.LLM_REASONING };
  const judge = buildLlm(env, 'EVAL');
  const only = values.only?.split(',').map((x) => x.trim()).filter(Boolean);
  const pick = <T extends { name: string }>(xs: T[]) => (only ? xs.filter((x) => only.includes(x.name)) : xs);
  const runs = Math.max(1, Number(values.runs) || 1);
  console.error(`Interviewer ${strategies.interviewer.id}, judge ${judge.provider}/${judge.model}, ${runs} run(s)…`);
  const scenarios = [], pairs = [];
  for (let i = 0; i < runs; i++) {
    for (const s of pick(SCENARIOS)) {
      const r = await withRateLimit(() => runScenario({ sim, account, judge }, s));
      scenarios.push(r);
      if (!values.json) console.log(formatScenario(r, values.verbose));
    }
    for (const p of pick(GRADE_PAIRS)) {
      const r = await withRateLimit(() => runPair({ sim, account, judge }, p));
      pairs.push(r);
      if (!values.json) console.log(formatPair(r));
    }
  }
  const summary = summarizeRuns(scenarios, pairs);
  console.log(values.json ? JSON.stringify({ interviewer: strategies.interviewer.id, judge: judge.model, summary, scenarios, pairs }, null, 2) : summary);
}

main().catch((e) => {
  console.error(e instanceof DomainError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : e);
  process.exit(1);
});
