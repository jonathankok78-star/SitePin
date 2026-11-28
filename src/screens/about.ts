// "About" screen: is SitePin installed, safe offline, and is its data protected?

import { el } from '../util/dom';
import { formatDateTime } from '../util/dates';
import { header } from '../ui/header';
import { isInstalled, whenOfflineReady } from '../pwa';
import { getStorageUsedMb, requestPersistentStorage } from '../util/storage';

export function aboutScreen(): HTMLElement {
  // --- Opened from the Home Screen? ---
  const installed = isInstalled();
  const installedRow = statusRow(
    'Installed on Home Screen',
    installed ? 'Yes' : 'No',
    installed ? 'good' : 'warn',
  );

  // --- App files saved for offline use? (the answer arrives a moment later) ---
  const offlineRow = statusRow('Ready to work offline', 'Checking…', 'neutral');
  void whenOfflineReady().then((ready) => {
    if (ready) setStatus(offlineRow, 'Yes', 'good');
    else if (import.meta.env.DEV) setStatus(offlineRow, 'Off (laptop test mode)', 'neutral');
    else setStatus(offlineRow, 'Not supported in this browser', 'warn');
  });

  // --- Has the browser promised not to clear our data? ---
  const protectedRow = statusRow('Data protected from clean-up', 'Checking…', 'neutral');
  void requestPersistentStorage().then((granted) => {
    if (granted === true) setStatus(protectedRow, 'Yes', 'good');
    else if (granted === false) setStatus(protectedRow, 'Not yet', 'warn');
    else setStatus(protectedRow, 'Unknown', 'neutral');
  });

  // --- Space used by projects, plans and photos ---
  const usedRow = statusRow('Storage used', '…', 'neutral');
  void getStorageUsedMb().then((mb) => {
    setStatus(usedRow, mb === null ? 'Unknown' : `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`, 'neutral');
  });

  // --- Signal right now (updates live when it changes) ---
  const networkRow = statusRow('Network right now', '', 'neutral');
  const updateNetwork = () =>
    setStatus(networkRow, navigator.onLine ? 'Online' : 'Offline', 'neutral');
  updateNetwork();
  window.addEventListener('online', updateNetwork);
  window.addEventListener('offline', updateNetwork);

  // --- Which build is on this phone ---
  const versionRow = statusRow('App version', formatDateTime(Date.parse(__BUILD_TIME__)), 'neutral');

  return el(
    'div',
    { class: 'page' },
    header({ title: 'About', backTo: '/' }),
    el(
      'main',
      { class: 'screen' },
      el(
        'section',
        { class: 'card' },
        el('h2', {}, 'App status'),
        installedRow,
        offlineRow,
        protectedRow,
        usedRow,
        networkRow,
        versionRow,
      ),
      // Only show the install steps when running in a normal Safari tab.
      !installed && installHelp(),
      el(
        'section',
        { class: 'card' },
        el('h2', {}, 'Keeping your data safe'),
        el(
          'ul',
          { class: 'steps' },
          el(
            'li',
            {},
            'Projects, plans and photos are stored only on this phone, inside the SitePin Home Screen icon. Removing the icon deletes them.',
          ),
          el(
            'li',
            {},
            'To keep a copy, open a project and tap "Back up now". Save the file to iCloud Drive or email it to yourself.',
          ),
          el(
            'li',
            {},
            'To bring a project back, or move it to another phone, tap "Import backup" on the list of projects.',
          ),
        ),
      ),
      el(
        'section',
        { class: 'card' },
        el('h2', {}, 'Privacy'),
        el(
          'p',
          { class: 'card-text' },
          'No accounts, no servers, no analytics, no tracking. SitePin is set up so that it cannot ' +
            'contact any website other than its own address, which it uses only to fetch updates of the app itself.',
        ),
      ),
    ),
  );
}

/** Step-by-step "Add to Home Screen" instructions. */
function installHelp(): HTMLElement {
  return el(
    'section',
    { class: 'card' },
    el('h2', {}, 'Install on your iPhone'),
    el(
      'ol',
      { class: 'steps' },
      el('li', {}, 'Open this page in Safari.'),
      el('li', {}, 'Tap the Share button (the square with an arrow pointing up).'),
      el('li', {}, 'Scroll down and tap "Add to Home Screen", then "Add".'),
      el('li', {}, 'Close Safari and open SitePin from its new Home Screen icon.'),
    ),
  );
}

type Tone = 'good' | 'warn' | 'neutral';

/** One line of the status list: a label on the left, a coloured value on the right. */
function statusRow(label: string, value: string, tone: Tone): HTMLElement {
  return el(
    'div',
    { class: 'status-row' },
    el('span', { class: 'status-label' }, label),
    el('span', { class: `status-value tone-${tone}` }, value),
  );
}

/** Change the value shown on an existing status line. */
function setStatus(row: HTMLElement, value: string, tone: Tone): void {
  const valueEl = row.querySelector('.status-value');
  if (!valueEl) return;
  valueEl.textContent = value;
  valueEl.className = `status-value tone-${tone}`;
}
