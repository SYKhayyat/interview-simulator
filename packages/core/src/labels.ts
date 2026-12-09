import type { Turn } from './types.ts';

/** Human labels for turns: "Q2", "Q2 · follow-up 1". Shared by the web report, CLI and MCP server. */
export function turnLabels(turns: Turn[]): Map<string, string> {
  const m = new Map<string, string>();
  let follow = 0;
  for (const t of turns) {
    follow = t.kind === 'question' ? 0 : follow + 1;
    m.set(t.id, `Q${t.mainIndex + 1}${t.kind === 'follow_up' ? ` · follow-up ${follow}` : ''}`);
  }
  return m;
}
