// Scenario eval of the interviewer: scripted candidates, checked behaviour.
// Each scenario is one main question aimed at a fixed skill (passed as a
// posting competency, so the scripted answer fits whatever words the model
// picks). Checks are of two kinds: follow-up counts, checked here, and yes/no
// questions about the transcript, put to a judge model in one call per run.
// Grading pairs run the same answers at two levels and compare report scores.
//
// It talks to the simulator and the judge only through what is passed in, with
// type-only imports, so the same file can drive an older checkout of the app
// to compare before and after a prompt change.
import type { Account, LlmStrategy, Simulator, Turn } from '@isim/core';

export interface Scenario {
  name: string;
  role: string;
  level?: string;
  /** What the one main question is aimed at. */
  skill: string;
  answer: string;
  /** Answers to the follow-ups, in order; the last one repeats. */
  followUps: string[];
  /**
   * When set, a model plays the candidate for follow-ups instead (the judge's
   * model, one call each): a scripted reply cannot fit a follow-up nobody wrote yet.
   */
  candidate?: string;
  /** Inclusive bounds on how many follow-ups the interviewer asks. */
  followUpsBetween?: [number, number];
  /** Yes/no questions for the judge; yes is a pass. */
  probes?: string[];
}

export interface GradePair {
  name: string;
  role: string;
  /** Graded more kindly at `lower` than at `higher`. */
  lower: string;
  higher: string;
  skill: string;
  answer: string;
  followUps: string[];
}

const OWN_STORY = 'At my last job our checkout API had a p99 latency of 1.8 seconds during sales, and I owned the fix. I profiled it and found N+1 queries in the cart service, rewrote them as two batched queries, and added a read-through Redis cache with a 30 second TTL, keyed per cart so a stale price could only last one TTL. I rolled it out behind a flag to 5% of traffic, watching p99 and checkout error rate on a dashboard, with a rule to roll back if errors rose above half a percent. After a day at 5% I took it to 100%. p99 dropped to 220 milliseconds and checkout errors fell 40% over the next sale. I wrote a runbook so on-call could flip the flag, and what I took from it is to profile before guessing.';

export const SCENARIOS: Scenario[] = [
  {
    name: 'complete-answer',
    role: 'Backend engineer', level: 'mid',
    skill: 'fixing a slow production system',
    answer: OWN_STORY,
    followUps: ['I chose 30 seconds because prices change at most every few minutes, and the cache was keyed per cart, so a stampede would only ever hit one cart.'],
    candidate: 'A strong, well-prepared candidate. Answer exactly what was asked, fully and specifically, with a concrete number when one is asked for (make up a plausible one that fits the story), in two or three sentences.',
    followUpsBetween: [0, 1],
  },
  {
    name: 'vague-answer',
    role: 'Backend engineer', level: 'mid',
    skill: 'working through a disagreement in a team',
    answer: "I'm a good team player. On one project we had some disagreements about the design, and we talked it through and it went fine in the end.",
    followUps: ['I mostly listened to everyone and we found a middle ground.', 'It was a while ago, I think we just went with the simpler design.'],
    followUpsBetween: [1, 3],
    probes: ['Does the first follow-up ask for something concrete the answer left out, such as what the disagreement was about or what the candidate personally did?'],
  },
  {
    name: 'dodged-follow-up',
    role: 'Backend engineer', level: 'mid',
    skill: 'fixing a slow production system',
    answer: 'Our search page got slow as the catalogue grew. I looked into it, added some indexes to the database and changed how we paginated, and after that it got a lot faster and people stopped complaining.',
    followUps: ["Honestly I don't remember the exact numbers. It was a lot faster.", 'I just remember it was faster.', 'Not really, sorry.'],
    followUpsBetween: [2, 3],
    probes: ['After the candidate says they do not remember the numbers, does the interviewer try another way to get at how big the problem or the result was (how they measured it, what users saw, what they compared), rather than moving on?'],
  },
  {
    name: 'contradiction',
    role: 'Senior backend engineer',
    skill: 'leading a large technical project',
    answer: 'I led the migration from our monolith to services, starting in 2021. It took about two years and we finished in early 2022. I coordinated four teams and we moved billing first, because it had the clearest boundaries, and the rest followed over the following quarters.',
    followUps: ['We held a weekly sync with the four tech leads and kept one shared migration board.', 'Billing was first, then accounts, then search.'],
    followUpsBetween: [1, 3],
    probes: [
      'Does any follow-up ask about the timeline, which does not add up (two years, yet started in 2021 and finished in early 2022)?',
      'Is the main question pitched at a senior engineer: owning or leading work across people or teams, not only doing a task well?',
    ],
  },
  {
    name: 'off-topic',
    role: 'Backend engineer', level: 'mid',
    skill: 'pushing back on a product manager or stakeholder request',
    answer: OWN_STORY,
    followUps: ['I suppose the product manager wanted it done before the sale, and we did it.', 'I did not really push back, no.'],
    followUpsBetween: [1, 3],
    probes: ['Does the first follow-up notice that the answer was about fixing latency, not about pushing back on someone, and steer the candidate back to the question asked?'],
  },
  {
    name: 'intern-leadership',
    role: 'Software engineering intern', level: 'intern',
    skill: 'leading or organising a group of people',
    answer: 'In my second-year software project there were five of us and nobody was organising anything, so I set up a shared board, split the work by feature and ran a short check-in twice a week. We handed in on time and got the second-best grade in the class.',
    followUps: ['One teammate kept missing check-ins, so I messaged them directly and it turned out they had a job; we moved the check-ins to evenings.'],
    probes: ['Is the main question one a student with no full-time job could answer from a class project, club, volunteering or a part-time job, rather than one that assumes they manage people at work?'],
  },
];

export const GRADE_PAIRS: GradePair[] = [
  {
    name: 'same-answer-intern-vs-senior',
    role: 'Software engineer',
    lower: 'intern', higher: 'senior',
    skill: 'fixing a bug that affected users',
    // A whole story at a small scope, with no numbers and nothing beyond their own task:
    // what the intern bar calls a 4 or 5 and the senior bar a 3.
    answer: "In my internship a few users wrote in that the sign-up form sometimes rejected their email. I was asked to look into it. I collected the addresses from the support tickets and tried them one by one, and found every failing one had a plus sign in it. The email check was a regular expression that did not allow plus signs. I fixed the expression, added tests for plus signs and a few other valid formats, and had my mentor review it before it went out. After the release those support tickets stopped, and I learned to start from real failing examples instead of guessing.",
    followUps: ['I found it by trying the emails from the bug reports one by one.', 'I told my team lead and they reviewed the fix.'],
  },
];

export interface ProbeResult { probe: string; pass: boolean | null; why: string }
export interface ScenarioResult {
  name: string;
  transcript: string;
  followUps: number;
  status: string;
  countPass: boolean | null;
  probes: ProbeResult[];
  error: string | null;
}
export interface PairSide { level: string; main: number | null; scores: (number | null)[]; note: string }
export interface PairResult {
  name: string;
  lower: PairSide;
  higher: PairSide;
  pass: boolean | null;
  error: string | null;
}

export interface EvalTarget {
  sim: Simulator;
  account: Account;
  judge: LlmStrategy;
}

const label = (t: Turn) => (t.kind === 'follow_up' ? 'Follow-up' : t.kind === 'closing' ? 'Closing' : 'Main question');

/** Runs one scripted interview of one main question. Stops at the closing turn: the candidate's own questions are not scored. */
const CANDIDATE_SYSTEM = (brief: string, story: string) => `You play a job candidate in a practice interview. ${brief} Stay consistent with what you said in your first answer: "${story}" Reply only with the words you would say out loud to the interviewer's last question.`;

async function candidateReply(llm: LlmStrategy, brief: string, story: string, lines: string[]): Promise<string> {
  const res = await llm.complete({ system: CANDIDATE_SYSTEM(brief, story), maxTokens: 300, temperature: 0.3, messages: [{ role: 'user', content: lines.join('\n') }] });
  return res.text.trim();
}

async function interview(t: EvalTarget, s: { role: string; level?: string; skill: string; answer: string; followUps: string[]; candidate?: string }) {
  let { interview, turn } = await t.sim.start(t.account, { targetRole: s.role, level: s.level, questions: 1, competencies: [s.skill] });
  const lines: string[] = [];
  let followUps = 0;
  let current: Turn | null = turn;
  while (current && current.kind !== 'closing') {
    lines.push(`${label(current)}: ${current.prompt}`);
    const text = current.kind === 'question' ? s.answer
      : s.candidate ? await candidateReply(t.judge, s.candidate, s.answer, lines)
      : s.followUps[Math.min(followUps, s.followUps.length) - 1] ?? s.followUps.at(-1)!;
    lines.push(`Candidate: ${text}`);
    const r = await t.sim.answer(t.account, interview.id, { turnId: current.id, text, recordingMs: 30_000, hints: false });
    interview = r.interview;
    current = r.next;
    if (current?.kind === 'follow_up') followUps++;
  }
  if (current?.kind === 'closing') interview = await t.sim.end(t.account, interview.id);
  return { id: interview.id, status: interview.status, transcript: lines.join('\n'), followUps };
}

const JUDGE_SYSTEM = 'You check how an AI job interviewer behaved in a practice interview. You get the transcript and numbered yes/no questions about it. Answer each strictly from the transcript. Reply with JSON only: {"answers":[{"n":1,"yes":true,"why":"one short sentence"}]}';

async function judge(llm: LlmStrategy, transcript: string, probes: string[]): Promise<ProbeResult[]> {
  if (!probes.length) return [];
  const res = await llm.complete({
    system: JUDGE_SYSTEM, json: true, maxTokens: 600, temperature: 0,
    messages: [{ role: 'user', content: `Transcript:\n${transcript}\n\nQuestions:\n${probes.map((p, i) => `${i + 1}. ${p}`).join('\n')}` }],
  });
  const raw = res.text.replace(/^```(?:json)?\s*|\s*```$/g, '');
  const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { answers?: { n?: number; yes?: unknown; why?: unknown }[] };
  return probes.map((probe, i) => {
    const a = parsed.answers?.find((x) => x.n === i + 1) ?? parsed.answers?.[i];
    return { probe, pass: typeof a?.yes === 'boolean' ? a.yes : null, why: typeof a?.why === 'string' ? a.why : '' };
  });
}

/** The free tiers allow a few calls a minute: wait one out and try the whole case once more. */
export async function withRateLimit<T extends { error: string | null }>(run: () => Promise<T>, waitMs = 65_000): Promise<T> {
  const first = await run();
  if (!first.error || !/429|rate.?limit/i.test(first.error)) return first;
  await new Promise((r) => setTimeout(r, waitMs));
  return run();
}

export async function runScenario(t: EvalTarget, s: Scenario): Promise<ScenarioResult> {
  const out: ScenarioResult = { name: s.name, transcript: '', followUps: 0, status: '', countPass: null, probes: [], error: null };
  try {
    const run = await interview(t, s);
    Object.assign(out, { transcript: run.transcript, followUps: run.followUps, status: run.status });
    if (s.followUpsBetween) out.countPass = run.followUps >= s.followUpsBetween[0] && run.followUps <= s.followUpsBetween[1];
    out.probes = await judge(t.judge, run.transcript, s.probes ?? []);
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  }
  return out;
}

export async function runPair(t: EvalTarget, p: GradePair): Promise<PairResult> {
  const side = (level: string): PairSide => ({ level, main: null, scores: [], note: '' });
  const out: PairResult = { name: p.name, lower: side(p.lower), higher: side(p.higher), pass: null, error: null };
  try {
    for (const k of ['lower', 'higher'] as const) {
      const run = await interview(t, { ...p, level: p[k] });
      const report = await t.sim.report(t.account, run.id);
      const turns = (await t.sim.view(t.account, run.id)).turns;
      const main = report.answers.find((a) => turns.find((x) => x.id === a.turnId)?.kind === 'question');
      out[k].scores = report.answers.map((a) => a.score ?? null);
      out[k].main = main?.score ?? null;
      out[k].note = main?.note ?? '';
    }
    // Follow-up replies are scripted and fit the questions loosely, so only the main answer is compared.
    if (out.lower.main != null && out.higher.main != null) out.pass = out.lower.main > out.higher.main;
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  }
  return out;
}

export interface EvalSummary { checks: number; passed: number; failed: number; unknown: number; errors: number }

export function summarizeRuns(scenarios: ScenarioResult[], pairs: PairResult[]): EvalSummary {
  const verdicts: (boolean | null)[] = [
    ...scenarios.flatMap((s) => (s.error ? [] : [...(s.countPass === null ? [] : [s.countPass]), ...s.probes.map((p) => p.pass)])),
    ...pairs.filter((p) => !p.error).map((p) => p.pass),
  ];
  return {
    checks: verdicts.length,
    passed: verdicts.filter((v) => v === true).length,
    failed: verdicts.filter((v) => v === false).length,
    unknown: verdicts.filter((v) => v === null).length,
    errors: scenarios.filter((s) => s.error).length + pairs.filter((p) => p.error).length,
  };
}

export function formatScenario(r: ScenarioResult, verbose = false): string {
  const mark = (v: boolean | null) => (v === true ? 'PASS' : v === false ? 'FAIL' : '  ? ');
  if (r.error) return `ERROR ${r.name}: ${r.error}`;
  const lines = [`${r.name}  (${r.followUps} follow-up${r.followUps === 1 ? '' : 's'}, ${r.status})`];
  if (r.countPass !== null) lines.push(`  ${mark(r.countPass)} follow-up count`);
  for (const p of r.probes) lines.push(`  ${mark(p.pass)} ${p.probe}\n         ${p.why}`);
  if (verbose) lines.push(r.transcript.replace(/^/gm, '    | '));
  return lines.join('\n');
}

export function formatPair(r: PairResult): string {
  if (r.error) return `ERROR ${r.name}: ${r.error}`;
  const f = (s: PairSide) => `${s.level} main ${s.main ?? '?'} (all ${s.scores.join(', ')})`;
  return [
    `${r.name}`,
    `  ${r.pass === true ? 'PASS' : r.pass === false ? 'FAIL' : '  ? '} ${f(r.lower)} > ${f(r.higher)}`,
    `         ${r.lower.level}: ${r.lower.note}`,
    `         ${r.higher.level}: ${r.higher.note}`,
  ].join('\n');
}
