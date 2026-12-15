// What people said about their own reports, read-only, on the team and eval
// screens (§4.14). Kept out of those screens' own files: one hook, two small
// pieces of markup.
import { useEffect, useState } from 'preact/hooks';
import type { Grade } from '@isim/core';
import { api, ApiError } from '../api.ts';
import { Link } from '../components.tsx';

/** Every self-rating, objection and reply, or null while loading. */
export function useUserFeedback(): Grade[] | null {
  const [grades, setGrades] = useState<Grade[] | null>(null);
  useEffect(() => {
    api.userFeedback().then((r) => setGrades(r.grades)).catch((e) => {
      // A non-staff account is refused by the server; the screen simply shows nothing.
      if (!(e instanceof ApiError && e.code === 'forbidden')) console.error(e);
      setGrades([]);
    });
  }, []);
  return grades;
}

export const byInterview = (grades: Grade[]): Map<string, Grade[]> => {
  const m = new Map<string, Grade[]>();
  for (const g of grades) m.set(g.interviewId, [...(m.get(g.interviewId) ?? []), g]);
  return m;
};

export interface FeedbackSummary {
  /** Mean of their own scores, 1–5, or null. */
  self: number | null;
  selfCount: number;
  objections: number;
  replies: number;
}

export function summaryOf(grades: Grade[]): FeedbackSummary {
  const scores = grades.filter((g) => g.metric === 'self_score' && g.score != null).map((g) => g.score!);
  return {
    self: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
    selfCount: scores.length,
    objections: grades.filter((g) => g.metric === 'disagreement').length,
    replies: grades.filter((g) => g.metric === 'reply').length,
  };
}

/** The one-line cell for a table row. */
export function FeedbackCell(props: { grades: Grade[] | undefined }) {
  const s = summaryOf(props.grades ?? []);
  if (!props.grades || props.grades.length === 0) return <span class="muted">—</span>;
  return (
    <span class="small">
      {s.self != null && <span title="Their own average score, 1–5">self {s.self} ({s.selfCount})</span>}
      {s.self != null && s.objections > 0 && ' · '}
      {s.objections > 0 && <span title="Points they disagreed with or asked about">{s.objections} answered back</span>}
      {s.replies > 0 && <span class="muted"> · {s.replies} replied</span>}
    </span>
  );
}

/** Every objection and reply under one interview, word for word, read-only. */
export function FeedbackDetail(props: { grades: Grade[] }) {
  const self = props.grades.filter((g) => g.metric === 'self_score');
  const objections = props.grades.filter((g) => g.metric === 'disagreement');
  const replies = props.grades.filter((g) => g.metric === 'reply');
  return (
    <div class="small">
      {self.length > 0 && (
        <p>Their own scores: {self.map((g) => `${g.score}/5`).join(', ')}</p>
      )}
      {objections.map((g) => (
        <p key={g.id}>
          <strong>{g.label === 'clarify' ? 'Asked what it means' : 'Disagreed'}:</strong>{' '}
          {g.comment ?? '(no comment)'} <span class="muted">· {g.target.kind}{g.target.kind === 'fix' ? ` ${g.target.index + 1}` : ''}</span>
        </p>
      ))}
      {replies.map((g) => (
        <p key={g.id} class="muted"><strong>Our reply:</strong> {g.comment}{g.label ? ` (quoted: “${g.label}”)` : ''}</p>
      ))}
      {objections.length === 0 && <p class="muted">No objections.</p>}
    </div>
  );
}

/**
 * The eval screen's read-only card: what each candidate said about their own
 * report. Nothing when nobody has answered back yet, so the screen is
 * unchanged for everyone else.
 */
export function UserFeedbackCard(props: {
  interviews: { interview: { id: string; targetRole: string | null }; owner: { name: string } }[];
}) {
  const grades = useUserFeedback();
  if (!grades || grades.length === 0) return null;
  const by = byInterview(grades);
  const rows = props.interviews.filter((i) => by.has(i.interview.id));
  if (rows.length === 0) return null;
  return (
    <section class="card">
      <h2>What people said about their own reports</h2>
      <p class="small muted">Their own scores, and the points they disagreed with or asked about. Not counted in any average above.</p>
      <div class="table-wrap">
        <table class="table small">
          <thead><tr><th>Interview</th><th>Says</th><th>Answered back</th></tr></thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.interview.id}>
                <td><Link to={`/interviews/${i.interview.id}`}>{i.interview.targetRole || 'Interview'}</Link> <span class="muted">{i.owner.name}</span></td>
                <td><FeedbackCell grades={by.get(i.interview.id)} /></td>
                <td><FeedbackDetail grades={by.get(i.interview.id)!} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
