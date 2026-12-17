// The flag count on a closed answer row (idea 15): "No flags" or "4 flags",
// so people know which answer is worth opening before they open anything.
import { flagCount } from '@isim/core';
import type { Measures } from '@isim/core';

export function FlagCount(props: { m: Measures }) {
  const n = flagCount(props.m);
  return n === 0
    ? <span class="flag-count flag-count-none">No flags</span>
    : <span class="flag-count flag-count-some" title="Measured problems; open the answer to see them">{n} flag{n === 1 ? '' : 's'}</span>;
}
