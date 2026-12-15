import { describe, expect, it } from 'vitest';
import { type Account, type Assignment, type Report, DomainError } from '@isim/core';
import { createNodeSimulator } from '../src/node.ts';

class TestClock {
  t = new Date('2026-12-10T15:00:00Z');
  now() { return new Date(this.t); }
  advance(ms: number) { this.t = new Date(this.t.getTime() + ms); }
}

const ANSWER = 'So, um, last spring our team missed a deadline. I set up daily check-ins and we shipped two days later, and the client renewed for 20,000 dollars.';

function setup(env: Record<string, string> = {}) {
  const clock = new TestClock();
  const ctx = createNodeSimulator({ env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock', TEAM_EMAILS: 'ta@example.edu', ...env }, clock });
  return { ...ctx, clock };
}

type Ctx = ReturnType<typeof setup>;

async function user(sim: Ctx['sim'], email: string, name?: string): Promise<Account> {
  const a = await sim.signIn({ subject: `sub-${email}`, email, name: name ?? email.split('@')[0]! });
  return sim.acceptNotice(a);
}

const errCode = async (p: Promise<unknown>): Promise<string> => {
  try { await p; return 'ok'; } catch (e) { return e instanceof DomainError ? e.code : String(e); }
};

/** Runs an interview started from `assignmentId` all the way to completed. */
async function completeAssignment(sim: Ctx['sim'], a: Account, assignmentId: string): Promise<string> {
  let { interview, turn } = await sim.start(a, { assignmentId });
  let next: typeof turn | null = turn;
  let guard = 0;
  while (next) {
    const r = await sim.answer(a, interview.id, { turnId: next.id, text: ANSWER, recordingMs: 60_000 });
    next = r.next; interview = r.interview;
    if (++guard > 40) throw new Error('interview never ended');
  }
  return interview.id;
}

describe('cohorts and join codes', () => {
  it('an instructor creates a cohort and gets a random join code', async () => {
    const { sim } = setup();
    const teacher = await user(sim, 'teacher@example.edu');
    const c1 = await sim.instructor.createCohort(teacher, 'CS Career Prep');
    const c2 = await sim.instructor.createCohort(teacher, 'Second cohort');
    expect(c1.name).toBe('CS Career Prep');
    expect(c1.joinCode).toMatch(/^[0-9A-HJ-NP-TV-Z]{8}$/);
    expect(c1.joinCode).not.toBe(c2.joinCode);
    expect(c1.instructorId).toBe(teacher.id);
    // The creator is a member too.
    expect(await sim.instructor.listMyCohorts(teacher)).toHaveLength(2);
  });

  it('an empty name is refused', async () => {
    const { sim } = setup();
    const teacher = await user(sim, 'teacher@example.edu');
    expect(await errCode(sim.instructor.createCohort(teacher, '   '))).toBe('invalid');
  });

  it('a student joins with the code and is told who will see their work', async () => {
    const { sim } = setup();
    const teacher = await user(sim, 'teacher@example.edu', 'Prof. Oak');
    const cohort = await sim.instructor.createCohort(teacher, 'CS101');
    const student = await user(sim, 'sam@example.edu');
    const joined = await sim.instructor.joinCohort(student, cohort.joinCode.toLowerCase()); // case-insensitive
    expect(joined.cohort.id).toBe(cohort.id);
    expect(joined.instructorName).toBe('Prof. Oak');
    // Joining twice changes nothing.
    await sim.instructor.joinCohort(student, cohort.joinCode);
    expect((await sim.instructor.listMyCohorts(teacher))[0]!.memberCount).toBe(2);
  });

  it('a wrong code is not found, and says nothing about real cohorts', async () => {
    const { sim } = setup();
    const teacher = await user(sim, 'teacher@example.edu');
    await sim.instructor.createCohort(teacher, 'CS101');
    const student = await user(sim, 'sam@example.edu');
    expect(await errCode(sim.instructor.joinCohort(student, 'NOPE1234'))).toBe('not_found');
  });

  it('join attempts are rate limited per account', async () => {
    const { sim } = setup();
    const student = await user(sim, 'sam@example.edu');
    // 30 wrong guesses are each "not found"; the 31st is rate limited before it even looks.
    for (let i = 0; i < 30; i++) expect(await errCode(sim.instructor.joinCohort(student, 'NOPE1234'))).toBe('not_found');
    expect(await errCode(sim.instructor.joinCohort(student, 'NOPE1234'))).toBe('rate_limited');
  });
});

describe('assignments', () => {
  async function cohortWith(sim: Ctx['sim'], email = 'teacher@example.edu') {
    const teacher = await user(sim, email);
    const cohort = await sim.instructor.createCohort(teacher, 'CS101');
    return { teacher, cohort };
  }

  it('the instructor sets role, mode, questions and a due date', async () => {
    const { sim } = setup();
    const { teacher, cohort } = await cohortWith(sim);
    const a = await sim.instructor.createAssignment(teacher, cohort.id, {
      targetRole: 'Data analyst', mode: 'interview', questions: 5, dueAt: '2027-01-15T00:00:00.000Z',
    });
    expect(a).toMatchObject({ cohortId: cohort.id, instructorId: teacher.id, targetRole: 'Data analyst', mode: 'interview', questions: 5 });
    expect(a.dueAt).toBe('2027-01-15T00:00:00.000Z');
  });

  it('refuses a bad mode, question count or due date', async () => {
    const { sim } = setup();
    const { teacher, cohort } = await cohortWith(sim);
    expect(await errCode(sim.instructor.createAssignment(teacher, cohort.id, { mode: 'exam' as never }))).toBe('invalid');
    expect(await errCode(sim.instructor.createAssignment(teacher, cohort.id, { questions: 0 }))).toBe('invalid');
    expect(await errCode(sim.instructor.createAssignment(teacher, cohort.id, { questions: 11 }))).toBe('invalid');
    expect(await errCode(sim.instructor.createAssignment(teacher, cohort.id, { dueAt: 'not a date' }))).toBe('invalid');
  });

  it('a stranger who is not the instructor and not staff is refused', async () => {
    const { sim } = setup();
    const { teacher, cohort } = await cohortWith(sim);
    const stranger = await user(sim, 'stranger@example.edu');
    expect(await errCode(sim.instructor.createAssignment(stranger, cohort.id, {}))).toBe('forbidden');
    expect(await errCode(sim.instructor.cohortProgress(stranger, cohort.id))).toBe('forbidden');
  });

  it('a student sees the open assignments of the cohorts they joined', async () => {
    const { sim } = setup();
    const { teacher, cohort } = await cohortWith(sim);
    const sam = await user(sim, 'sam@example.edu');
    await sim.instructor.joinCohort(sam, cohort.joinCode);
    await sim.instructor.createAssignment(teacher, cohort.id, { targetRole: 'Data analyst', questions: 3, dueAt: '2027-01-15T00:00:00.000Z' });
    await sim.instructor.createAssignment(teacher, cohort.id, { targetRole: 'Past', questions: 2, dueAt: '2026-12-01T00:00:00.000Z' }); // past due
    const open = await sim.instructor.openAssignments(sam);
    expect(open).toHaveLength(1); // the past-due one is not open
    expect(open[0]).toMatchObject({ cohortId: cohort.id, cohortName: 'CS101', instructorName: 'teacher', targetRole: 'Data analyst', questions: 3, started: false });
  });

  it('starting from an assignment fills in its settings and records the assignment', async () => {
    const { sim } = setup();
    const { teacher, cohort } = await cohortWith(sim);
    const sam = await user(sim, 'sam@example.edu');
    await sim.instructor.joinCohort(sam, cohort.joinCode);
    const a = await sim.instructor.createAssignment(teacher, cohort.id, { targetRole: 'Data analyst', mode: 'interview', questions: 4 });
    const { interview, turn } = await sim.start(sam, { assignmentId: a.id });
    expect(interview).toMatchObject({ targetRole: 'Data analyst', mode: 'interview', questions: 4, assignmentId: a.id });
    expect(turn).toBeTruthy();
    // The open list now shows it as started.
    const open = await sim.instructor.openAssignments(sam);
    expect(open[0]!.started).toBe(true);
  });

  it('a student outside the cohort cannot start its assignment', async () => {
    const { sim } = setup();
    const { teacher, cohort } = await cohortWith(sim);
    const outsider = await user(sim, 'outsider@example.edu');
    const a = await sim.instructor.createAssignment(teacher, cohort.id, { targetRole: 'Data analyst' });
    expect(await errCode(sim.start(outsider, { assignmentId: a.id }))).toBe('not_found');
  });
});

/** A report saved straight to the store, so a test controls status, confidence and fixes exactly. */
function craftedReport(interviewId: string, fixes: string[], o: Partial<Report> = {}): Report {
  return {
    id: `cr-${interviewId}`, interviewId, createdAt: '2026-12-11T00:00:00.000Z', status: 'ready',
    analyzer: 'hybrid', promptVersion: 'v7', model: 'mock', answers: [],
    fixes: fixes.map((text, i) => ({ turnId: `t${i}`, text })),
    verdict: null, sample: null, band: null, confidence: null, error: null, ...o,
  };
}

describe('cohort progress', () => {
  async function twoStudents(sim: Ctx['sim']) {
    const teacher = await user(sim, 'teacher@example.edu');
    const cohort = await sim.instructor.createCohort(teacher, 'CS101');
    const sam = await user(sim, 'sam@example.edu');
    const riley = await user(sim, 'riley@example.edu');
    await sim.instructor.joinCohort(sam, cohort.joinCode);
    await sim.instructor.joinCohort(riley, cohort.joinCode);
    const a = await sim.instructor.createAssignment(teacher, cohort.id, { questions: 3 });
    return { teacher, cohort, sam, riley, a };
  }

  it('shows completion per student and the most common fix in the cohort', async () => {
    const { sim, repo } = setup();
    const { teacher, cohort, sam, riley, a } = await twoStudents(sim);
    const samId = await completeAssignment(sim, sam, a.id);
    const rileyId = await completeAssignment(sim, riley, a.id);
    await repo.saveReport(craftedReport(samId, ['State the outcome.', 'Slow down.']));
    await repo.saveReport(craftedReport(rileyId, ['State the outcome.', 'Be concise.']));
    const progress = await sim.instructor.cohortProgress(teacher, cohort.id);
    expect(progress.cohort).toEqual({ id: cohort.id, name: 'CS101' });
    const byName = Object.fromEntries(progress.students.map((s) => [s.name, s]));
    expect(byName['sam']!.assignments).toBe(1);
    expect(byName['sam']!.done).toBe(1);
    expect(byName['riley']!.done).toBe(1);
    expect(progress.topFix).toEqual({ text: 'State the outcome.', count: 2 });
  });

  it('counts an assignment done only once the interview has ended', async () => {
    const { sim } = setup();
    const { teacher, cohort, sam, a } = await twoStudents(sim);
    const doneOf = async () => (await sim.instructor.cohortProgress(teacher, cohort.id)).students.find((s) => s.name === 'sam')!.done;
    const started = await sim.start(sam, { assignmentId: a.id }); // started, not finished
    let interview = started.interview;
    let turn: typeof started.turn | null = started.turn;
    expect(await doneOf()).toBe(0); // in progress is not done
    while (turn) {
      const r = await sim.answer(sam, interview.id, { turnId: turn.id, text: ANSWER, recordingMs: 60_000 });
      turn = r.next; interview = r.interview;
    }
    expect(await doneOf()).toBe(1); // finished
  });

  it('a non-staff instructor sees only their own cohort; staff see any', async () => {
    const { sim } = setup();
    const t1 = await user(sim, 't1@example.edu');
    const t2 = await user(sim, 't2@example.edu');
    const c1 = await sim.instructor.createCohort(t1, 'Cohort One');
    const c2 = await sim.instructor.createCohort(t2, 'Cohort Two');
    expect((await sim.instructor.cohortProgress(t1, c1.id)).cohort.name).toBe('Cohort One');
    expect(await errCode(sim.instructor.cohortProgress(t1, c2.id))).toBe('forbidden'); // the trap
    const ta = await user(sim, 'ta@example.edu'); // staff
    expect((await sim.instructor.cohortProgress(ta, c2.id)).cohort.name).toBe('Cohort Two');
  });
});

describe('review queue', () => {
  it('is staff only', async () => {
    const { sim } = setup();
    const sam = await user(sim, 'sam@example.edu');
    expect(await errCode(sim.instructor.reviewQueue(sam))).toBe('forbidden');
    expect(await errCode(sim.instructor.markReviewed(sam, 'x'))).toBe('forbidden');
    expect(await errCode(sim.instructor.unmarkReviewed(sam, 'x'))).toBe('forbidden');
  });

  it('puts failed reports on top, then the least certain, with a reviewed mark', async () => {
    const { sim, repo } = setup();
    const sam = await user(sim, 'sam@example.edu');
    const ta = await user(sim, 'ta@example.edu');
    // Three interviews, each with one crafted report at a known status and confidence.
    const mk = async (conf: 'low' | 'medium' | 'high' | null, status: 'ready' | 'failed' = 'ready') => {
      const { interview } = await sim.start(sam, { questions: 3 });
      await repo.saveReport(craftedReport(interview.id, [], { status, confidence: conf === null ? null : { level: conf, reason: 'r' } }));
      return interview.id;
    };
    const high = await mk('high');
    const failed = await mk('high', 'failed');
    const low = await mk('low');
    const rows = await sim.instructor.reviewQueue(ta);
    expect(rows.map((r) => r.interviewId)).toEqual([failed, low, high]); // failed first, then low, then high
    expect(rows[0]).toMatchObject({ reportStatus: 'failed', reviewed: false });
    expect(rows[2]!.confidence).toBe('high');
    expect(rows[2]!.ownerEmail).toBe('sam@example.edu');

    // The reviewed mark sticks and comes off.
    await sim.instructor.markReviewed(ta, high);
    expect((await sim.instructor.reviewQueue(ta)).find((r) => r.interviewId === high)!.reviewed).toBe(true);
    await sim.instructor.unmarkReviewed(ta, high);
    expect((await sim.instructor.reviewQueue(ta)).find((r) => r.interviewId === high)!.reviewed).toBe(false);
  });
});