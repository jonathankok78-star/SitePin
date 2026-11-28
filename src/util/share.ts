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
 * Share the file (phone) or download it (laptop).
 * Finishes when the share sheet has closed; closing it without choosing
 * anything is not an error.
 */
export async function shareOrDownload(file: File): Promise<void> {
  if (willShare(file)) {
    try {
      await navigator.share({ files: [file] });
    } catch (error) {
      // "AbortError" just means the share sheet was closed without sharing.
      if (!(error instanceof Error && error.name === 'AbortError')) throw error;
    }
    return;
  }

  // Download: make a temporary link to the file and "click" it.
  const address = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = address;
  link.download = file.name;
  link.click();
  // Give the browser a minute to start the download before forgetting the address.
  window.setTimeout(() => URL.revokeObjectURL(address), 60_000);
}
