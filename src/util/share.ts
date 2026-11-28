// Handing a finished file (the PDF report, later a backup) to the user.
//
// On the iPhone this opens the "share sheet": the panel with Mail, AirDrop,
// Save to Files, Print and so on. A phone only allows that in direct response
// to a tap, so it must be called from a button's tap handler.
//
// On a laptop, where there is a mouse and a Downloads folder, the file is
// simply downloaded instead.

/** True if this device will show a share sheet for files (rather than download them). */
export function willShare(file: File): boolean {
  const hasTouchScreen = window.matchMedia('(pointer: coarse)').matches;
  return hasTouchScreen && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
}

/**
 * Share the file (phone) or download it (laptop). The answer says what happened:
 *   'done'        it was shared or downloaded
 *   'cancelled'   the share sheet was closed without choosing anything
 *   'not-allowed' the phone refused, because too long had passed since the
 *                 tap that started it - ask for another tap and try again
 */
export async function shareOrDownload(file: File): Promise<'done' | 'cancelled' | 'not-allowed'> {
  if (willShare(file)) {
    try {
      await navigator.share({ files: [file] });
      return 'done';
    } catch (error) {
      const reason = error instanceof Error ? error.name : '';
      if (reason === 'AbortError') return 'cancelled';
      if (reason === 'NotAllowedError') return 'not-allowed';
      throw error;
    }
  }

  // Download: make a temporary link to the file and "click" it.
  const address = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = address;
  link.download = file.name;
  link.click();
  // Give the browser a minute to start the download before forgetting the address.
  window.setTimeout(() => URL.revokeObjectURL(address), 60_000);
  return 'done';
}
