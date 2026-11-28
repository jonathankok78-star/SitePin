// Screen switching.
//
// The part of the address after "#" says which screen is showing:
//   #/              the list of projects
//   #/project/3     project number 3
//   #/about         the app status screen
// Using "#" addresses means everything stays inside the one page, which is
// what GitHub Pages and offline mode need.

export type Route =
  | { name: 'projects' }
  | { name: 'project'; projectId: number }
  | { name: 'about' };

/** Work out which screen an address like "#/project/3" refers to. */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);

  if (parts[0] === 'about') return { name: 'about' };
  if (parts[0] === 'project' && /^\d+$/.test(parts[1] ?? '')) {
    return { name: 'project', projectId: Number(parts[1]) };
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

/** Start listening for address changes; show(route) is called for each one. */
export function startRouter(show: (route: Route) => void): void {
  const update = () => show(parseRoute(location.hash));
  window.addEventListener('hashchange', update);
  update();
}
