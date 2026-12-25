/* Fail the build when a variable is missing whose absence is expensive and invisible.
 *
 * Runs as `prebuild`, which matters: `netlify build` injects the site's environment variables into the build
 * process, so a check inside `npm run build` can see them. A separate workflow step cannot -- it runs beside
 * `netlify build`, not inside it, and would report every variable as missing.
 *
 * Only variables whose absence is BOTH costly AND silent belong here. Something that breaks loudly needs no
 * guard: it announces itself. The three below do not.
 *
 * R2_PUBLIC_BASE_URL. lib/files.ts falls back to `/api/files/<key>` when this is unset, which streams every
 * PDF through a Netlify function instead of straight from R2. The files still download, every page still
 * works, nothing is logged -- and the object storage this site was built to keep off the bandwidth meter is
 * suddenly entirely on it, at roughly 19.7 credits a gigabyte. This variable was one of three the 18 Dec 2026
 * account import created as empty shells ("0 values in all deploy contexts"), which is exactly the state this
 * catches.
 *
 * DATABASE_URL. This one earns its place only since 25 Dec 2026, and the reason is worth stating. The
 * homepage now tolerates an unreachable database so that an outage cannot fail the build -- which is right
 * for a transient outage and wrong for a missing variable, because the two had been the same loud failure
 * and are now both quiet. So the distinction is drawn here instead: unset is a misconfiguration and fails;
 * set-but-unreachable is an outage and proceeds, with the pages degrading as designed.
 *
 * REVALIDATE_KEY. Without it /api/revalidate rejects every call, so collection cannot drop the cached reads
 * and content is stale until the TTL expires. That TTL is now a week. It was unset on the new account from
 * 1 to 18 December and nothing noticed for seventeen days, because a purge that never runs looks exactly
 * like a purge that runs and changes nothing.
 *
 * Enforced only in CI. Locally it warns, because a contributor running `next build` to check a layout should
 * not need production credentials -- and because a check that blocks ordinary work gets commented out.
 */
const REQUIRED = {
  R2_PUBLIC_BASE_URL:
    "PDF links fall back to /api/files/*, streaming every file through Netlify instead of R2 (~19.7 credits/GB)",
  DATABASE_URL:
    "the site builds and publishes with no data at all, because the pages now degrade rather than fail",
  REVALIDATE_KEY:
    "collection cannot purge the cache, so content stays stale for the full TTL (currently a week)",
};

// Netlify sets NETLIFY=true in its build image; GitHub Actions sets CI=true. Either means "this build is
// going to be published", which is the condition that makes a missing variable worth stopping for.
const inCI = Boolean(process.env.CI || process.env.NETLIFY);

const missing = Object.keys(REQUIRED).filter((k) => !(process.env[k] ?? "").trim());

if (!missing.length) {
  console.log(`check-env: ${Object.keys(REQUIRED).length} required variables present`);
} else if (!inCI) {
  console.warn(
    `check-env: ${missing.join(", ")} not set. Allowed outside CI; this build would be rejected in CI.`,
  );
} else {
  console.error("check-env: a required environment variable is missing.\n");
  for (const k of missing) console.error(`  ${k}\n      ${REQUIRED[k]}`);
  console.error(
    "\nSet it in Netlify under Site configuration > Environment variables, and check it reads" +
      '\n"Same value in all deploy contexts" rather than "0 values" -- an import creates empty shells' +
      "\nthat look populated in the list.",
  );
  process.exit(1);
}
