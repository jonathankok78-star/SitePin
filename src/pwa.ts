// Offline support and app updates.
//
// The "service worker" is a small background script (generated at build time
// by vite-plugin-pwa) that keeps a copy of every app file on the phone.
// This file switches it on and reports its status to the rest of the app.

import { registerSW } from 'virtual:pwa-register';
import { el } from './util/dom';

/** True when SitePin was opened from the Home Screen icon (not a Safari tab). */
export function isInstalled(): boolean {
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia('(display-mode: standalone)').matches;
}

/**
 * Resolves to true once the app files are saved on the phone, so the app can
 * open with no signal. Resolves to false if that is not possible here
 * (e.g. while developing with "npm run dev", where offline mode is off).
 */
export function whenOfflineReady(): Promise<boolean> {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return Promise.resolve(false);
  // "ready" only completes once a service worker is installed and active.
  return navigator.serviceWorker.ready.then(() => true);
}

/** Switch on the service worker. Call once when the app starts. */
export function startOfflineSupport(): void {
  const applyUpdate = registerSW({
    // Called when a newer version of SitePin has been downloaded in the background.
    onNeedRefresh() {
      showUpdateBanner(() => void applyUpdate(true)); // true = reload with the new version
    },
  });
}

/** A small bar at the bottom of the screen: "New version ready - Update". */
function showUpdateBanner(onUpdate: () => void): void {
  if (document.querySelector('.update-banner')) return; // already showing

  const banner = el(
    'div',
    { class: 'update-banner', role: 'status' },
    el('span', {}, 'A new version of SitePin is ready.'),
    el('button', { class: 'btn btn-small', onclick: onUpdate }, 'Update'),
  );
  document.body.append(banner);
}
