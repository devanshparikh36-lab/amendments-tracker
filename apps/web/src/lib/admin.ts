import { timingSafeEqual } from "node:crypto";

/* The admin gate, in one place because there are now two doors.
 *
 * It was a function inside the admin page, which was right while the page was the only thing behind it.
 * Adding a route that can write -- create a reader, delete one and everything they have saved -- means a
 * second check, and two copies of an access check drift. The one that drifts is never the one being read.
 *
 * ADMIN_KEY is set in Netlify (Project configuration > Environment variables) and cannot live in the
 * repository, which is public. With it unset this refuses everyone including the owner, which is the right
 * way round for a page that is otherwise world-readable.
 */

/** Constant-time comparison of a supplied value against a configured secret.
 *
 * Split out from `authorised` when a second secret appeared (REVALIDATE_KEY, for the cache purge the
 * collection run triggers). The split is the same argument the header of this file already makes about
 * there being two doors: the comparison is the part that must not be copied, because a copy is what drifts,
 * and the copy that drifts is never the one being read.
 *
 * Returns false when either side is missing, so an unset secret refuses everyone rather than admitting
 * everyone -- the right way round, and the behaviour the admin page depends on.
 */
export function matchesSecret(given: string | undefined | null, want: string | undefined | null): boolean {
  if (!want || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  // Length first and separately: timingSafeEqual throws on a length mismatch rather than returning false,
  // and the length of a secret is not the part worth hiding.
  return a.length === b.length && timingSafeEqual(a, b);
}

export function authorised(given: string | undefined | null): boolean {
  return matchesSecret(given, process.env.ADMIN_KEY);
}

export const MAX_EMAIL = 254;

/** The same shape the reader routes accept, so an address cannot be valid in one place and not the other. */
export function validEmail(v: string): boolean {
  return v.length >= 5 && v.length <= MAX_EMAIL && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
}
