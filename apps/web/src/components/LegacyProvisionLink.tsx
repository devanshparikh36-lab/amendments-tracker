"use client";

import { useEffect } from "react";

/* Forwards pre-move reading-view links to where the reading view actually lives.
 *
 * The reading view used to be at /browse/[slug]?p=<provision>, with ?asOn=, ?view=, ?pq= and ?page=
 * alongside it, and moved to /browse/[slug]/text in October 2026. Links and bookmarks made before that
 * still carry those parameters.
 *
 * This ran as a `redirect()` at the top of the page component until 25 Dec 2026, which meant the page read
 * searchParams -- and a route that reads the query string is rendered per request, with `no-store`, however
 * long it asks to be cached. One compatibility hop for old bookmarks was keeping all 199 instrument landing
 * pages off the CDN.
 *
 * It was then briefly five [[redirects]] rules in netlify.toml, which is the obvious place for it, and that
 * was wrong for two reasons recorded in full in that file: Netlify's `query` matching is an exact set, so
 * one rule per parameter misses every combination; and those rules need `force = true`, which would have
 * sent all 199 pages to the dynamic text view if the condition ever failed to apply -- untestable before
 * deploying, on the exact path being optimised.
 *
 * Doing it in the browser has none of those properties. It reads location.search inside HTML the CDN has
 * already served, so it cannot affect what is cached or how anything routes. It handles any combination of
 * the five parameters, which the redirect rules could not. And its worst failure is that it does nothing,
 * leaving the reader on the instrument's landing page -- which links to the reading view anyway, so the
 * cost of that is one click.
 *
 * `location.replace`, not `assign`: the legacy URL should not become a back-button stop that bounces the
 * reader straight forward again.
 */
const LEGACY_PARAMS = ["p", "asOn", "view", "pq", "page"] as const;

export function LegacyProvisionLink({ slug }: { slug: string }) {
  useEffect(() => {
    const here = new URLSearchParams(window.location.search);
    const carried = new URLSearchParams();
    for (const k of LEGACY_PARAMS) {
      const v = here.get(k);
      if (v) carried.set(k, v);
    }
    if (![...carried].length) return;
    window.location.replace(`/browse/${encodeURIComponent(slug)}/text?${carried.toString()}`);
  }, [slug]);

  return null;
}
