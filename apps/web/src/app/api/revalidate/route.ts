import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { matchesSecret } from "@/lib/admin";

/* Drop every cached database read, so the site shows the collection run that has just finished.
 *
 * The problem this solves is a trade that used to have no good side. Cached reads carry a TTL, and that one
 * number was being asked to answer two questions at once: how stale may a reader's view be, and how often
 * may Neon be woken. They pull in opposite directions. An hour kept the masthead honest and woke the
 * database twenty-four times a day; six hours cut the waking and let the "Last checked" stamp lag behind
 * the 07:00 run for most of a morning, on a site whose whole claim is being current about the law.
 *
 * Collection knows the answer to both. It knows exactly when the data changed, because it is what changed
 * it. So the TTL stops being a freshness mechanism and becomes only a backstop: the pipeline calls this
 * when it finishes, the cache is dropped, and the next reader gets today's data. Freshness is driven by the
 * event rather than guessed at by a timer, and the database sleeps in between.
 *
 * One tag does it. Every cached query in db/index.ts is tagged "db" -- it was tagged that way before this
 * route existed, which is the only reason this is thirty lines and not a refactor.
 *
 * The key travels in a HEADER, not the query string and not the body. api/admin/readers takes its key in
 * the body and explains why: a query string lands in Referer headers and browser history. Neither applies
 * to a call from a GitHub runner, but a third thing does -- query strings are routinely written to server
 * access logs, and headers are not. Same reasoning as that file, one step further.
 *
 * A separate secret from ADMIN_KEY on purpose. This key buys cache invalidation, which costs a little
 * compute and nothing else. ADMIN_KEY opens a console listing every reader's email address. Putting that
 * one into CI to save managing a second secret would widen the blast radius of the wrong one of the two.
 *
 * 404 rather than 401, matching api/admin/readers: an unauthenticated caller learns nothing about whether
 * this route exists.
 */

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!matchesSecret(req.headers.get("x-revalidate-key"), process.env.REVALIDATE_KEY)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  revalidateTag("db");

  return NextResponse.json(
    { ok: true, purged: "db", at: new Date().toISOString() },
    { headers: { "cache-control": "no-store" } },
  );
}
