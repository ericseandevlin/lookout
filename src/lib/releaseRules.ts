/** Rules for the "What's new" modal (#1950) that need no file access, so the browser can use them too. */

export type ReleaseItem = { text: string; show?: string };
export type Release = { version: string; name: string; date: string; kind: "minor" | "major"; items: ReleaseItem[] };

/** Compare two x.y.z versions: negative when a is older. */
export function cmpVersion(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/**
 * The one release to show this person, or null.
 * - Only the newest minor release that is out (its date is today or earlier). Skipped ones are on /updates.
 * - A major release never opens the modal: if the newest release is major, nothing shows.
 * - Not if they already closed it, on any device (`lastSeen`).
 * - Not for an account made on or after the release date: a first session never shows it.
 */
export function releaseToShow(all: Release[], p: { lastSeen: string | null; joinedAt: string; today: string }): Release | null {
  const out = all.filter((r) => r.date <= p.today).sort((a, b) => cmpVersion(b.version, a.version));
  const newest = out[0];
  if (!newest || newest.kind !== "minor") return null;
  if (p.lastSeen && cmpVersion(newest.version, p.lastSeen) <= 0) return null;
  if (p.joinedAt.slice(0, 10) >= newest.date) return null;
  return newest;
}

/** Pages where the modal must not open: the interview, and an Auto-apply review. It waits for the next clean load. */
export function modalBlockedOn(path: string): boolean {
  return path === "/interview" || path.startsWith("/interview/") || /^\/apply\/[^/]+/.test(path);
}
