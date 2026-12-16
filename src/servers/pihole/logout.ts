import { serverFetch } from '../../demo';

/**
 * Ends a Pi-hole session on the server (`DELETE /api/auth`).
 *
 * Pi-hole allows only a limited number of sessions at once and asks clients to log out
 * when they are done, so the app releases the session whenever it stops using one.
 * It is best effort: if the server can't be reached, it expires on its own after a while.
 */
export async function logoutPiholeSession(baseUrl: string, sid: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    await serverFetch(`${baseUrl}/api/auth`, {
      method: 'DELETE',
      headers: { 'X-FTL-SID': sid },
      signal: controller.signal,
    });
  } catch {
    // Nothing to do; Pi-hole expires idle sessions itself.
  } finally {
    clearTimeout(timer);
  }
}
