import { replayQueue } from "./offlineQueue";

/**
 * Reloads the app so it picks up the latest version and data.
 * Pages are fetched network-first by the app-cache worker, so a reload always
 * brings in the newest deployment when there is a connection.
 */
export async function refreshApp(): Promise<void> {
  // Look for a newer app-cache worker too (cheap; never wait long for it)
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await Promise.race([
        reg.update().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ]);
    }
  } catch {
    // ignore
  }
  // Send any edits made offline first so they are not lost by the reload
  try {
    await Promise.race([
      replayQueue(),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  } catch {
    // ignore
  }
  window.location.reload();
}
