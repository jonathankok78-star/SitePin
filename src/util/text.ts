// Small text helpers.

/** plural(1, 'plan') -> "1 plan";  plural(3, 'plan') -> "3 plans" */
export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** "Block A plans.pdf" -> "Block A plans" */
export function withoutPdfExtension(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '');
}

/** Make text safe to use in a file name: characters that are not allowed there become spaces. */
export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'file';
}
