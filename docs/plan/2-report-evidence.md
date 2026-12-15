# 2. Evidence first, and kinder pause coaching (§4.3, §4.8)

**Goal:** every criticism shows its proof without a click, and a pause to think is not
treated as a fault.

**Build**
- `apps/web/src/screens/report.tsx`: beside each claim show the transcript quote and the
  measured number. All answer cards start with their evidence visible (today only the
  first is open). Long explanations move behind a disclosure.
- Each fix links to the answer it came from.
- `packages/core/src/analyzers.ts`: reword the slow-start fix. A few seconds to think is
  fine; suggest saying "let me think for a moment".
- Slow start stops competing for the top fixes: lower its score so any other flagged
  problem comes first. Keep the measured time visible.
- An optional 30-second card before starting in interview mode: say "I am excited"
  aloud. Skippable, with no claim that it reduces anxiety (RESEARCH §5).

**Traps**
- Only show a quote that really is in the transcript. With none, show the number alone;
  never make one up or leave an empty box.
- Old reports lack newer fields and must still render.
- If the analyzer prompt also describes slow starts as a fault, change it and bump its version.
- Split `report.tsx` (about 600 lines) into component files as a first, separate commit.
  Families 3 and 4 build on it.

**Done when:** a test shows slow start ranks below another flagged problem; the report
is readable on a phone without opening anything.
