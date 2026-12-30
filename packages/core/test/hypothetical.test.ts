import { describe, expect, it } from 'vitest';
import { isHypothetical } from '../src/interviewers.ts';

describe('isHypothetical', () => {
  it('catches made-up scenarios', () => {
    for (const q of ['Imagine a teammate quits. What now?', 'What would you do if a client was upset?', 'How would you handle a missed deadline?']) expect(isHypothetical(q), q).toBe(true);
  });
  it('lets questions about real events through, looking back included', () => {
    for (const q of ['Tell me about a time you missed a deadline.', 'What would you do differently next time?', 'How would you describe your role there?']) expect(isHypothetical(q), q).toBe(false);
  });
});
