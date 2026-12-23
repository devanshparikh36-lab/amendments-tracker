"use client";

import { useEffect, useState } from "react";
import { fmtDateTime } from "@/lib/format";

/* The masthead's "Last checked" stamp, fetched after the page rather than rendered into it.
 *
 * Why it is a client component at all. This one value, read in the root layout, was the cache ceiling for
 * the entire site: Next takes the shortest revalidate anywhere in a route's tree -- including the revalidate
 * on every cached database read -- so a stamp cached for a day capped every page at a day, whatever each
 * page declared. Moving the read out of the layout tree is what let the pages go to a week. See
 * app/api/stamp/route.ts.
 *
 * The asymmetry this buys is the point, and it is worth stating plainly: a scraper does not run JavaScript,
 * so it is served the cached page and never asks for this. A real reader does, and spends one small request
 * on it. The traffic that was costing the most now costs the least, which is the opposite of how the
 * server-rendered version behaved -- there, the cheapest visitor to serve and the most expensive one cost
 * exactly the same.
 *
 * Renders nothing until the value arrives, and nothing at all if it never does. That matches what the
 * server-rendered stamp did when the database was unreachable: the layout caught the error and showed no
 * stamp rather than an error. A missing timestamp is not worth a visible failure.
 *
 * Known regression, accepted when this was chosen: a reader with JavaScript off sees no stamp. Everything
 * else on these pages is server-rendered statutory text and still is -- this is the only part that needs the
 * browser, and it is the one part that is a convenience rather than the content.
 */
export function LastChecked() {
  const [at, setAt] = useState<string | null>(null);

  useEffect(() => {
    // Abort on unmount so a slow answer cannot set state on a component that has gone, which React logs as
    // an update on an unmounted tree. Navigation between pages remounts the layout's children, not this,
    // but the guard costs nothing and the warning is the kind that hides real ones.
    const stop = new AbortController();
    fetch("/api/stamp", { signal: stop.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { checked: string | null; added: string | null } | null) => {
        if (d) setAt(d.checked ?? d.added);
      })
      // Swallowed on purpose, including the abort: see the note above about a missing stamp.
      .catch(() => {});
    return () => stop.abort();
  }, []);

  if (!at) return null;

  return (
    <span
      title="When the collector last checked the regulators' websites"
      className="text-[11px] leading-none text-[var(--ink-4)]"
    >
      Last checked {fmtDateTime(at)}
    </span>
  );
}
