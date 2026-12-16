// The arithmetic behind the answer-by-answer chart, kept out of the view so it
// can be checked without a browser: where each measured value lands, and how
// much it moved from the first answer to the last.

export interface PlotPoint {
  /** Which answer, counting from 0. */
  index: number;
  value: number;
  x: number;
  y: number;
}

export interface Plot {
  points: PlotPoint[];
  /** The polyline through the points, in SVG path syntax. */
  path: string;
  /** The last point's value, and how far it moved from the first (null under two points). */
  last: number;
  change: number | null;
}

/**
 * Places one series on a fixed-size chart. Slots with nothing measured are
 * skipped, and the line joins the points either side of a gap rather than
 * inventing a value in it. A series with no range at all is drawn down the
 * middle, because an axis with one value on it would read as a fall.
 */
export function plot(values: (number | null)[], size: { width: number; height: number; padX?: number; padY?: number }): Plot | null {
  const { width, height, padX = 8, padY = 12 } = size;
  const present = values.filter((v): v is number => typeof v === 'number');
  if (present.length === 0) return null;
  const min = Math.min(...present);
  const max = Math.max(...present);
  const x = (i: number) => padX + (i / Math.max(1, values.length - 1)) * (width - 2 * padX);
  const y = (v: number) => (max === min ? height / 2 : height - padY - ((v - min) / (max - min)) * (height - 2 * padY));
  const points: PlotPoint[] = [];
  values.forEach((v, index) => {
    if (typeof v === 'number') points.push({ index, value: v, x: x(index), y: y(v) });
  });
  const path = points.map((p, k) => `${k ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const change = points.length >= 2 ? Math.round((last.value - first.value) * 10) / 10 : null;
  return { points, path, last: last.value, change };
}
