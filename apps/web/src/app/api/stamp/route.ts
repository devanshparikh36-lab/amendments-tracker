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
      {
        headers: {
          // Two different caches, on purpose.
          //
          // `cache-control: no-store` is for the browser: a reader who leaves a tab open overnight and comes
          // back should not be shown yesterday's stamp from their own disk cache.
          //
          // `netlify-cdn-cache-control` is for the edge, and it is what bounds the cost of this endpoint.
          // Every page view calls it, which is ~100 a day from real readers and fine -- but a headless
          // scraper that executes JavaScript would call it once per page, and at the 339,000 requests a day
          // this site saw on 12 Dec that is 339,000 function invocations for a value that changes once a
          // day. A minute at the edge collapses any such flood into 1,440 origin calls a day at worst,
          // while a stamp up to 60s behind the collection run is not a freshness anyone can perceive.
          //
          // This is NOT the trick that failed three times and got src/middleware.ts deleted. That was
          // `netlify-cdn-cache-control` on *pages* that read the query string, where it loses to the
          // `no-store` the Next runtime emits for a dynamic route. A route handler sets its own headers
          // with nothing to override, which is a different situation -- and if it still does not take, the
          // endpoint is merely uncached, exactly as it was before this header existed.
          "cache-control": "no-store",
          "netlify-cdn-cache-control": "public, max-age=60, durable",
        },
      },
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
