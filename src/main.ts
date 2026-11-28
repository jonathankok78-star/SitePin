// SitePin starts here. This file runs once when the app opens.

import './styles.css';
import { startOfflineSupport } from './pwa';
import { requestPersistentStorage } from './util/storage';
import { watchForProblems } from './util/errorLog';
import { releaseObjectUrls } from './util/objectUrls';
import { startRouter, type Route } from './router';
import { projectListScreen } from './screens/projectList';
import { projectDetailScreen } from './screens/projectDetail';
import { planViewerScreen } from './screens/planViewer';
import { aboutScreen } from './screens/about';

// 0. Keep a note of anything that goes wrong (see the About screen).
watchForProblems();

// 1. Switch on offline support (saves the app files on the phone).
startOfflineSupport();

// 2. Ask the browser never to clear SitePin's data on its own.
void requestPersistentStorage();

// 3. Show the right screen, now and every time the address changes.
const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('index.html is missing the #app element');

startRouter((route) => {
  // Tidy up after the previous screen: close any open dialog (as if cancelled)
  // and free the memory used by its preview pictures.
  document.querySelectorAll('dialog').forEach((dialog) => dialog.dispatchEvent(new Event('cancel')));
  releaseObjectUrls();

  app.replaceChildren(screenFor(route));
  window.scrollTo(0, 0);
});

/** Build the screen that matches an address. */
function screenFor(route: Route): HTMLElement {
  switch (route.name) {
    case 'projects':
      return projectListScreen();
    case 'project':
      return projectDetailScreen(route.projectId);
    case 'plan':
      return planViewerScreen(route.projectId, route.planId);
    case 'about':
      return aboutScreen();
  }
}
