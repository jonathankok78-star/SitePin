// Date formatting, in the phone's own time zone.
// Dates are stored as numbers (milliseconds since 1970); these turn them into text.

/** e.g. "28 Nov 2026" */
export function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-SG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** e.g. "28 Nov 2026, 14:05" */
export function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString('en-SG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
