// The navy title bar at the top of every screen.

import { el } from '../util/dom';
import { goBack } from '../router';

interface HeaderOptions {
  title: string;
  /** If given, a Back button is shown; this is where it goes when there is no previous screen. */
  backTo?: string;
  /** Optional button on the right, e.g. "More". */
  action?: { label: string; onClick: () => void };
}

export function header({ title, backTo, action }: HeaderOptions): HTMLElement {
  return el(
    'header',
    { class: 'app-header' },
    // Left: Back button (or an empty spacer so the title stays centred)
    backTo !== undefined
      ? el('button', { class: 'header-btn', onclick: () => goBack(backTo) }, '‹ Back')
      : el('span', { class: 'header-side' }),
    el('h1', {}, title),
    // Right: action button (or spacer)
    action
      ? el('button', { class: 'header-btn header-btn-right', onclick: action.onClick }, action.label)
      : el('span', { class: 'header-side' }),
  );
}
