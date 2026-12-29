import Link from "next/link";
import { Breadcrumbs } from "@/components/PageHeader";
import { notFound } from "next/navigation";
import { Badge } from "@/components/Badge";
import { Diff } from "@/components/Diff";
import { fileHref } from "@/lib/files";
import { DOC_TYPE_LABEL, fmtBytes, fmtDate, provisionHref } from "@/lib/format";
import { query } from "@/db";
import { getDocument } from "@/lib/queries";
import { documentPageUrl } from "@/lib/source";

// A day. A notification does not change after it is published; only our tagging of it can, during
// collection. So this number is not a freshness setting, it is the price list for a crawl: there are 8,157
// of these pages, only the 100 most recent are built ahead of time, and every other one is rendered by a
// function on first request and again each time this TTL lapses.
//
// There WAS a site-wide ceiling of 86400 here and it is gone; this note is kept because the mechanism it
// describes is still live and still catches people.
//
// Raising this number was tried on 21 Dec 2026 -- set to 2592000 -- and the build still emitted 86400 for
// all 107 cached routes. The reason is that Next takes the SHORTEST revalidate anywhere in a route's tree,
// and that includes the revalidate on every cached database read. HEADER_STAMP_SECONDS in lib/queries.ts
// was 86400 and the query it guarded, `lastRevised`, ran in the ROOT LAYOUT -- so it was on the way to
// every page and capped all of them, whatever each declared for itself.
//
// The note here then said that ceiling should stay, because the stamp it fed is the masthead's "Last
// checked" line and the site's only visible freshness signal, and that raising it "means moving that stamp
// out of the cached render -- client-side, or from an uncached endpoint -- which is a design change, not a
// constant". That is exactly what was done on 23 Dec 2026: the stamp now loads from app/api/stamp/route.ts,
// a route handler, which is not under the root layout and constrains nothing.
//
// So the ceiling on this route is now db/index.ts's CACHE_SECONDS, also a week. Raising this alone will
// still appear to do nothing -- check that one too, and check the build output rather than the source.
//
// Prerendering all 8,157 instead was measured and rejected on the same day: 123 pages take 101 seconds, so
// the full corpus is a 2.6-hour build on every deploy. The note above generateStaticParams had it right.
export const revalidate = 604800;

/* Prerender the recent ones, render the rest on demand and keep them.
 *
 * `revalidate` alone left this route fully dynamic: a segment with a parameter and no list of values cannot
 * be built ahead of time, so Next rendered it per request and sent `no-store` with every response -- a
 * function invocation for every view of every notification, including the same one twice.
 *
 * There are 8,003 documents and prerendering all of them would make every build absurd for pages nobody
 * opens. The recent ones are what anybody actually follows a link to, so those are built; `dynamicParams`
 * leaves the rest reachable, rendered once on first request and then cached like the others.
 */
export const dynamicParams = true;

export async function generateStaticParams() {
  // Deliberately tolerant: a build must not fail because the database is unreachable. With no list, every
  // document simply falls through to on-demand rendering, which is where they were already.
  try {
    const rows = await query<{ id: number }>(
      `SELECT id FROM document ORDER BY first_seen_at DESC LIMIT 100`,
      [],
      3600,
    );
    return rows.map((r) => ({ id: String(r.id) }));
  } catch {
    return [];
  }
}

/* A notification's own title and summary, so 8,000 document pages are not interchangeable in a result list.
 *
 * The title was already the document's, truncated at 70 characters. What was missing is a description --
 * every one of these pages was inheriting the site-wide sentence, which tells a searcher nothing about
 * which circular they are looking at -- and a canonical, which fixes the page to one address.
 */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getDocument(Number(id));
  if (!data) return { title: "Document" };
  const d = data.doc;
  const issued = d.date_issued ? new Date(d.date_issued).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : null;
  const bits = [d.number, d.regulator_code, issued].filter(Boolean).join(" · ");
  return {
    title: d.title.slice(0, 70),
    description: `${bits ? bits + ". " : ""}${d.title}`.slice(0, 180),
    alternates: { canonical: `/documents/${id}` },
  };
}

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getDocument(Number(id));
  if (!data) notFound();
  const { doc, attachments, tags, effects } = data;
  const primary = attachments.find((a) => a.is_primary && a.storage_key) ?? attachments.find((a) => a.storage_key);

  return (
    <div className="space-y-5">
      <header className="panel px-6 py-5">
        <Breadcrumbs
          trail={[
            { label: "Notifications", href: "/documents" },
            { label: doc.regulator_code, href: `/documents?regulator=${doc.regulator_code}` },
          ]}
        />
        <h1 className="page-title mt-1">{doc.title}</h1>
        <div className="meta mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span>{DOC_TYPE_LABEL[doc.doc_type] ?? doc.doc_type}</span>
          {doc.number && <span>· {doc.number}</span>}
          {doc.date_issued && <span className="num">· issued {fmtDate(doc.date_issued)}</span>}
          {doc.date_effective && <span className="num">· effective {fmtDate(doc.date_effective)}</span>}
          <Badge kind={doc.tag_status} />
          {doc.is_amending === true && <Badge kind="amends">amending</Badge>}
          {doc.is_amending === false && <Badge kind="references">not amending</Badge>}
          {/* Not `doc.source_url`: for CBDT that is a JSON endpoint, and this link was handing a reader
              2,234 documents' worth of raw API output. documentPageUrl picks the page, and returns null
              rather than linking somewhere useless. */}
          {documentPageUrl(doc) && (
            <a
              href={documentPageUrl(doc)!}
              target="_blank"
              rel="noreferrer"
              className="ml-auto text-[var(--link)] hover:underline"
            >
              Official source page &rarr;
            </a>
          )}
        </div>
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,21rem)]">
        <div className="min-w-0 space-y-5">
          <section className="panel">
            <div className="panel-head">
              <h2 className="eyebrow">The document, verbatim</h2>
            </div>
            <div className="panel-body">
              {doc.extracted_text ? (
                <div className="legal-pre">{doc.extracted_text}</div>
              ) : (
                <p className="text-[var(--ink-3)]">
                  Text not extracted yet — open the official source or the stored file alongside.
                </p>
              )}
            </div>
          </section>

          {effects.length > 0 && (
            <section className="space-y-3">
              <h2 className="eyebrow">Changes applied to the consolidated text</h2>
              {effects.map((e) => (
                <div key={e.id} className="panel panel-body">
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-[12.5px]">
                    <Link
                      href={provisionHref(e.instrument_slug, e.provision_number)}
                      className="font-semibold hover:underline"
                    >
                      {e.instrument_title} &middot; {e.provision_number}
                    </Link>
                    <Badge kind={e.change_type} />
                    <Badge kind={e.verification_status} />
                    {e.confidence != null && (
                      <span className="num text-[var(--ink-4)]">confidence {(e.confidence * 100).toFixed(0)}%</span>
                    )}
                  </div>
                  {e.change_type === "cannot_apply" ? (
                    <p className="text-[13.5px] text-[var(--flag-alert)]">{e.ai_note}</p>
                  ) : e.new_text ? (
                    <>
                      <Diff before={e.old_text ?? ""} after={e.new_text} />
                      {e.footnote && (
                        <p className="mt-2 border-t border-[var(--rule)] pt-2 text-[12px] text-[var(--ink-3)]">
                          {e.footnote}
                        </p>
                      )}
                      {e.ai_note && <p className="mt-1 text-[12px] text-[var(--ink-3)]">{e.ai_note}</p>}
                    </>
                  ) : (
                    <div className="text-[13.5px]">
                      <p className="text-[var(--ink-2)]">Amending instruction, verbatim:</p>
                      <pre className="mt-1 whitespace-pre-wrap font-sans text-[14.5px] leading-relaxed">{e.ai_note}</pre>
                      <p className="mt-2 text-[12px] text-[var(--ink-3)]">
                        Merged text is not generated in this deployment; the official document above is the authority.
                      </p>
                    </div>
                  )}
                </div>
              ))}
            </section>
          )}
        </div>

        <aside className="space-y-4">
          <section className="panel">
            <div className="panel-head">
              <h2 className="eyebrow">Files</h2>
            </div>
            <ul className="feed px-4 py-1 text-[13px]">
              {attachments.map((a) => (
                <li key={a.id} className="py-2">
                  <a
                    href={fileHref(a.storage_key, a.source_url)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[var(--link)] hover:underline"
                  >
                    {a.filename}
                  </a>
                  <div className="meta">
                    {a.is_primary && "primary · "}
                    {a.mime} {a.size_bytes ? `· ${fmtBytes(a.size_bytes)}` : ""}{" "}
                    {a.page_count ? `· ${a.page_count} pp` : ""}
                    {a.ocr_used && " · OCR"}
                    {!a.storage_key && " · not downloaded yet"}
                  </div>
                  {a.extracted_text && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-[12px] text-[var(--ink-3)]">
                        Text read out of this file
                      </summary>
                      <pre className="mt-1 max-h-96 overflow-y-auto whitespace-pre-wrap font-sans text-[12px] leading-relaxed">
                        {a.extracted_text}
                      </pre>
                    </details>
                  )}
                </li>
              ))}
              {attachments.length === 0 && <li className="py-2 text-[var(--ink-3)]">No attachments.</li>}
            </ul>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="eyebrow">Relates to</h2>
            </div>
            <ul className="feed px-4 py-1 text-[13px]">
              {tags.map((t, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-1.5 py-1.5">
                  <Link
                    href={t.provision_number ? provisionHref(t.slug, t.provision_number) : `/browse/${t.slug}`}
                    className="min-w-0 flex-1 hover:underline"
                  >
                    {t.title}
                    {t.provision_number ? ` · ${t.provision_number}` : ""}
                  </Link>
                  <Badge kind={t.relation} />
                </li>
              ))}
              {tags.length === 0 && (
                <li className="py-2 text-[var(--ink-3)]">
                  {doc.tag_status === "pending" ? "Not yet tagged." : "No regulation tagged."}
                </li>
              )}
            </ul>
          </section>

          {primary && primary.mime === "application/pdf" && (
            <section className="panel no-print overflow-hidden">
              <div className="panel-head">
                <h2 className="eyebrow">The stored file</h2>
              </div>
              <iframe
                src={fileHref(primary.storage_key, primary.source_url)}
                className="h-[70vh] w-full"
                title={primary.filename}
              />
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
