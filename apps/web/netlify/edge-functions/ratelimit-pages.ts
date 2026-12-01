// A second, looser rate limit, this one in front of the reader-facing HTML.
//
// Separate from ratelimit.ts rather than more paths added to it, because an edge function exports exactly
// one `config` and these two cases want very different numbers. Twenty a minute is right for a CSV export
// and would break an ordinary reader here, for a reason particular to this app: Next prefetches every
// `<Link>` that enters the viewport, there are 143 of them across 33 files and not one sets
// `prefetch={false}`, so opening a contents page that lists every section of an Act can fire dozens of
// requests in a couple of seconds from one person scrolling.
//
// Why this exists at all. On 17 November something walked the site despite `Disallow: /` and spent 8.1
// GB-hours of compute in a day -- a third of the month's total -- which with 75 credits of deploys is what
// took the account from comfortable to empty. The pages it walked had no limit of any kind in front of
// them. ratelimit.ts guarded three cheap endpoints while the expensive ones were open.
//
// BE CLEAR ABOUT WHAT THIS DOES NOT DO, because it would be easy to file this as "crawling: solved".
// 26,000 requests in a day averages 18 a minute. A crawler that paces itself walks straight through a
// per-minute limit, and Netlify's rate limit windows are measured in seconds, so there is no daily cap to
// be had here. What this stops is a burst -- a parallel crawler, a retry storm, a script with no delay --
// and those are the shapes that cost the most per hour.
//
// The actual defence against a patient crawler is that the page it asks for should already be built: a
// prerendered page is served by the CDN and costs no function, no render and no database. That work is
// mostly done (`/browse/[slug]/text/[prov]` and `/documents/[id]` both build as static) and the routes
// still marked dynamic in the build output are the ones left to convert. This limit buys time; it is not
// the fix.
//
// Not covered here on purpose: `/api/*` (its own file, its own numbers), and the static assets under
// `/_next/*`, which are served from the CDN and never reach a function, so limiting them would add an edge
// invocation to defend nothing.
export default async (_request: Request, context: { next: () => Promise<Response> }) => context.next();

export const config = {
  // Every uncached page, taken from the build output rather than guessed. The build marks a route ƒ when it
  // reads searchParams, cookies or headers, and every ƒ route costs a function on every single request --
  // so the list below is "what a crawler can spend money on", which is the only list worth guarding.
  //
  // "/" and the two search pages were missing from the first version of this file and are the reason it is
  // being edited before it has ever shipped. The homepage is the single most requested address on any site,
  // and /find and /search run full-text queries over arbitrary input, which is both the most expensive shape
  // here and the easiest for a crawler to generate endlessly. Leaving them out would have guarded the Acts
  // while the front door and the search box stayed open.
  path: [
    "/",
    "/browse",
    "/browse/*",
    "/documents",
    "/documents/*",
    "/definitions",
    "/compare/*",
    "/find",
    "/search",
  ],

  rateLimit: {
    // 120 a minute per address. Sized from the prefetch burst above, not from page views: one reader
    // opening a long contents page can reasonably account for 60-80 requests in a few seconds, so a limit
    // near that would refuse real people on a slow scroll. 120 leaves headroom for that and still turns a
    // runaway loop into a trickle.
    //
    // Lower this once `prefetch={false}` is set on the bulk link lists. The burst is the only reason this
    // number is not 30, and 30 would catch considerably more of what we want to catch.
    windowLimit: 120,
    windowSize: 60,

    // Per address, matching ratelimit.ts: pooling across the site is an Enterprise feature, and pooling
    // would let one noisy caller exhaust everyone else's allowance.
    aggregateBy: ["ip", "domain"],
  },
};
