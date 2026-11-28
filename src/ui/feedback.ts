// Small on-screen feedback: a brief message ("toast") and a "please wait" overlay.

import { el } from '../util/dom';

/** Show a short message at the bottom of the screen for a couple of seconds. */
export function showToast(text: string): void {
  document.querySelector('.toast')?.remove(); // only one at a time
  const toast = el('div', { class: 'toast', role: 'status' }, text);
  document.body.append(toast);
  setTimeout(() => toast.remove(), 2500);
}

/**
 * Cover the screen with a "working..." message while something slow happens
 * (e.g. importing a large PDF), so nothing can be tapped half-way through.
 *
 *   const busy = showBusy('Reading PDF...');
 *   busy.setText('Page 2 of 5');
 *   busy.close();
 */
export function showBusy(text: string): { setText: (text: string) => void; close: () => void } {
  const label = el('div', { class: 'busy-text' }, text);
  const overlay = el(
    'div',
    { class: 'busy', role: 'alert', 'aria-busy': 'true' },
    el('div', { class: 'busy-box' }, el('div', { class: 'spinner' }), label),
  );
  document.body.append(overlay);

  return {
    setText: (newText) => {
      label.textContent = newText;
    },
    close: () => overlay.remove(),
  };
}
