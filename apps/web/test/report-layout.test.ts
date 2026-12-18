import { describe, expect, it, vi } from 'vitest';
import { h } from 'preact';
import { closedAround, listOf, MoreDetail } from '../src/screens/report/more-detail.tsx';
import { ReportBody } from '../src/screens/report.tsx';
import { nodes, text } from './tree.ts';

// The screens' router listens on the window as it loads.
vi.hoisted(() => { vi.stubGlobal('window', { addEventListener: () => {} }); });

const measures = { answerLengthMs: 60_000, fillerCount: 0, fillerPerMinute: 0, wordsPerMinute: 140, timeToStartMs: 900, pauses: [], repeats: [], rambling: {}, fillers: [], flags: {} };
const turn = (id: string) => ({ id, kind: 'main', prompt: `Question ${id}`, answer: { transcript: 'We shipped it.', words: [], audioKey: null } });
const body = (over: object = {}, props: object = {}) => nodes(ReportBody({
  view: { interview: { id: 'i1', drillTurnId: null }, turns: [turn('t1'), turn('t2')], feedback: [], rating: null },
  report: {
    id: 'r1', status: 'ready', verdict: 'Good.', confidence: null, lastTime: null, goal: { id: 'start', splitAt: 1, before: 3000, after: 1000 },
    answers: ['t1', 't2'].map((turnId) => ({ turnId, score: 3, good: null, say: null, quotes: [], signals: [], measures })),
    fixes: [{ turnId: 't1', text: 'Add a number.' }], skills: [{ name: 'SQL', status: 'not_asked' }], sample: { turnId: 't1', text: 'I shipped it.' },
    ...over,
  },
  owner: true, keepsFillers: true, audioUrl: () => '', ...props,
} as unknown as Parameters<typeof ReportBody>[0]));

describe('The report layout', () => {
  it.each([['the owner', {}], ['a reader', { owner: false, reader: true }]])('keeps everything, and tucks the detail away, for %s', (_, props) => {
    const all = body({}, props);
    const more = all.find((n) => n.type === 'MoreDetail')!;
    const inside = nodes(more.props.children);
    for (const type of ['AggregatePanel', 'GoalLine', 'SkillsCard']) {
      expect(inside.filter((n) => n.type === type)).toHaveLength(1);
      expect(all.filter((n) => n.type === type)).toHaveLength(1);
    }
    expect(inside.some((n) => n.props.id === 'sample')).toBe(true);
    expect(inside.some((n) => n.props.id === 'fixes' || n.type === 'AnswerCard')).toBe(false);
  });

  it('puts what to work on first, then the answers, all closed, then the detail', () => {
    const all = body();
    const at = (f: (n: (typeof all)[number]) => boolean) => all.findIndex(f);
    const cards = all.filter((n) => n.type === 'AnswerCard');
    expect(cards.map((c) => c.props.open)).toEqual([false, false]);
    expect(at((n) => n.props.id === 'fixes')).toBeLessThan(at((n) => n.type === 'AnswerCard'));
    expect(at((n) => n.type === 'AnswerCard')).toBeLessThan(at((n) => n.type === 'MoreDetail'));
  });

  it('names only what is inside', () => {
    expect(body().find((n) => n.type === 'MoreDetail')!.props.names).toEqual(['the numbers', 'what the job asks for', 'a stronger answer']);
    expect(body({ skills: [], sample: null }).find((n) => n.type === 'MoreDetail')!.props.names).toEqual(['the numbers']);
    expect(listOf(['the numbers', 'how you sounded', 'a stronger answer'])).toBe('The numbers, how you sounded and a stronger answer');
    expect(text(MoreDetail({ names: ['the numbers'], children: h('p', null, 'Pace') }))).toBe('More detailThe numbersPace');
    expect(MoreDetail({ names: [], children: null })).toBeNull();
  });

  it('opens a linked part and whatever it sits in, and leaves open ones alone', () => {
    const make = (open: boolean, outer: unknown = null) => {
      const d = { open, parentElement: { closest: () => outer }, closest: () => d };
      return d;
    };
    const outer = make(false);
    const inner = make(false, outer);
    expect(closedAround(inner as unknown as Element)).toEqual([inner, outer]);
    expect(closedAround(make(true, outer) as unknown as Element)).toEqual([outer]);
    expect(closedAround(null)).toEqual([]);
  });
});
