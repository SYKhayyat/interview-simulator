// The answer-by-answer chart's arithmetic, without a browser: where the points
// land, which gaps are skipped, and what "how much it moved" means.
import { expect, it } from 'vitest';
import { plot } from '../src/lib/chart.ts';

const size = { width: 100, height: 100, padX: 0, padY: 0 };

it('reads left to right and spans the full width', () => {
  const p = plot([1, 2, 3], size)!;
  expect(p.points.map((x) => x.index)).toEqual([0, 1, 2]);
  expect(p.points[0]!.x).toBe(0);
  expect(p.points[2]!.x).toBe(100);
  // The smallest value sits at the bottom, the largest at the top.
  expect(p.points[0]!.y).toBe(100);
  expect(p.points[2]!.y).toBe(0);
  expect(p.path.startsWith('M')).toBe(true);
  expect(p.path.match(/L/g)).toHaveLength(2);
});

it('skips an answer that was not measured, and joins the ends across the gap', () => {
  const p = plot([4, null, 8], size)!;
  expect(p.points.map((x) => x.index)).toEqual([0, 2]);
  expect(p.path.match(/L/g)).toHaveLength(1);
  expect(p.last).toBe(8);
  // Two points across a gap still read as a move from the first answer to the last.
  expect(p.change).toBe(4);
});

it('draws a flat line through the middle rather than on an axis', () => {
  const p = plot([5, 5], size)!;
  expect(p.points.every((x) => x.y === 50)).toBe(true);
  expect(p.change).toBe(0);
});

it('has no change to report from a single answer, and nothing at all from none', () => {
  expect(plot([7], size)!.change).toBeNull();
  expect(plot([null, null], size)).toBeNull();
});

it('rounds the change to one decimal, like the measures it comes from', () => {
  expect(plot([1.5, 1.75], size)!.change).toBe(0.3);
});
