#!/usr/bin/env -S npx tsx
// MCP server (stdio) for opencode, Claude Code, or any MCP client. It drives the
// same Simulator in-process: an agent can run a text interview for its user,
// read reports, and rerun the analyzer. stdout belongs to the protocol, so
// nothing in here may console.log.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { DEFAULT_QUESTIONS, DomainError, MAX_QUESTIONS, questionCount, type Turn } from '@isim/core';
import { openLocal } from './local.ts';
import { interviewLine, renderReport } from './format.ts';

const local = await openLocal();
const { sim, account, strategies } = local;

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const fail = (e: unknown) => ({
  isError: true,
  ...text(e instanceof DomainError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e)),
});
const wrap = <A,>(fn: (a: A) => Promise<string>) => async (a: A) => { try { return text(await fn(a)); } catch (e) { return fail(e); } };
const askLine = (t: Turn) => `${t.kind === 'follow_up' ? 'Follow-up' : t.kind === 'closing' ? 'Your turn to ask' : `Question ${t.mainIndex + 1}`} (turn ${t.id}):\n${t.prompt}`;

const server = new McpServer({ name: 'interview-simulator', version: '1.0.0' });

server.registerTool('start_interview', {
  title: 'Start a mock interview',
  description: 'Starts a behavioral mock interview and returns the first question. Relay each question to the user verbatim and pass their own words to answer_question — do not answer for them.',
  inputSchema: {
    role: z.string().max(120).optional().describe('Target role, e.g. "Backend engineer".'),
    level: z.enum(['intern', 'entry', 'mid', 'senior', 'lead']).optional()
      .describe('How senior the role is. It sets how deep the questions go; leave it out when the user has not said.'),
    questions: z.number().int().min(1).max(MAX_QUESTIONS).optional().describe(`Main questions, 1 to ${MAX_QUESTIONS}. Default ${DEFAULT_QUESTIONS}. Follow-ups come on top.`),
    length: z.enum(['short', 'standard']).optional().describe('Older way to say 3 (short) or 5 (standard) questions; questions wins.'),
    kinds: z.array(z.enum(['opener', 'motivation', 'behavioral', 'situational', 'closing'])).optional()
      .describe('Kinds of questions, with 3 or more questions. Behavioral (a past story) is always in, and is the default. closing: the user asks the interviewer questions at the end, and gets an answer.'),
  },
}, wrap(async ({ role, level, questions, length, kinds }) => {
  const { interview, turn } = await sim.start(account, { targetRole: role, level, questions, length, mix: kinds });
  return `Interview ${interview.id} started (${questionCount(interview.questions)}).\n\n${askLine(turn)}`;
}));

server.registerTool('answer_question', {
  title: 'Answer the current question',
  description: "Submits the user's answer (their exact words) to the current question. Returns the next question, or says the interview is over.",
  inputSchema: {
    interview_id: z.string(),
    turn_id: z.string().describe('The turn id shown with the question.'),
    answer: z.string().min(1).describe("The user's answer, verbatim."),
  },
}, wrap(async ({ interview_id, turn_id, answer }) => {
  const r = await sim.answer(account, interview_id, { turnId: turn_id, text: answer });
  const reply = r.answered.reply ? `The interviewer answers: ${r.answered.reply}\n\n` : '';
  return r.next ? askLine(r.next) : `${reply}The interview is ${r.interview.status.replace('_', ' ')}. Call get_report for feedback.`;
}));

server.registerTool('end_interview', {
  title: 'End the interview early',
  description: 'Ends the interview now. Answers given so far still get feedback.',
  inputSchema: { interview_id: z.string() },
}, wrap(async ({ interview_id }) => {
  const i = await sim.end(account, interview_id);
  return `Interview ${i.status.replace('_', ' ')}. Call get_report for feedback.`;
}));

server.registerTool('get_report', {
  title: 'Get the feedback report',
  description: 'The report for a finished interview: top 3 fixes, then per-answer notes with verbatim quotes and delivery measures. Generates it on first call.',
  inputSchema: { interview_id: z.string(), regenerate: z.boolean().optional() },
}, wrap(async ({ interview_id, regenerate }) => {
  const report = await sim.report(account, interview_id, { force: !!regenerate });
  return renderReport((await sim.view(account, interview_id)).turns, report);
}));

server.registerTool('list_interviews', {
  title: 'List interviews',
  description: 'Interviews on this machine, newest first: id, date, status, mode, number of questions, role.',
  inputSchema: {},
}, wrap(async () => {
  const list = await sim.history(account);
  return list.length ? list.map(interviewLine).join('\n') : 'No interviews yet.';
}));

server.registerTool('replay_report', {
  title: 'Rerun the analyzer',
  description: `Reruns the configured analyzer (${strategies.analyzer.id}) on a saved interview and shows the stored report next to the new one. For tuning prompts and models.`,
  inputSchema: { interview_id: z.string(), save: z.boolean().optional() },
}, wrap(async ({ interview_id, save }) => {
  const { before, after } = await sim.replay(account, interview_id, strategies.analyzer, { save: !!save });
  const turns = (await sim.view(account, interview_id)).turns;
  return `# Before\n\n${before ? renderReport(turns, before) : '(none)'}\n\n# After\n\n${renderReport(turns, after)}`;
}));

await server.connect(new StdioServerTransport());
