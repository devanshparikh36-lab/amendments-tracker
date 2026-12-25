import Link from "next/link";
import { SearchBox } from "@/components/SearchBox";
import { COMPARE_HREF, GROUP_HEADING, KIND_LABEL, SUBJECTS, instrumentGroup, shortTitle, subjectClass, type Subject } from "@/lib/catalogue";
import { fmtDate } from "@/lib/format";
import { instrumentIndex, listDocuments, type InstrumentRow } from "@/lib/queries";

// Static, and that is the whole point of this file's shape.
//
// This page used to read `searchParams` for one thing: `?subject=<key>`, a chip row that narrowed the grid
// to a single subject. One query parameter is all it takes -- Next marks the whole route dynamic, so every
// request rendered it fresh and ran its queries again. On any site the bare homepage is the most requested
// address there is, and here it was also the most expensive cached-nothing page on the site.
//
// Two things made that trade a bad one. The narrowed view was already duplicated: every subject card's
// heading and its "Everything in X" footer both link to `/browse?subject=<key>`, which does the same job
// over the full list rather than a six-item preview. And the bare homepage -- the one a crawler and a search
// engine actually fetch -- threw away a whole query to support it: `recent` only ever filled when a subject
// was chosen, so `recentByRegulator` ran on every uncached request and its rows went straight in the bin.
//
// So the chips now point at `/browse?subject=<key>`, the discarded query is gone, and this route builds
// once. Keep it that way: reading `searchParams`, `cookies()` or `headers()` anywhere in this file puts the
// homepage back on the function meter.

const EXAMPLES = [
  { q: "80C", label: "80C" },
  { q: "regulation 17 LODR", label: "LODR 17" },
  { q: "section 16 CGST", label: "section 16 CGST" },
  { q: "ECB", label: "ECB Master Direction" },
];

// Something to read: parsed provisions, or the regulator's own PDF indexed page by page.
function hasText(i: InstrumentRow): boolean {
  return i.pdf_only ? i.page_count > 0 : i.provision_count > 0;
}

// The few instruments a subject actually opens with: the curated slugs that exist and have text,
// then — for SEBI — its most recently stated master circulars. Nothing else.
function curated(s: Subject, bySlug: Map<string, InstrumentRow>, all: InstrumentRow[]) {
  const picked: InstrumentRow[] = [];
  for (const slug of s.featured) {
    const inst = bySlug.get(slug);
    if (inst && hasText(inst) && !picked.some((p) => p.slug === inst.slug)) picked.push(inst);
    if (picked.length >= 6) break;
  }
  const extra = s.featuredPrefix
    ? all
        .filter((i) => i.slug.startsWith(s.featuredPrefix as string) && hasText(i))
        .sort(
          (a, b) =>
            (b.official_updated_as_on ?? "").localeCompare(a.official_updated_as_on ?? "") ||
            a.title.localeCompare(b.title),
        )
        .slice(0, s.featuredPrefixLimit ?? 5)
    : [];
  return { picked, extra };
}

export default async function Home() {
  const shown = SUBJECTS;
  const needsDocs = shown.filter((s) => s.recentDocuments);

  /* Tolerant of an unreachable database, for the same reason generateStaticParams is in
   * /documents/[id] and /browse/[slug] -- but here it is load-bearing in a way it is not there.
   *
   * Making this page static moved it into the build. A static page's data fetch runs at build time, so
   * from that change onward an unreachable database did not merely leave the homepage stale, it failed
   * the build: `Error occurred prerendering page "/"` and `Export encountered an error on /page: /,
   * exiting the build`, exit code 1, nothing published. That was measured on 25 Dec 2026 against Neon
   * while its monthly compute quota was exhausted, and it would have blocked every deploy until the
   * quota reset -- including the one needed to publish this fix.
   *
   * Degrading is safe here and an empty homepage is not cached for a week, which is the obvious
   * objection. The TTL is a backstop, not the freshness mechanism: collection calls /api/revalidate when
   * it finishes and revalidateTag("db") drops every cached read, so the first successful run after the
   * database returns rebuilds this page with real rows. The cards already render "Text not loaded yet"
   * for an empty list, which is what a reader sees in the meantime -- alongside a working search box,
   * the subject chips and the whole masthead, none of which need a database.
   */
  let instruments: InstrumentRow[] = [];
  let docLists: Awaited<ReturnType<typeof listDocuments>>[] = [];
  try {
    [instruments, docLists] = await Promise.all([
      instrumentIndex(),
      Promise.all(
        needsDocs.map((s) => listDocuments({ regulator: s.regulators[0], limit: s.recentDocuments ?? 5 })),
      ),
    ]);
  } catch {
    // Left empty on purpose; see above. Deliberately not narrowed to a quota error -- DNS failures and
    // connection timeouts should degrade identically, and distinguishing them buys nothing.
  }

  const bySlug = new Map(instruments.map((i) => [i.slug, i]));
  const docsFor = new Map(needsDocs.map((s, idx) => [s.key, docLists[idx]]));

  const blocks = shown.map((s) => ({
    subject: s,
    ...curated(s, bySlug, instruments),
    documents: docsFor.get(s.key) ?? [],
  }));

  return (
    <div className="mx-auto max-w-[76rem] space-y-12">
      {/* --- the one box that answers "where is 80C" ------------------------ */}
      {/* The one place on the site that gets to make a statement. `.display` rather than `.page-title`,
          which is left alone because it titles every reading view. The texture sits behind the heading
          block only -- grain under a title, noise under statutory text. */}
      <section className="paper-texture -mx-5 rounded-lg px-5 pb-6 pt-5">
        <p className="display-eyebrow">Indian tax &amp; corporate law</p>
        <h1 className="display mt-1">Look up any section, rule or regulation</h1>
        <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-[var(--ink-2)]">
          Every screen shows the regulator&rsquo;s own text, as the regulator publishes it, with a link to the official
          document it came from.
        </p>
        <form action="/find" role="search" className="mt-5 flex flex-wrap gap-2">
          <label htmlFor="home-q" className="sr-only">
            Search sections, regulations and notifications
          </label>
          <SearchBox
            id="home-q"
            autoFocus
            className="search-input w-full"
            placeholder="A section number, a regulation name, or any phrase"
          />
          <button className="btn btn-primary px-7 text-[15px]">Search</button>
        </form>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {EXAMPLES.map((e) => (
            <Link key={e.q} href={`/find?q=${encodeURIComponent(e.q)}`} className="chip">
              {e.label}
            </Link>
          ))}
        </div>
      </section>

      {/* --- pick a subject ------------------------------------------------- */}
      {/* These point at /browse, not back at /?subject=, so that this page can be built once. /browse shows
          the subject's full list where this page showed a six-item preview of it, which is the better
          destination anyway -- it is already where both links inside every card below go. */}
      <nav aria-label="Subjects" className="no-print flex flex-wrap items-center gap-1.5">
        <Link href="/" className="chip chip-on">
          All subjects
        </Link>
        {SUBJECTS.map((s) => (
          <Link key={s.key} href={`/browse?subject=${s.key}`} className="chip">
            {s.name}
          </Link>
        ))}
      </nav>

      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        {blocks.map((b) => (
          <section key={b.subject.key} className={`panel sub-rule reveal lift ${subjectClass(b.subject.key)} flex flex-col`} suppressHydrationWarning>
            <div className="px-5 pt-4">
              <h2 className="card-title">
                <Link href={`/browse?subject=${b.subject.key}`} className="hover:underline">
                  {b.subject.name}
                </Link>
              </h2>
              <p className="mt-0.5 text-[12.5px] text-[var(--ink-3)]">{b.subject.blurb}</p>
            </div>

            {b.subject.compare && (
              <div className="px-5 pt-4">
                <CompareCallout />
              </div>
            )}

            {b.subject.search && (
              <form action="/find" role="search" className="flex gap-2 px-5 pt-4">
                <label htmlFor={`q-${b.subject.key}`} className="sr-only">
                  Search {b.subject.name}
                </label>
                <SearchBox id={`q-${b.subject.key}`} placeholder={b.subject.search} />
                <button className="btn">Search</button>
              </form>
            )}

            {/* Acts above, the rules made under them below, the same split /browse uses. A subject card
                that runs "Act 2025, Act 1961, Rules 2026, Rules 1962" in one column asks the reader to
                sort two kinds of instrument apart by reading the titles. Only split when there is
                something on both sides: a single heading over a single list is noise. */}
            <div className="flex-1 px-5 py-4">
              {(["acts", "rules"] as const).map((which) => {
                const of = b.picked.filter((i) => instrumentGroup(i.kind) === which);
                if (!of.length) return null;
                const bothPresent = b.picked.some((i) => instrumentGroup(i.kind) !== which);
                return (
                  <div key={which} className={which === "rules" && bothPresent ? "mt-2.5" : ""}>
                    {bothPresent && (
                      <h3 className="eyebrow border-b border-[var(--rule)] pb-1">{GROUP_HEADING[which]}</h3>
                    )}
                    <ul className={bothPresent ? "pt-1" : ""}>
                      {of.map((i) => (
                        <Entry key={i.slug} i={i} />
                      ))}
                    </ul>
                  </div>
                );
              })}
              {b.picked.length === 0 && (
                <p className="py-2 text-[13px] text-[var(--ink-3)]">Text not loaded yet.</p>
              )}
            </div>

            {b.extra.length > 0 && (
              <div className="px-5 pb-4">
                <h3 className="eyebrow border-t border-[var(--rule)] pt-3">
                  {b.subject.featuredPrefixHeading ?? "Also"}
                </h3>
                <ul className="pt-1.5">
                  {b.extra.map((i) => (
                    <Entry key={i.slug} i={i} hideKind />
                  ))}
                </ul>
              </div>
            )}

            {b.documents.length > 0 && (
              <div className="px-5 pb-4">
                <h3 className="eyebrow border-t border-[var(--rule)] pt-3">
                  Latest {b.subject.regulators[0]} circulars and notifications
                </h3>
                <ul className="pt-1.5">
                  {b.documents.map((d) => (
                    <li key={d.id} className="py-[5px] leading-6">
                      <Link href={`/documents/${d.id}`} className="text-[13.5px] hover:underline">
                        {d.title}
                      </Link>
                      <span className="num ml-2 whitespace-nowrap text-[12px] text-[var(--ink-4)]">
                        {fmtDate(d.date_issued)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-auto flex flex-wrap gap-x-5 gap-y-1 border-t border-[var(--rule)] px-5 py-2.5 text-[12.5px]">
              <Link
                href={`/browse?subject=${b.subject.key}`}
                className="text-[var(--ink-3)] hover:text-[var(--link)] hover:underline"
              >
                Everything in {b.subject.name} &rarr;
              </Link>
            </div>
          </section>
        ))}
      </div>

      <section className="reveal border-t border-[var(--rule)] pt-4 text-[13px]" suppressHydrationWarning>
        <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-[var(--ink-3)]">
          <Link href="/documents" className="hover:text-[var(--link)] hover:underline">
            Every notification and circular
          </Link>
          <Link href="/browse" className="hover:text-[var(--link)] hover:underline">
            Every tracked instrument
          </Link>
        </div>
      </section>
    </div>
  );
}

// The concordance, stated plainly at the top of income tax rather than buried in a row of footer links:
// matching a 1961 section to its 2025 counterpart is the main reason people open this subject.
function CompareCallout({ label = "Compare the Income-tax Act, 1961 with the Income-tax Act, 2025" }: { label?: string }) {
  return (
    <div className="compare-cta">
      <div className="min-w-[14rem] flex-1">
        <h2>{label}</h2>
        <p>Look up any section and read it beside its counterpart, on CBDT&rsquo;s own mapping.</p>
      </div>
      <Link href={COMPARE_HREF} className="btn btn-primary px-5 py-2 text-[14px]">
        Open the comparison
      </Link>
    </div>
  );
}

// One entry point: what it is called, and — quietly — the date the regulator states its text as.
function Entry({ i, hideKind }: { i: InstrumentRow; hideKind?: boolean }) {
  return (
    <li className="py-[7px] leading-6">
      <Link href={`/browse/${i.slug}`} className="group block">
        <span className="text-[14px] text-[var(--ink)] group-hover:underline">{shortTitle(i.title)}</span>
        <span className="ml-2 whitespace-nowrap text-[12px] text-[var(--ink-4)]">
          {hideKind ? "" : (KIND_LABEL[i.kind] ?? i.kind)}
          {i.official_updated_as_on ? `${hideKind ? "" : " · "}as on ${fmtDate(i.official_updated_as_on)}` : ""}
          {i.pdf_only ? " · official PDF" : ""}
        </span>
      </Link>
    </li>
  );
}
