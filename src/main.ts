// SitePin starts here. This file runs once when the app opens.

import './styles.css';
import { el } from './util/dom';
import { startOfflineSupport } from './pwa';
import { renderAbout } from './screens/about';

// 1. Switch on offline support (saves the app files on the phone).
startOfflineSupport();

// 2. Draw the screen: a title bar, then the current screen below it.
const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('index.html is missing the #app element');

app.append(
  el('header', { class: 'app-header' }, el('h1', {}, 'SitePin')),
  renderAbout(),
);
