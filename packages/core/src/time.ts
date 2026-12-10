const formatters = new Map<string, Intl.DateTimeFormat>();

/** One formatter per time zone: building one is the slow part (AUDIT 2.6). */
function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

/** Offset of `tz` from UTC at instant `at`, in ms (positive east of UTC). */
function tzOffsetMs(at: Date, tz: string): number {
  const parts = formatterFor(tz).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** UTC instant of local wall-clock time `localMs` (a Date.UTC value) in `tz`. */
function localToUtc(localMs: number, tz: string): Date {
  // Two passes settle the offset even when the guess lands across a DST change.
  let guess = localMs - tzOffsetMs(new Date(localMs), tz);
  guess = localMs - tzOffsetMs(new Date(guess), tz);
  return new Date(guess);
}

/** Start of the calendar day containing `at` in time zone `tz`, and the next one. */
export function dayBounds(at: Date, tz: string): { start: Date; next: Date } {
  const local = new Date(at.getTime() + tzOffsetMs(at, tz));
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return { start: localToUtc(startLocal, tz), next: localToUtc(startLocal + 86_400_000, tz) };
}
