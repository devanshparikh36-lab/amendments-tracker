import { NextResponse } from "next/server";
import { lastRevised } from "@/lib/queries";

// The masthead's "Last checked" time, served apart from the pages that show it.
//
// It used to be read in the root layout, and that one read set the cache ceiling for the whole site. Next
// takes the SHORTEST revalidate anywhere in a route's tree, the revalidate on every cached database read
// included, so `lastRevised()` at a day meant no page could be cached beyond a day however long it asked
// for -- five routes declared 86400 and all five were held there by this single query. The ceiling is
// recorded beside HEADER_STAMP_SECONDS in lib/queries.ts and in layout.tsx, where two earlier attempts to
// raise these numbers were quietly defeated by exactly this.
//
// A route handler is not under the root layout, so nothing here constrains a page. The pages went to a week;
// the stamp stayed accurate to the minute. That is the whole reason this file exists.
//
// `force-dynamic` so the handler itself is never cached as a static response. It is not a per-request
// database read, though: `lastRevised()` keeps its own HEADER_STAMP_SECONDS entry and collection drops it
// through /api/revalidate when a run finishes, so a burst of readers shares one row and the value is right
// within a minute of the run.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { checked, added } = await lastRevised();
    return NextResponse.json(
      { checked, added },
      // no-store on the response, not on the query behind it. The client asks on every page load and must
      // not be handed a CDN copy from last week; what it asks for is already shared in the data cache.
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    // The masthead rendered without this for the same reason: a stamp is not worth an error page. The
    // component treats nulls as "show nothing", which is what the server-rendered version did too.
    return NextResponse.json(
      { checked: null, added: null },
      { status: 200, headers: { "cache-control": "no-store" } },
    );
  }
}
