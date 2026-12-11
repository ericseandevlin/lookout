/**
 * A request that never reached the server (offline, a dropped connection, a laptop waking up) fails in the browser with
 * a bare "Failed to fetch" or "Load failed". People saw that raw text on the interview and the master resume build
 * (walkthroughs 2026-11-23, 12-10, 12-11): say it in plain words instead.
 */
export const OFFLINE = "Lost the connection. Check you're online, then try again.";

export async function reach<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof TypeError) throw new Error(OFFLINE);
    throw e;
  }
}
