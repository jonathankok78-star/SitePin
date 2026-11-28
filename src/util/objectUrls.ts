// Showing pictures that are stored in the database.
//
// To display stored image bytes in an <img>, the browser needs a temporary
// address for them (an "object URL"). Each one holds memory until released,
// so we keep a list and release them all whenever the screen changes.

const liveUrls: string[] = [];

/** Get a temporary address for some stored JPEG bytes, for use as <img src>. */
export function jpegUrl(bytes: ArrayBuffer): string {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
  liveUrls.push(url);
  return url;
}

/** Release every address handed out so far. Called before a screen is redrawn. */
export function releaseObjectUrls(): void {
  for (const url of liveUrls) URL.revokeObjectURL(url);
  liveUrls.length = 0;
}
