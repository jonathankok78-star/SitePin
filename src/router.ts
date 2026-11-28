// Screen switching.
//
// The part of the address after "#" says which screen is showing:
//   #/              the list of projects
//   #/project/3          project number 3
//   #/project/3/plan/7   plan number 7 of project 3, in the plan viewer
//   #/about              the app status screen
// Using "#" addresses means everything stays inside the one page, which is
// what GitHub Pages and offline mode need.

export type Route =
  | { name: 'projects' }
  | { name: 'project'; projectId: number }
  | { name: 'plan'; projectId: number; planId: number }
  | { name: 'about' };

/** Work out which screen an address like "#/project/3" refers to. */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const isNumber = (text: string | undefined) => /^\d+$/.test(text ?? '');

  if (parts[0] === 'about') return { name: 'about' };
  if (parts[0] === 'project' && isNumber(parts[1])) {
    const projectId = Number(parts[1]);
    if (parts[2] === 'plan' && isNumber(parts[3])) {
      return { name: 'plan', projectId, planId: Number(parts[3]) };
    }
    return { name: 'project', projectId };
  }
  return { name: 'projects' }; // anything unrecognised shows the project list
}

// How many screens deep we have gone since the app opened. It tells the Back
// button whether there is a previous screen to return to.
let stepsIntoApp = 0;

/** Go forward to another screen, e.g. navigate('/project/3'). */
export function navigate(path: string): void {
  stepsIntoApp++;
  location.hash = path;
}

/**
 * Go back one screen. If the app was opened directly on this screen (so there
 * is nothing to go back to), show fallbackPath instead.
 */
export function goBack(fallbackPath: string): void {
  if (stepsIntoApp > 0) {
    stepsIntoApp--;
    history.back();
  } else {
    location.replace(`#${fallbackPath}`);
  }
}

// Jobs to run when the current screen is left, e.g. "close the open PDF".
let leaveJobs: Array<() => void> = [];

/** A screen calls this to register tidy-up work for when the user leaves it. */
export function whenLeavingScreen(job: () => void): void {
  leaveJobs.push(job);
}

/** Start listening for address changes; show(route) is called for each one. */
export function startRouter(show: (route: Route) => void): void {
  const update = () => {
    // Let the screen being left tidy up before the next one is built.
    const jobs = leaveJobs;
    leaveJobs = [];
    for (const job of jobs) job();

    show(parseRoute(location.hash));
  };
  window.addEventListener('hashchange', update);
  update();
}
