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
  // "/" WAS here and has been removed, which is the opposite of the reasoning that first put it here.
  //
  // It was added because the homepage is the single most requested address on any site, and that is true --
  // but it was only ever safe to guard while the homepage was uncached. On 23 Dec 2026 the homepage was made
  // static (it had been dynamic for one query parameter), and the moment it became a cached route, listing it
  // here stopped it being cached at all. That is the same mistake this file's own header was written to
  // record, re-made on the most expensive possible path, and it was caught before it ever shipped.
  //
  // The rule has no exceptions: check this list against the build output, not against the source. A route
  // that reads searchParams today can stop reading it tomorrow, and nothing fails loudly when it does -- the
  // page simply goes back to costing a function per request while this file still looks correct.
  //
  // /find and /search stay, because they run full-text queries over arbitrary input: the most expensive shape
  // here and the easiest for a crawler to generate endlessly. They are uncached by their nature and cannot
  // become cached, because the result depends on the query string.
  // UNCACHED ROUTES ONLY. An edge function must never cover a route the CDN caches, and the two wildcards
  // that used to be here -- "/browse/*" and "/documents/*" -- covered every cached page on the site.
  //
  // Netlify's own documentation is unambiguous and was not read before this shipped: "the durable directive
  // has no effect on responses from Netlify Edge Functions", and without both a `cache: "manual"` config and
  // cache headers, every request to an edge function invokes it for a fresh response. This file has neither.
  // So putting it in front of /browse/* and /documents/* did not add a cheap guard to cached pages; it
  // stopped them being cached at all.
  //
  // The cost was immediate and large. It shipped on 1 Dec 2026 in the same deploy that raised the cache TTL
  // to a day, which was supposed to cut what a crawl costs by twenty-four times. Instead roughly 12,400
  // pages that had been answering from the CDN at ttl=86369 went back to rendering per request, and the
  // account's 300 credits -- a full month's allowance -- were gone in ten days against a single deploy.
  //
  // What is left here is every route the build marks ƒ, and nothing else. They are uncached by their own
  // nature, so an edge function in front of them removes no caching: there is none to remove.
  //
  // "/browse/[slug]" loses its guard by this change, because "/browse" alone does not match it and
  // "/browse/*" cannot be used. That is 49 addresses, one per instrument -- a bounded space a crawler can
  // exhaust in 49 requests -- so it is the right thing to give up. The unbounded spaces, which are the ones
  // worth guarding, are the query strings on the routes below, and they are all still covered.
  // Checked against .next/prerender-manifest.json on 25 Dec 2026: every path below is ƒ in the build output,
  // and "/" is not among them because it is now a prerendered route. scripts/check-edge-paths.mjs enforces
  // this on every build so the next person does not have to remember.
  path: ["/browse", "/documents", "/definitions", "/compare/*", "/find", "/search"],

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
