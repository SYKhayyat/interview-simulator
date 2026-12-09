import { describe, expect, it } from 'vitest';
import { openLocal } from '../src/local.ts';
import { renderReport } from '../src/format.ts';
import { evaluate, parseTraces, summarize } from '../src/eval.ts';

async function finishedInterview() {
  const local = await openLocal({ memory: true, env: { LLM_PROVIDER: 'mock', REPORT_PROVIDER: 'mock', STT_PROVIDER: 'mock', TTS_PROVIDER: 'browser' } });
  const { sim, account } = local;
  let { interview, turn } = await sim.start(account, { targetRole: 'QA', length: 'short' });
  let next: typeof turn | null = turn;
  while (next) {
    const r = await sim.answer(account, interview.id, { turnId: next.id, text: 'So um I fixed the flaky build and cut the run time by half.' });
    interview = r.interview;
    next = r.next;
  }
  return { ...local, interview };
}

describe('agent', () => {
  it('runs a typed interview to a report with labelled answers', async () => {
    const { sim, account, interview } = await finishedInterview();
    expect(interview.status).toBe('completed');
    const report = await sim.report(account, interview.id);
    const md = renderReport((await sim.view(account, interview.id)).turns, report);
    expect(md).toContain('## Top fixes');
    expect(md).toContain('### Q1:');
    expect(md).toContain('· follow-up 1');
  });

  it('evaluates exported traces: every quote is checked against its transcript', async () => {
    const { sim, account, interview, strategies, repo } = await finishedInterview();
    await sim.report(account, interview.id);
    const traces = parseTraces(await sim.exportJsonl(account));
    const rows = await evaluate(traces, strategies.analyzer, repo);
    const s = summarize(rows);
    expect(s.interviews).toBe(1);
    expect(s.quotesVerified).toBe('100%');
    expect(s.agreeWithStoredReport).toBe('100%');
  });

  it('rejects malformed JSONL with the line number', () => {
    expect(() => parseTraces('{}\nnot json')).toThrow('Line 2');
  });
});
