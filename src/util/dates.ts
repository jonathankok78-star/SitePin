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

/** e.g. "2026-11-28" (used in file names, where it sorts nicely). */
export function formatIsoDate(ms: number): string {
  const date = new Date(ms);
  const twoDigits = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
}
