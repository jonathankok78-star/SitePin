// The problem log: a short list of things that went wrong, kept on the phone.
//
// On an iPhone there is no way to see a web app's error messages, so when
// something fails in the field there would be nothing to go on. This keeps
// the last few errors (time, screen, and the technical message) so they can
// be copied from the About screen and sent to whoever looks after the app.
//
// Like everything else it stays on the phone; nothing is sent anywhere.

/** Where the list is kept (the browser's small key-value store). */
const STORE = 'sitepin-problems';
/** Only the most recent problems are kept. */
const KEEP = 30;

export interface Problem {
  when: number;
  /** Which screen was showing, e.g. "#/project/3/plan/7". */
  screen: string;
  /** The technical description of what went wrong. */
  what: string;
}

export function listProblems(): Problem[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '[]') as Problem[];
  } catch {
    return [];
  }
}

/** Add an error to the log. */
export function recordProblem(error: unknown): void {
  try {
    // An Error carries a name, a message and a "stack" (which lines of code
    // were running); the first few lines of that are enough to find the cause.
    const what =
      error instanceof Error
        ? `${error.name}: ${error.message}\n${(error.stack ?? '').split('\n').slice(0, 4).join('\n')}`
        : String(error);
    const problems = [
      ...listProblems(),
      { when: Date.now(), screen: location.hash || '#/', what: what.slice(0, 700) },
    ].slice(-KEEP);
    localStorage.setItem(STORE, JSON.stringify(problems));
  } catch {
    // The log must never cause a problem of its own.
  }
}

export function clearProblems(): void {
  try {
    localStorage.removeItem(STORE);
  } catch {
    // nothing to do
  }
}

/** The whole log as plain text, ready to copy into a message. */
export function problemsAsText(): string {
  const lines = [
    `SitePin problem log`,
    `App version: ${__BUILD_TIME__}`,
    `Device: ${navigator.userAgent}`,
    '',
  ];
  for (const problem of listProblems()) {
    lines.push(`--- ${new Date(problem.when).toISOString()}  on ${problem.screen}`, problem.what, '');
  }
  return lines.join('\n');
}

/** Also note errors that nothing else caught. Called once when the app starts. */
export function watchForProblems(): void {
  window.addEventListener('error', (event) => {
    // This particular browser notice is harmless and common; leave it out.
    if (String(event.message).includes('ResizeObserver')) return;
    recordProblem(event.error ?? event.message);
  });
  window.addEventListener('unhandledrejection', (event) => recordProblem(event.reason));
}
