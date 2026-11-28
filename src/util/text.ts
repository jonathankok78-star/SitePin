// Small text helpers.

/** plural(1, 'plan') -> "1 plan";  plural(3, 'plan') -> "3 plans" */
export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** "Block A plans.pdf" -> "Block A plans" */
export function withoutPdfExtension(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '');
}
