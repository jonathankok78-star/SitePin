// Protecting the data stored on the phone.
//
// By default a browser is allowed to clear a website's stored data when the
// phone runs low on space. Asking for "persistent storage" tells it that
// SitePin's data is important and must be kept.

/**
 * Ask the browser to keep SitePin's data permanently.
 * Returns true (granted), false (refused), or null (this browser cannot say).
 * Safe to call every time the app starts.
 */
export async function requestPersistentStorage(): Promise<boolean | null> {
  if (!navigator.storage?.persist) return null;
  try {
    // Already granted on an earlier visit?
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}

/** How much space SitePin is using, in megabytes (null if the browser cannot say). */
export async function getStorageUsedMb(): Promise<number | null> {
  if (!navigator.storage?.estimate) return null;
  try {
    const { usage } = await navigator.storage.estimate();
    return usage === undefined ? null : usage / (1024 * 1024);
  } catch {
    return null;
  }
}
