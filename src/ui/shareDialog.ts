// The "ready to share" dialog for a finished file (a report or a backup).
//
// Sharing gets its own button because a phone only opens the share sheet in
// direct response to a tap; if the file took a while to make, the tap that
// started it no longer counts.

import { el } from '../util/dom';
import { describeError } from '../util/errors';
import { shareOrDownload, willShare } from '../util/share';
import { openDialog, showMessage } from './dialogs';

/**
 * Show the dialog and wait until it closes.
 * Answers true if the file was shared (or, on a laptop, downloaded);
 * false if the dialog was closed without that happening.
 */
export async function offerFile(options: {
  /** e.g. "Report ready" */
  title: string;
  /** Lines shown under the title, e.g. the size and the file name. */
  details: string;
  file: File;
  /** What to call the file on the button: "Share report", "Save backup"... */
  noun: string;
  /** If given, a "Preview" button is shown; this is what it does. */
  preview?: () => Promise<void>;
}): Promise<boolean> {
  const shared = await openDialog<boolean>((close) => [
    el('h2', { class: 'dialog-title' }, options.title),
    el('p', { class: 'dialog-message' }, options.details),
    // Look before you share: opens the file's pages on screen. (The "..."
    // adds the button to the dialog only when a preview was provided.)
    ...(options.preview
      ? [
          el(
            'button',
            {
              class: 'btn btn-wide btn-plain',
              onclick: async () => {
                try {
                  await options.preview?.();
                } catch (error) {
                  void showMessage('Could not show the preview', describeError(error));
                }
              },
            },
            'Preview',
          ),
        ]
      : []),
    el(
      'div',
      { class: 'dialog-buttons' },
      el('button', { class: 'btn btn-plain', onclick: () => close(false) }, 'Close'),
      el(
        'button',
        {
          class: 'btn',
          onclick: async () => {
            try {
              // If the share sheet is closed without choosing anything, the
              // dialog stays, so the button can simply be tapped again.
              if ((await shareOrDownload(options.file)) === 'done') close(true);
            } catch (error) {
              void showMessage('Could not share the file', describeError(error));
            }
          },
        },
        `${willShare(options.file) ? 'Share' : 'Save'} ${options.noun}`,
      ),
    ),
  ]);
  return shared === true;
}

/** A file's size in words, e.g. "850 KB" or "3.4 MB". */
export function fileSize(file: Blob): string {
  const megabyte = 1024 * 1024;
  return file.size < megabyte
    ? `${Math.round(file.size / 1024)} KB`
    : `${(file.size / megabyte).toFixed(1)} MB`;
}
