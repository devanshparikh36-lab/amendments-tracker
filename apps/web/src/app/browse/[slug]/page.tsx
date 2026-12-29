import Link from "next/link";
import { Breadcrumbs } from "@/components/PageHeader";
import { notFound } from "next/navigation";
import { Badge } from "@/components/Badge";
import {
  COMPARE_HREF,
  COMPARE_SLUGS,
  KIND_LABEL,
  REGULATOR_LABEL,
  SUBJECT_BY_REGULATOR,
  subjectClass,
  unitFor,
} from "@/lib/catalogue";
import { fileHref, pdfHref } from "@/lib/files";
import { regulatorPageUrl } from "@/lib/source";
import { InstrumentTabs } from "@/components/InstrumentTabs";
import { LegacyProvisionLink } from "@/components/LegacyProvisionLink";
import { SearchBox } from "@/components/SearchBox";
import { supersededBy } from "@/lib/catalogue";
import { DOC_TYPE_LABEL, fmtDate, provisionHref, slugifyNumber } from "@/lib/format";
import {
  getInstrument,
  instrumentAmendments,
  instrumentChapters,
  instrumentOpeningProvisions,
  instrumentOverview,
} from "@/lib/queries";
import { query } from "@/db";

// Built ahead of time, all 199 of them. This route used to read searchParams and was therefore rendered per
// request, with `no-store` on every response -- 199 landing pages, each linked from the homepage, /browse and
// every provision's breadcrumb, none of them cacheable, every view a function and a database wake.
//
// What it read searchParams for was a single backwards-compatibility hop: links made before the reading view
// moved to /browse/[slug]/text carried ?p=, ?asOn=, ?view=, ?pq= or ?page=, and this page forwarded them. One
// redirect for old bookmarks was holding the whole route on the function meter.
//
// That hop now happens in the browser, in components/LegacyProvisionLink.tsx. It was briefly five
// [[redirects]] rules in netlify.toml instead, which is the obvious place for it and was wrong twice over --
// Netlify's `query` matching is an exact set, and the `force = true` those rules require would have sent all
// 199 of these pages to the dynamic text view if the condition ever failed to apply. See netlify.toml, which
// records that in full where someone would go looking for the rules.
//
// Do not add `searchParams` back. Reading the query string here returns this route to per-request rendering,
// and no response header will undo it -- Netlify-CDN-Cache-Control was tried three times against exactly this
// and the CDN still answered fwd=bypass, because nothing beats the `no-store` Next emits for a route that
// reads the query string. See the deletion of src/middleware.ts in f1e778e. The only fix is not reading it.
export const revalidate = 604800;
export const dynamicParams = true;

/* Every instrument, not a recent subset.
 *
 * /documents/[id] prerenders 100 of 8,157 because the rest are pages nobody opens. The reasoning does not
 * carry over: there are 199 instruments, they are the site's main index, and each one left to render on
 * demand still costs one Neon wake on its first request -- and Neon's idle suspend is five minutes, so 199
 * first-requests spread across a day keep the database up most of it. Building them all costs about 165
 * seconds of build time, which is not billed: a deploy is a flat 15 credits however long it takes.
 */
export async function generateStaticParams() {
  // Tolerant for the same reason as /documents/[id]: a build must not fail because the database is
  // unreachable. With no list every instrument falls through to on-demand rendering and is cached after the
  // first request, which is strictly better than the per-request rendering this replaces.
  try {
    const rows = await query<{ slug: string }>(`SELECT slug FROM instrument ORDER BY slug`, [], 3600);
    return rows.map((r) => ({ slug: r.slug }));
  } catch {
    return [];
  }
}

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }) {
  const { slug } = await params;
  const inst = await getInstrument(slug);
  if (!inst) return { title: "Instrument" };
  return {
    title: inst.title,
    description:
      `${inst.title} as ${inst.regulator_code} publishes it — the contents, the official document, and ` +
      `every notification and circular filed against the provision it affects.`,
    alternates: { canonical: `/browse/${slug}` },
  };
}

function n(v: number | null | undefined): string {
  return (v ?? 0).toLocaleString("en-IN");
}

// The landing page for one Act, Rules, Regulations or Master Direction: what it is, who issued it,
// what state the text is in, what has changed it, and the ways into the text itself.
export default async function InstrumentPage({ params }: { params: Params }) {
  const { slug } = await params;

  const inst = await getInstrument(slug);
  if (!inst) notFound();


  const [overview, amendments, chapters, opening] = await Promise.all([
    instrumentOverview(inst.id),
    instrumentAmendments(inst.id, 8),
    inst.pdf_only ? Promise.resolve([]) : instrumentChapters(inst.id),
    inst.pdf_only ? Promise.resolve([]) : instrumentOpeningProvisions(inst.id, 10),
  ]);

  const unit = unitFor(inst.kind);
  const kindLabel = KIND_LABEL[inst.kind] ?? inst.kind;
  const subject = SUBJECT_BY_REGULATOR[inst.regulator_code];
  const pdfUrl = fileHref(inst.pdf_storage_key, inst.pdf_source_url);
  // Where a reader should be sent, which is not always where the seeder reads from.
  const readerUrl = regulatorPageUrl(inst);
  const replacedBySlug = supersededBy(slug);
  const replacedBy = replacedBySlug ? (await getInstrument(replacedBySlug)) : null;
  const pageCount = inst.page_count || inst.pdf_page_count || 0;
  const hasText = inst.pdf_only ? pageCount > 0 : overview.provisions > 0;
  const readHref = `/browse/${slug}/text`;
  // The 1961 to 2025 concordance belongs to income tax, so it is offered on those two Acts and nowhere else.
  const compareLabel = COMPARE_SLUGS[slug];

  return (
    <div className="space-y-5">
      {/* Renders nothing. Forwards pre-move ?p=/?asOn=/?view=/?pq=/?page= links to the reading view;
          first in the tree so the hop starts as early as hydration allows. */}
      <LegacyProvisionLink slug={slug} />
      <header className={`panel sub-rule ${subject ? subjectClass(subject.key) : ""} px-6 py-5`}>
        <Breadcrumbs
          trail={[
            { label: "Acts & Rules", href: "/browse" },
            ...(subject ? [{ label: subject.name, href: `/browse?subject=${subject.key}` }] : []),
            { label: inst.short_code },
          ]}
        />
        {/* Said at the top, before the text, and not as a quiet line in the details table further down.
            Somebody who arrives here from a search or an old link is about to read a provision that no
            longer applies, and the one thing they need is to be told so before they read it. */}
        {replacedBySlug && (
          <p className="mt-2 rounded border border-[var(--flag-alert)]/30 bg-[var(--flag-alert)]/5 px-3 py-2 text-[13px] text-[var(--ink-2)]">
            <span className="font-semibold text-[var(--flag-alert)]">Superseded.</span> The regulator has
            replaced this instrument
            {replacedBy ? (
              <>
                {" "}
                with{" "}
                <Link href={`/browse/${replacedBy.slug}`} className="font-medium text-[var(--link)] hover:underline">
                  {replacedBy.title}
                </Link>
              </>
            ) : null}
            . It is kept because notifications and circulars still cite it, and because earlier periods were
            governed by it.
          </p>
        )}

        <div className="mt-1 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <h1 className="page-title">{inst.title}</h1>
            <p className="meta mt-1">
              {kindLabel} · issued by {REGULATOR_LABEL[inst.regulator_code] ?? inst.regulator_code} · cited here as{" "}
              <span className="font-medium text-[var(--ink-2)]">{inst.short_code}</span>
            </p>
          </div>
          <div className="no-print flex flex-wrap gap-2">
            {hasText && (
              <Link href={readHref} className="btn btn-primary">
                {inst.pdf_only ? "Open the official PDF" : `Read the ${unit}s`}
              </Link>
            )}
            {readerUrl && (
              <a href={readerUrl} target="_blank" rel="noreferrer" className="btn">
                {inst.regulator_code}&rsquo;s page
              </a>
            )}
            {pdfUrl && (
              <a href={pdfHref(pdfUrl, null)} target="_blank" rel="noreferrer" className="btn">
                Stored PDF{pageCount ? ` (${pageCount} pp)` : ""}
              </a>
            )}
          </div>
        </div>

        {inst.pdf_only ? (
          <p className="provenance provenance-pdf mt-4">
            {inst.regulator_code} publishes this instrument only as a consolidated PDF. That file is what this site
            serves; we do not split it into {unit}s the official document does not have. The{" "}
            {n(pageCount)} indexed pages are searchable as a finding aid only.
          </p>
        ) : overview.official_html > 0 ? (
          <p className="provenance mt-4">
            {n(overview.official_html)} of {n(overview.provisions)} {unit}s are stored with{" "}
            {REGULATOR_LABEL[inst.regulator_code] ?? inst.regulator_code}&rsquo;s own published HTML and are shown in
            the department&rsquo;s own formatting — its rate tables, indented clauses and provisos as printed.
            {overview.machine > 0 && (
              <>
                {" "}
                {n(overview.machine)} {unit}s currently show a machine-consolidated version, marked as such wherever
                they appear.
              </>
            )}
          </p>
        ) : overview.machine > 0 ? (
          <p className="provenance provenance-machine mt-4">
            {n(overview.machine)} of {n(overview.provisions)} {unit}s currently show text our merge engine produced by
            applying amending documents to the last official version. No person has reviewed those; the official
            document is linked on every {unit}.
          </p>
        ) : hasText ? (
          <p className="provenance mt-4">
            Text reproduced verbatim from {REGULATOR_LABEL[inst.regulator_code] ?? inst.regulator_code}&rsquo;s own
            publication, with the official document linked on every {unit}.
          </p>
        ) : (
          <p className="provenance provenance-pdf mt-4">
            The text of this instrument has not been loaded yet. Documents recorded against it are listed below.
          </p>
        )}

        {/* Scoped on purpose. Someone reading an Act and typing into a box on its own page is asking about
            that Act; the palette in the masthead is there for everything else. */}
        <form action="/find" role="search" className="no-print mt-3 flex flex-wrap items-center gap-2">
          <input type="hidden" name="in" value={inst.slug} />
          <label htmlFor="inst-q" className="sr-only">
            Search within {inst.title}
          </label>
          <SearchBox
            id="inst-q"
            placeholder={`Search within ${inst.short_code}`}
            within={inst.slug}
            className="search-input w-full"
            wrapperClassName="search-group min-w-0 flex-1 sm:max-w-md"
          />
          <button className="btn">Search</button>
        </form>
        <InstrumentTabs slug={slug} current="about" pdfOnly={inst.pdf_only} documentCount={inst.doc_count} />
      </header>

      {compareLabel && (
        <div className="compare-cta no-print">
          <div className="min-w-[14rem] flex-1">
            <h2>{compareLabel}</h2>
            <p>Look up any section and read it beside its counterpart, on CBDT&rsquo;s own mapping.</p>
          </div>
          <Link href={COMPARE_HREF} className="btn btn-primary px-5 py-2 text-[14px]">
            Open the comparison
          </Link>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div className="min-w-0 space-y-5">
          {/* --- the details of this instrument --------------------------- */}
          <section className="panel reveal lift" suppressHydrationWarning>
            <div className="panel-head">
              <h2 className="eyebrow">Details of this {kindLabel.toLowerCase()}</h2>
            </div>
            <div className="panel-body">
              <dl className="kv">
                <dt>Full title</dt>
                <dd>{inst.title}</dd>

                <dt>Type</dt>
                <dd>{kindLabel}</dd>

                <dt>Issuing authority</dt>
                <dd>{REGULATOR_LABEL[inst.regulator_code] ?? inst.regulator_code}</dd>

                <dt>Official source</dt>
                <dd className="space-y-0.5">
                  {readerUrl ? (
                    <a
                      href={readerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="block break-all text-[var(--link)] hover:underline"
                    >
                      {readerUrl}
                    </a>
                  ) : (
                    <span className="text-[var(--ink-4)]">no official page recorded</span>
                  )}
                  {pdfUrl && (
                    <a
                      href={pdfHref(pdfUrl, null)}
                      target="_blank"
                      rel="noreferrer"
                      className="block text-[var(--link)] hover:underline"
                    >
                      Stored copy of the official PDF{pageCount ? ` — ${n(pageCount)} pages` : ""}
                    </a>
                  )}
                  {inst.pdf_source_url && inst.pdf_source_url !== inst.official_url && (
                    <a
                      href={inst.pdf_source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="block break-all text-[var(--link)] hover:underline"
                    >
                      {inst.pdf_source_url}
                    </a>
                  )}
                </dd>
              </dl>
            </div>
          </section>

          {/* --- latest amendments affecting this instrument -------------- */}
          <section className="panel">
            <div className="panel-head">
              <h2 className="eyebrow">Latest amendments affecting this {kindLabel.toLowerCase()}</h2>
              {overview.latest_amendment && <span className="meta num ml-auto">last {fmtDate(overview.latest_amendment)}</span>}
            </div>
            {amendments.length > 0 ? (
              <ul className="feed px-4 py-1">
                {amendments.map((a) => (
                  <li key={a.id} className="py-2">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="feed-date w-[4.6rem] shrink-0">{fmtDate(a.date_issued) || "no date"}</span>
                      <Link href={`/documents/${a.id}`} className="min-w-0 flex-1 text-[13.5px] hover:underline">
                        {a.title}
                      </Link>
                      <Badge kind={a.relation} />
                    </div>
                    <p className="meta mt-0.5 pl-[5.1rem]">
                      {DOC_TYPE_LABEL[a.doc_type] ?? a.doc_type.replace(/_/g, " ")}
                      {a.number ? ` · ${a.number}` : ""}
                      {a.provisions ? (
                        <>
                          {" "}
                          · {unit}s{" "}
                          <span className="font-medium text-[var(--ink-2)]">
                            {a.provisions.length > 90 ? `${a.provisions.slice(0, 90)}…` : a.provisions}
                          </span>
                        </>
                      ) : (
                        ""
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="panel-body text-[13.5px] text-[var(--ink-3)]">
                No document collected so far is recorded as amending this instrument.
                {overview.documents > 0 && (
                  <>
                    {" "}
                    {n(overview.documents)} document{overview.documents === 1 ? " refers" : "s refer"} to it —{" "}
                    <Link href={`/documents?instrument=${slug}`} className="text-[var(--link)] hover:underline">
                      see them all
                    </Link>
                    .
                  </>
                )}
              </p>
            )}
            {overview.amending_documents > amendments.length && (
              <div className="border-t border-[var(--rule)] px-4 py-2 text-[12.5px]">
                <Link href={`/documents?instrument=${slug}`} className="text-[var(--link)] hover:underline">
                  All {n(overview.amending_documents)} amending documents &rarr;
                </Link>
              </div>
            )}
          </section>

          {/* --- how this instrument is arranged -------------------------- */}
          {chapters.length > 0 && (
            <section className="panel">
              <div className="panel-head">
                <h2 className="eyebrow">Arrangement of {unit}s</h2>
                <span className="meta ml-auto">{n(chapters.length)} chapters</span>
              </div>
              <ul className="panel-body columns-1 gap-x-10 text-[13.5px] leading-7 sm:columns-2">
                {chapters.map((c) => (
                  <li key={c.id} className="break-inside-avoid">
                    <Link
                      href={`${readHref}?view=full#${slugifyNumber(c.number)}`}
                      className="block truncate hover:underline"
                      title={c.heading ?? c.number}
                    >
                      <span className="num font-medium">{c.number}</span>{" "}
                      <span className="text-[var(--ink-2)]">{c.heading}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* --- ways into the text --------------------------------------- */}
        <aside className="no-print space-y-4">
          {hasText && (
            <section className="panel">
              <div className="panel-head">
                <h2 className="eyebrow">{inst.pdf_only ? "Find it in the PDF" : `Go to a ${unit}`}</h2>
              </div>
              <div className="panel-body space-y-3">
                {inst.pdf_only ? (
                  <form action={readHref} className="space-y-2">
                    <label htmlFor="pq" className="block text-[12.5px] text-[var(--ink-2)]">
                      Search the text read out of the official pages, then open the PDF at that page.
                    </label>
                    <div className="flex gap-2">
                      <input id="pq" name="pq" className="field min-w-0 flex-1" placeholder="regulation 17" />
                      <button className="btn btn-primary">Search</button>
                    </div>
                  </form>
                ) : (
                  <form action={readHref} className="space-y-2">
                    <label htmlFor="p" className="block text-[12.5px] text-[var(--ink-2)]">
                      Type the {unit} number and open it with the official text alongside.
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="p"
                        name="p"
                        className="field min-w-0 flex-1"
                        placeholder={opening[0] ? opening[0].number : "80C"}
                      />
                      <button className="btn btn-primary">Open</button>
                    </div>
                  </form>
                )}

              </div>
            </section>
          )}

          {opening.length > 0 && (
            <section className="panel">
              <div className="panel-head">
                <h2 className="eyebrow">Opening {unit}s</h2>
              </div>
              <ul className="px-4 py-2 text-[13.5px] leading-7">
                {opening.map((o) => (
                  <li key={o.id}>
                    <Link
                      href={provisionHref(slug, o.number)}
                      className="block truncate hover:underline"
                      title={o.heading ? `${o.number} — ${o.heading}` : o.number}
                    >
                      <span className="num font-medium">{o.number}</span>{" "}
                      <span className="text-[var(--ink-2)]">{o.heading?.replace(/[.\-\s]+$/, "")}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <div className="border-t border-[var(--rule)] px-4 py-2 text-[12.5px]">
                <Link href={readHref} className="text-[var(--link)] hover:underline">
                  Every {unit} &rarr;
                </Link>
              </div>
            </section>
          )}

          {subject && (
            <section className="panel">
              <div className="panel-head">
                <h2 className="eyebrow">Elsewhere in {subject.name}</h2>
              </div>
              <div className="panel-body space-y-1.5 text-[13px]">
                <p className="text-[var(--ink-3)]">{subject.blurb}</p>
                <Link href={`/browse?subject=${subject.key}`} className="block text-[var(--link)] hover:underline">
                  All {subject.name} instruments
                </Link>
                <Link
                  href={`/documents?regulator=${subject.regulators[0]}`}
                  className="block text-[var(--link)] hover:underline"
                >
                  What&rsquo;s new in {subject.name}
                </Link>
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
