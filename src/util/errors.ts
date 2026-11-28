// Turning an error into a sentence a person can act on.

/** Describe what went wrong, in plain words where the cause is a known one. */
export function describeError(error: unknown): string {
  // The database library (Dexie) sometimes wraps the real error in "inner".
  const inner = (error as { inner?: unknown } | null)?.inner;
  const names = [error, inner].map((each) => (each instanceof Error ? each.name : ''));
  if (names.includes('QuotaExceededError')) {
    return 'The phone is out of storage space for SitePin. Free some space, then try again.';
  }
  return error instanceof Error ? error.message : String(error);
}
