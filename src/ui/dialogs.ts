// Pop-up dialogs: ask for a name, confirm a delete, pick from a short menu.
//
// Each function returns a Promise, so screens can simply write:
//   const name = await askText({ title: 'New project' });
//   if (name) { ... }
//
// They use the browser's built-in <dialog> element, which handles dimming the
// background and keeping taps away from the screen underneath.

import { el } from '../util/dom';

/**
 * Show a dialog and wait for it to close.
 * build() creates the contents; it receives a close(result) function to call
 * when the user picks something. Tapping outside the dialog closes it with null.
 */
export function openDialog<T>(
  build: (close: (result: T | null) => void) => Node[],
  extraClass = '',
): Promise<T | null> {
  return new Promise((resolve) => {
    const dialog = el('dialog', { class: `dialog ${extraClass}` });
    let finished = false;

    const close = (result: T | null) => {
      if (finished) return;
      finished = true;
      dialog.close();
      dialog.remove();
      resolve(result);
    };

    // The contents go in an inner box, so a tap that lands directly on the
    // <dialog> itself can only be a tap on the dimmed area around it.
    dialog.append(el('div', { class: 'dialog-body' }, ...build(close)));
    // For the first moments, taps on the dialog are ignored. Otherwise the
    // very touch that opened it (e.g. a finger lifting after dropping a pin)
    // could land on one of its buttons, or on the dimmed area, by accident.
    // ("isTrusted" is true only for real taps, not for ones the app makes itself.)
    const openedAt = performance.now();
    const tooSoon = () => performance.now() - openedAt < 400;
    dialog.addEventListener(
      'click',
      (event) => {
        if (event.isTrusted && tooSoon()) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      true, // "capture": this runs before any button's own tap handler
    );
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog && !tooSoon()) close(null);
    });
    // "cancel" fires for the Esc key on a keyboard.
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close(null);
    });

    document.body.append(dialog);
    dialog.showModal();
  });
}

/** Ask for one line of text. Resolves to the trimmed text, or null if cancelled. */
export function askText(options: {
  title: string;
  value?: string;
  placeholder?: string;
  okLabel?: string;
}): Promise<string | null> {
  return openDialog<string>((close) => {
    const input = el('input', {
      class: 'text-input',
      type: 'text',
      value: options.value ?? '',
      placeholder: options.placeholder ?? '',
      maxlength: 80,
      autocomplete: 'off',
      autocapitalize: 'sentences',
      enterkeyhint: 'done',
    });

    const form = el(
      'form',
      {
        // Runs for both the OK button and the keyboard's "Done" key.
        onsubmit: (event: Event) => {
          event.preventDefault();
          const text = input.value.trim();
          if (text) close(text);
          else input.focus(); // empty: keep the dialog open
        },
      },
      el('h2', { class: 'dialog-title' }, options.title),
      input,
      el(
        'div',
        { class: 'dialog-buttons' },
        el('button', { class: 'btn btn-plain', type: 'button', onclick: () => close(null) }, 'Cancel'),
        el('button', { class: 'btn', type: 'submit' }, options.okLabel ?? 'OK'),
      ),
    );

    // Put the cursor in the box (with any existing text selected) once it is on screen.
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
    return [form];
  });
}

/** Ask a yes/no question. danger: true makes the confirm button red (for deletes). */
export async function askConfirm(options: {
  title: string;
  message: string;
  okLabel: string;
  danger?: boolean;
}): Promise<boolean> {
  const answer = await openDialog<boolean>((close) => [
    el('h2', { class: 'dialog-title' }, options.title),
    el('p', { class: 'dialog-message' }, options.message),
    el(
      'div',
      { class: 'dialog-buttons' },
      el('button', { class: 'btn btn-plain', onclick: () => close(false) }, 'Cancel'),
      el(
        'button',
        { class: options.danger ? 'btn btn-danger' : 'btn', onclick: () => close(true) },
        options.okLabel,
      ),
    ),
  ]);
  return answer === true;
}

/** Show a message with a single OK button (used for errors). */
export async function showMessage(title: string, message: string): Promise<void> {
  await openDialog<true>((close) => [
    el('h2', { class: 'dialog-title' }, title),
    el('p', { class: 'dialog-message' }, message),
    el(
      'div',
      { class: 'dialog-buttons' },
      el('button', { class: 'btn', onclick: () => close(true) }, 'OK'),
    ),
  ]);
}

/**
 * Show a short menu at the bottom of the screen and return the chosen value,
 * or null if cancelled.
 */
export function chooseAction<T>(
  title: string,
  choices: Array<{ label: string; value: T; danger?: boolean }>,
): Promise<T | null> {
  return openDialog<T>(
    (close) => [
      el('h2', { class: 'dialog-title sheet-title' }, title),
      ...choices.map((choice) =>
        el(
          'button',
          {
            class: choice.danger ? 'sheet-item sheet-item-danger' : 'sheet-item',
            onclick: () => close(choice.value),
          },
          choice.label,
        ),
      ),
      el('button', { class: 'sheet-item sheet-cancel', onclick: () => close(null) }, 'Cancel'),
    ],
    'sheet',
  );
}
