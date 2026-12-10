import type { Account } from './types.ts';

/** Staff, or a dev-mode session viewing as staff. The server and the web UI both decide with this. */
export const isStaff = (a: Account | null | undefined): boolean =>
  a?.dev ? a.dev.viewAs === 'staff' : a?.role === 'team' || a?.role === 'instructor';
