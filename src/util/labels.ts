// Photo labels of the form "prefix.number", e.g. "1.5" or "R.12".
//
// The prefix is chosen for each plan (usually the floor level); the number
// after the dot runs up by itself as photos are added. These helpers take
// labels apart, put them together, and shorten a list of them for a pin.

/** Put a label together: makeLabel("1", 5) -> "1.5". */
export function makeLabel(prefix: string, number: number): string {
  return `${prefix}.${number}`;
}

/** Take a label apart: "1.5" -> { prefix: "1", number: 5 }. Returns null if it is not a label. */
export function splitLabel(label: string): { prefix: string; number: number } | null {
  const dot = label.lastIndexOf('.');
  const number = Number(label.slice(dot + 1));
  if (dot < 1 || !Number.isInteger(number) || number < 1) return null;
  return { prefix: label.slice(0, dot), number };
}

/**
 * Tidy what was typed as a prefix: only letters, digits and dashes are kept
 * (a dot would be confused with the dot before the number), at most 6 characters.
 */
export function cleanPrefix(typed: string): string {
  return typed.replace(/[^A-Za-z0-9-]/g, '').slice(0, 6);
}

/**
 * A short way of writing a pin's labels, for the marker on the plan:
 *   ["1.5"]               -> "1.5"
 *   ["1.5", "1.6", "1.7"] -> "1.5-1.7"   (a run of numbers)
 *   ["1.5", "1.8"]        -> "1.5, 1.8"
 */
export function summariseLabels(labels: string[]): string {
  // Sort by prefix, then by number.
  const parts = labels
    .map((label) => splitLabel(label))
    .filter((part) => part !== null)
    .sort((a, b) => a.prefix.localeCompare(b.prefix) || a.number - b.number);

  const pieces: string[] = [];
  let index = 0;
  while (index < parts.length) {
    // Find how far the run of consecutive numbers (same prefix) goes.
    const first = parts[index]!;
    let last = first;
    while (
      index + 1 < parts.length &&
      parts[index + 1]!.prefix === first.prefix &&
      parts[index + 1]!.number === last.number + 1
    ) {
      index++;
      last = parts[index]!;
    }
    pieces.push(
      last === first
        ? makeLabel(first.prefix, first.number)
        : `${makeLabel(first.prefix, first.number)}-${makeLabel(last.prefix, last.number)}`,
    );
    index++;
  }
  return pieces.join(', ');
}

/** What a pin's marker says: its photo labels if it has any, otherwise its pin number. */
export function pinCaption(pin: { number: number; photoLabels?: string[] }): string {
  const labels = pin.photoLabels ?? [];
  return labels.length > 0 ? summariseLabels(labels) : String(pin.number);
}

/** A guess at a plan's prefix from its name: "Level 3" -> "3", "Roof plan" -> "R". */
export function guessPrefix(planName: string): string {
  const digits = /\d+/.exec(planName);
  if (digits) return digits[0];
  if (/roof/i.test(planName)) return 'R';
  if (/basement/i.test(planName)) return 'B';
  return '';
}
