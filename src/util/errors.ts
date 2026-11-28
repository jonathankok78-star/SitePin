// Turning an error into a sentence a person can act on.

import { recordProblem } from './errorLog';

/**
 * Describe what went wrong, in plain words where the cause is a known one.
 * The technical details are also added to the problem log (see errorLog.ts),
 * since this is called exactly when something is about to be reported on screen.
 */
export function describeError(error: unknown): string {
  recordProblem(error);

  // The database library (Dexie) sometimes wraps the real error in "inner".
  const inner = (error as { inner?: unknown } | null)?.inner;
  const names = [error, inner].map((each) => (each instanceof Error ? each.name : ''));

  if (names.includes('QuotaExceededError')) {
    return 'The phone is out of storage space for SitePin. Free some space, then try again.';
  }
  if (names.includes('PasswordException')) {
    return 'This PDF is password-protected. Remove the password, then import it again.';
  }
  if (names.includes('InvalidPDFException')) {
    return 'This file is not a valid PDF, or it is damaged.';
  }
  return error instanceof Error ? error.message : String(error);
}
