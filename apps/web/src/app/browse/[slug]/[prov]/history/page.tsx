import Link from "next/link";
import { Breadcrumbs } from "@/components/PageHeader";
import { notFound } from "next/navigation";
import { Badge } from "@/components/Badge";
import { Diff } from "@/components/Diff";
import { OfficialNumber } from "@/components/OfficialNumber";
import { unitFor } from "@/lib/catalogue";
import { fmtDate, fmtDateTime, provisionHref, slugifyNumber } from "@/lib/format";
import { getInstrument, listProvisionIndex, provisionHistory } from "@/lib/queries";

// An amendment history only changes when a new version of the provision is recorded, which happens during
// collection at 07:00 if at all. Rendered once and reused for a day, rather than rebuilt for every reader.
// Raised from 3600 on 1 Dec 2026 with the other cached routes; see the note in layout.tsx for why a day.
export const revalidate = 604800;

/* Nothing is prerendered here, and the empty list is the point.
 *
 * A segment with parameters and no generateStaticParams at all is treated as fully dynamic: rendered per
 * request, with `no-store` on every response. Declaring the function -- even returning nothing from it --
 * puts the route on the static path instead, so each history is rendered once on first request and then
 * cached like any other page.
 *
 * Empty rather than populated because there are 5,882 provisions and no way to guess which handful anyone
 * will open. Building all of them would cost minutes on every deploy to prepare pages nobody asks for.
 */
export const dynamicParams = true;

export async function generateStaticParams() {
  return [];
}

/* A title of this page's own.
 *
 * There was no generateMetadata here at all, so all 5,882 amendment histories inherited the site-wide title
 * and description and were indistinguishable from one another in a result list.
 *
 * The notFound() calls are guards, not the 404 mechanism -- that is the page body's job, and it works
 * because there is no loading.tsx over this route. They are here because the lookups below would otherwise
 * dereference a null instrument for a slug that does not exist. The repeated queries are free: db/index.ts
 * wraps reads in React's cache(), so metadata and the body share one round trip per request.
 */
export async function generateMetadata({ params }: { params: Promise<{ slug: string; prov: string }> }) {
  const { slug, prov } = await params;
  const inst = await getInstrument(slug);
  if (!inst) notFound();
  const all = await listProvisionIndex(inst.id);
  const match = all.find((p) => slugifyNumber(p.number) === prov);
  if (!match) notFound();
  const history = await provisionHistory(inst.id, match.number);
  if (!history) notFound();

  const unit = unitFor(inst.kind);
  const label = `${unit.charAt(0).toUpperCase()}${unit.slice(1)} ${match.number}`;
  const heading = match.heading ? ` — ${match.heading.replace(/[.\-\s]+$/, "")}` : "";
  return {
    title: `${label}${heading} · amendment history`,
    description:
      `Every version of ${label.toLowerCase()} of the ${inst.title} this site holds, with the notification ` +
      `that produced each one and what it changed.`,
    alternates: { canonical: `/browse/${slug}/${prov}/history` },
  };
}

export default async function HistoryPage({ params }: { params: Promise<{ slug: string; prov: string }> }) {
  const { slug, prov } = await params;
  const inst = await getInstrument(slug);
  if (!inst) notFound();
  // provision numbers are slugified in the URL; resolve back by matching slugified numbers
  // `listProvisionIndex`, not `listProvisions`. Both answer "which provisions does this instrument have",
  // and only one of them carries every provision's full text -- which is all this needs to do is match a
  // slug against a number.
  //
  // On the Income-tax Rules that difference was 2.87 MB of statutory text fetched to find one row. It was
  // also over Next's 2 MB ceiling for a single data-cache entry, so the result could not be cached at all:
  // the cache write failed, raised an unhandled rejection on the server, and every visit to a history page
  // went back to Neon for the whole Act. Found in the browser console while checking something else.
  const all = await listProvisionIndex(inst.id);
  const match = all.find((p) => slugifyNumber(p.number) === prov);
  if (!match) notFound();
  const history = await provisionHistory(inst.id, match.number);
  if (!history) notFound();
  const { provision, versions } = history;
  const unit = unitFor(inst.kind);

  return (
    <div className="space-y-4">
      <div className="border-b border-[var(--rule)] pb-3">
        <Breadcrumbs
          trail={[
            { label: "Acts & Rules", href: "/browse" },
            { label: inst.short_code, href: `/browse/${slug}` },
            { label: provision.number, href: provisionHref(slug, provision.number) },
            { label: "History" },
          ]}
        />
        <h1 className="page-title mt-1 capitalize">
          {unit} {provision.number}
          {provision.heading && (
            <span className="serif font-normal text-[var(--ink-2)]"> &middot; {provision.heading}</span>
          )}
        </h1>
        <p className="meta mt-1">
          {versions.length} version{versions.length === 1 ? "" : "s"}, oldest first. Each change is shown against the
          version before it.
        </p>
      </div>

      <ol className="space-y-4">
        {versions.map((v, idx) => {
          const prev = idx > 0 ? versions[idx - 1] : null;
          return (
            <li key={v.id} className="panel panel-body">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-[12.5px]">
                <span className="font-semibold">Version {idx + 1}</span>
                <Badge kind={v.source_kind} />
                {v.verification_status && v.verification_status !== "unchecked" && (
                  <Badge kind={v.verification_status} />
                )}
                <span className="num text-[var(--ink-3)]">
                  {v.effective_from ? `in force from ${fmtDate(v.effective_from)}` : "effective date not stated"}
                  {v.effective_to ? ` to ${fmtDate(v.effective_to)}` : " (current)"}
                </span>
                {v.merge_confidence != null && (
                  <span className="num text-[var(--ink-4)]">confidence {(v.merge_confidence * 100).toFixed(0)}%</span>
                )}
                <span className="num ml-auto text-[var(--ink-4)]">recorded {fmtDateTime(v.created_at)}</span>
              </div>
              {v.document_id && (
                <div className="mb-2 text-[13px]">
                  <span className="eyebrow">Source</span>
                  <p className="mt-0.5">
                    <Link
                      href={`/documents/${v.document_id}`}
                      className="font-medium text-[var(--link)] hover:underline"
                    >
                      {v.document_title}
                    </Link>
                  </p>
                  {v.document_number && (
                    <p className="mt-1">
                      <OfficialNumber doc={v} number={v.document_number} />
                    </p>
                  )}
                </div>
              )}
              {prev ? <Diff before={prev.text} after={v.text} /> : <div className="legal-pre">{v.text}</div>}
              {v.footnote && (
                <p className="mt-2 border-t border-[var(--rule)] pt-2 text-[12px] text-[var(--ink-3)]">{v.footnote}</p>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
