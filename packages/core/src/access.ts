import type { Account } from './types.ts';

/** Staff, or a dev-mode session viewing as staff. The server and the web UI both decide with this. */
export const isStaff = (a: Account | null | undefined): boolean =>
  a?.dev ? a.dev.viewAs === 'staff' : a?.role === 'team' || a?.role === 'instructor';

/**
 * May use the eval screen: listed in ADMIN_EMAILS, or a dev-mode session
 * viewing as staff (the dev password stands in for the admin list when testing).
 */
export const isAdmin = (a: Account | null | undefined): boolean =>
  !!a?.admin || a?.dev?.viewAs === 'staff';

/** The fixed /grader test account: ordinary user rights, no daily limits, typed answers. */
export const isGrader = (a: Account | null | undefined): boolean => a?.grader === true;

/** Accounts the per-day caps and budget checks never refuse: staff, dev mode, and the grader account. */
export const isUnlimited = (a: Account | null | undefined): boolean =>
  isStaff(a) || isGrader(a) || !!a?.dev?.noCap;
