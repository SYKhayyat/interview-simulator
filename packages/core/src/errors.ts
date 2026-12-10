export type ErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'notice_required'
  | 'daily_cap'
  | 'empty_transcript'
  | 'ai_unavailable'
  | 'invalid'
  | 'conflict'
  | 'rate_limited';

/** An expected failure with a message a user can read. */
export class DomainError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export const isDomainError = (e: unknown): e is DomainError => e instanceof DomainError;

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
