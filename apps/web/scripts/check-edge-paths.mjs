/* Fail the build if an edge function sits in front of a page the CDN caches.
 *
 * Netlify's documentation is unambiguous: "the durable directive has no effect on responses from Netlify
 * Edge Functions". Without both a `cache: "manual"` config and cache headers, every request to a path an
 * edge function covers invokes that function for a fresh response. So listing a cached page in an edge
 * function's `path` does not add a cheap guard in front of it -- it stops it being cached at all.
 *
 * This has now cost real money twice, and the second time was four days ago.
 *
 * 1 Dec 2026: ratelimit-pages.ts shipped covering "/browse/*" and "/documents/*", in the same deploy that
 * raised the cache TTL to a day and was supposed to cut the cost of a crawl twenty-four times. Instead
 * roughly 12,400 pages that had been answering from the CDN at ttl=86369 went back to rendering per
 * request. 300 credits -- a full month's allowance -- were gone in ten days against a single deploy.
 *
 * 23 Dec 2026: the homepage was made static, having been dynamic for one query parameter. "/" was still in
 * ratelimit-pages.ts from when the homepage was uncached and guarding it was correct. Nothing failed, no
 * test went red, and the file still read as though it were right: the route it named had simply changed
 * underneath it. Caught on 25 Dec by reading the build output, before it shipped, which is luck and not a
 * process.
 *
 * That second one is the reason this file exists rather than another paragraph of comment. The failure mode
 * is not that somebody lists a cached path on purpose. It is that a path stops being dynamic later, and
 * nothing connects that change to this list. A comment cannot notice; a build step can.
 *
 * Read from .next/prerender-manifest.json, never from the source: what matters is what Next actually
 * decided to prerender, not what a page component looks like it should do.
 *
 * To silence it, take the path out of the edge function. Do not add an exception list here -- the whole
 * point is that the thing being guarded against is a path nobody re-examined.
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const edgeDir = join(web, "netlify/edge-functions");

const prerender = JSON.parse(readFileSync(join(web, ".next/prerender-manifest.json"), "utf8"));

/* Every address the CDN is willing to hold. Two kinds:
 *  - concrete prerendered routes ("/", "/about"), taken as they are;
 *  - prerendered dynamic segments ("/browse/[slug]"), which stand for every value of that parameter. A
 *    sample value is substituted so the edge patterns below have something concrete to match against, and
 *    it is deliberately ugly so it cannot collide with a real slug.
 */
const cached = [
  ...Object.keys(prerender.routes ?? {}),
  ...Object.keys(prerender.dynamicRoutes ?? {}).map((r) => r.replace(/\[\.\.\.[^\]]+\]|\[[^\]]+\]/g, "__sample__")),
].filter((r) => !r.startsWith("/_next"));

/* Netlify path syntax -> RegExp. "/*" is a catch-all suffix, ":name" is one segment. Anchored at both ends
 * because Netlify matches the whole path, so "/browse" does NOT cover "/browse/x" and must not be reported
 * as though it did -- a false positive here would get the check switched off, which is worse than nothing.
 */
function toRegExp(p) {
  const body = p
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\/\*$/, "(?:/.*)?")
    .replace(/\*/g, ".*")
    .replace(/:[A-Za-z_][A-Za-z0-9_]*/g, "[^/]+");
  return new RegExp(`^${body}$`);
}

const problems = [];
let checkedPaths = 0;

for (const file of readdirSync(edgeDir).filter((f) => f.endsWith(".ts"))) {
  const src = readFileSync(join(edgeDir, file), "utf8");

  /* The `path` value only, and comments stripped first. check-crawlable.mjs learned this the hard way: the
   * quoted strings inside a file's own comments are otherwise harvested as rules, and this file's comments
   * are full of paths like "/browse/*" that are being described rather than declared.
   */
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  /* Presence and readability are separate questions, and conflating them left a hole.
   *
   * `path: PATHS`, with the array in a variable, matched no declaration pattern at all -- so the file was
   * skipped by `continue` and the run still reported success. Same outcome as the single-quote case below:
   * a file guarding nothing, inside a total that reads as though everything was checked.
   *
   * A file with no `path:` at all is genuinely not routed and is correctly skipped. A file that declares
   * one this cannot read is a hole, and says so.
   */
  const declaresPath = /\bpath:\s*/.test(code);
  const decl = code.match(/\bpath:\s*(\[[\s\S]*?\]|["'`][^"'`]*["'`])/);
  if (!declaresPath) continue;
  if (!decl) {
    const shown = (code.match(/\bpath:\s*[^\n]*/) ?? [""])[0].trim().slice(0, 120);
    console.error(`check-edge-paths: ${file} declares a path this cannot read.`);
    console.error(`  ${shown}`);
    console.error(
      "\nThe parser here understands a string literal or an array of them, written inline. A path built" +
        "\nfrom a variable, a spread or a call cannot be checked, so it is refused rather than skipped:" +
        "\neither inline it, or teach this file the new form.",
    );
    process.exit(1);
  }

  /* All three quote styles, and then a check that something was actually found.
   *
   * The first version of this matched double quotes only. Every edge function here happens to use them, so
   * it reported "18 edge paths" and looked correct -- but `path: ['/']` would have matched the declaration
   * and extracted nothing from it, and a file with zero extracted paths passes. The guard would have gone
   * on printing a reassuring number while checking nothing in that file, and single quotes are one
   * Prettier config away.
   *
   * So the empty case is an error, not a skip. check-crawlable.mjs has the same warning in its own words:
   * a guard that cannot fail is worse than no guard, because it is also believed.
   */
  const found = [...decl[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
  if (!found.length) {
    console.error(`check-edge-paths: ${file} declares a path but none could be read from it.`);
    console.error(`  ${decl[1].replace(/\s+/g, " ").slice(0, 120)}`);
    console.error("\nThe parser here understands a string or an array of strings. Teach it the new form" +
      "\nrather than leaving it unchecked -- this file silently guards nothing otherwise.");
    process.exit(1);
  }

  for (const edgePath of found) {
    checkedPaths++;
    const re = toRegExp(edgePath);
    const hits = cached.filter((c) => re.test(c));
    if (hits.length) {
      problems.push({ file, edgePath, hits });
    }
  }
}

if (problems.length) {
  console.error("check-edge-paths: an edge function covers a page the CDN caches.\n");
  for (const { file, edgePath, hits } of problems) {
    const shown = hits.slice(0, 4).join(", ") + (hits.length > 4 ? `, +${hits.length - 4} more` : "");
    console.error(`  ${file}: path "${edgePath}" covers prerendered ${shown}`);
  }
  console.error(
    "\nAn edge function on a path stops that path being durably cached, so each of these would render per" +
      "\nrequest instead of being served by the CDN. Remove the path from the edge function.",
  );
  process.exit(1);
}

console.log(`check-edge-paths: ${checkedPaths} edge paths, none in front of a cached page`);
