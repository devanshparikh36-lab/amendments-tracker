import { cache } from "react";
import { unstable_cache } from "next/cache";
import { Pool, types } from "pg";
import * as schema from "./schema";

// Keep DATE columns as "YYYY-MM-DD" strings; the default conversion to a local-midnight Date shifts days in IST.
types.setTypeParser(types.builtins.DATE, (v) => v);

// One pool per serverless instance. Neon needs SSL; local Postgres does not.
const globalForDb = globalThis as unknown as { __pgPool?: Pool };

function makePool() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const needsSsl = !/localhost|127\.0\.0\.1/.test(url);
  return new Pool({
    connectionString: url,
    max: 4,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  });
}

/** The connection pool, built on first use rather than on import.
 *
 * This used to run at module scope, which meant importing this file demanded DATABASE_URL — and `next build`
 * imports every route module while collecting them. On a site whose environment has not been filled in yet the
 * build therefore died with "DATABASE_URL is not set", exit code 2, before rendering anything. A brand new
 * Netlify site failed its first build for exactly that reason, which reads as a broken repository rather than
 * an unset variable.
 *
 * Nothing about the build needs a database: every page here is rendered per request. So the requirement should
 * arrive with the first query, not with the import.
 */
export function getPool(): Pool {
  return (globalForDb.__pgPool ??= makePool());
}

export { schema };

// How long a query result may be reused. Collection runs once a day, at 07:00 IST, so minutes of staleness cost
// nothing, while the saving is the entire round trip: opening a connection to Neon costs ~1.9s from cold
// (the free plan suspends the compute when idle) and each query another 150-300ms on top. Every page was
// paying that on every click, because every route was marked force-dynamic.
/* The default life of a cached read, and a ceiling on every page that performs one.
 *
 * Not just a database saving: `unstable_cache` entries carry a revalidate, and Next takes the shortest one
 * anywhere in a route's tree as the route's own. So this number is also the longest any page doing a query
 * can be held by the CDN, whatever that page declares for itself. Routes here declare 3600 and were being
 * handed 600 by this line.
 *
 * An hour suits what is stored. Statutory text and the documents filed against it change when collection
 * runs, once a day at 07:00; nothing here is live data. The reads that genuinely need to be fresher pass
 * LIVE_SECONDS explicitly -- the status page, the admin console, a reader's own saved state -- and are
 * unaffected by this default, as are the 14 call sites that name their own.
 */
/* A day, raised from an hour on 1 Dec 2026, and the default matters as much as the value.
 *
 * This number is not only how long a query result is reused. Next takes the SHORTEST revalidate anywhere in
 * a route's tree, and the TTL on a cached read counts, so this is also a ceiling on every cached page on the
 * site. The note above records that being discovered at 600; it was then raised to 3600 and the same thing
 * happened again at 3600. On 1 Dec the five routes that declare `revalidate` were raised to 86400 and the
 * build still emitted 101 pages at 3600 -- because this line, not those five, was the ceiling.
 *
 * So it is written as a default rather than left to QUERY_CACHE_SECONDS. An environment variable that is not
 * set is 3600, and it was not set: the Netlify project carried six variables and this was not among them.
 * Tuning from outside is still possible and still free; what is not acceptable is a ceiling that silently
 * reverts to an hour because nobody set a variable.
 *
 * Why a day is safe. Collection runs once, at 07:00, and is the only thing that changes any of this. It calls
 * /api/revalidate when it finishes, which drops every entry tagged "db" -- so freshness comes from the event
 * and this TTL is a backstop for the case where that call fails. It fails loudly: the workflow step emits a
 * warning rather than passing quietly.
 *
 * Why it is worth it. The TTL decides what a crawl costs. Roughly 12,400 cached pages, one full re-render per
 * page per TTL, each with its queries behind it: at an hour a crawler can force twenty-four times the work it
 * can force at a day. On 17 November one crawl spent 8.1 GB-hours, a third of the month's compute, and
 * emptied the account for the second time.
 *
 * Set QUERY_CACHE_SECONDS to tighten it -- 21600 bounds a failed purge to six hours -- at twenty-four times
 * the crawl exposure. That is the trade, and it is now an explicit one.
 */
const CACHE_SECONDS = Number(process.env.QUERY_CACHE_SECONDS ?? 604800);

async function runQuery<T>(text: string, params: unknown[]): Promise<T[]> {
  const started = Date.now();
  const res = await getPool().query(text, params);
  // LOG_DB_HITS=1 prints every query that actually reached Neon, which is the only way to tell a cache hit
  // from a miss: the page timing alone cannot, especially in development where the data cache is disabled.
  if (process.env.LOG_DB_HITS) {
    console.log(`[db] ${Date.now() - started}ms  ${text.replace(/\s+/g, " ").slice(0, 70)}`);
  }
  return res.rows as T[];
}

// Plain SQL helper for the read paths that are easier to express directly (full-text search, aggregates).
// Cached on the SQL and its parameters, so identical reads share one result across requests and visitors.
// Safe because every page here shows the same public content to everyone: the passcode gate is a door, not
// a per-visitor view, so no cache entry can carry one person's data to another.
// Two layers, because they solve different problems.
//
// React's cache() deduplicates within a single render: generateMetadata and the page body both ask for the
// same instrument, and without this that is two round trips on every instrument page. It works everywhere,
// including development.
//
// unstable_cache reuses results across requests and visitors. Next disables the data cache in development, so
// its effect only shows once deployed -- do not conclude from a dev timing that it is not working.
const readThrough = cache(async (text: string, paramsJson: string, ttlSeconds: number): Promise<unknown[]> => {
  const params = JSON.parse(paramsJson) as unknown[];
  if (!ttlSeconds) return runQuery<unknown>(text, params);
  const cached = unstable_cache(() => runQuery<unknown>(text, params), ["sql", text, paramsJson], {
    revalidate: ttlSeconds,
    tags: ["db"],
  });
  try {
    return await cached();
  } catch (err) {
    // A cache that cannot store the answer must not stop the page showing it.
    //
    // Next refuses a single data-cache entry over 2MB and throws, which is how a query returning a whole
    // Act's text took a page down rather than merely failing to cache. The query itself was the bug and is
    // fixed, but the shape of the failure is worth defending against: any future query that grows past the
    // ceiling should get slower, not broken.
    if (process.env.LOG_DB_HITS) console.log(`[db] cache bypassed: ${(err as Error).message}`);
    return runQuery<unknown>(text, params);
  }
});

export async function query<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
  ttlSeconds: number = CACHE_SECONDS,
): Promise<T[]> {
  return (await readThrough(text, JSON.stringify(params), ttlSeconds)) as T[];
}

// For readings that are about freshness itself -- collector health, queue depth, "last checked" -- where a
// ten-minute-old answer would be worse than a slow one, because the whole point of the number is whether
// the pipeline is alive right now.
export const LIVE_SECONDS = 30;
