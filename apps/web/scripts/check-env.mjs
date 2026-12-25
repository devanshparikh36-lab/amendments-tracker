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
 * Enforced only when the build is going to be PUBLISHED, which is not the same question as "is this CI",
 * and keying on CI was wrong. ci.yml has a job called "Build with an empty environment" whose entire purpose
 * is to prove the build needs no variables -- its comment says "if this step ever needs a variable added to
 * make it pass, the right fix is almost always to stop reading that variable at import time". A guard that
 * reads CI=true would fail that job by design, and the first instinct on seeing it fail would be to add the
 * variables to ci.yml, which destroys what that job is for.
 *
 * So deploy.yml sets PUBLISHING=1 on the step that runs `netlify build`, and that is the only thing checked.
 * It is explicit rather than inferred: NETLIFY=true would probably work, but it depends on what the Netlify
 * CLI sets when invoked on someone else's runner rather than inside Netlify's own build image, and a guard
 * should not rest on that.
 *
 * Everywhere else -- a contributor's machine, ci.yml -- it warns and exits 0.
 */
const REQUIRED = {
  R2_PUBLIC_BASE_URL:
    "PDF links fall back to /api/files/*, streaming every file through Netlify instead of R2 (~19.7 credits/GB)",
  DATABASE_URL:
    "the site builds and publishes with no data at all, because the pages now degrade rather than fail",
  REVALIDATE_KEY:
    "collection cannot purge the cache, so content stays stale for the full TTL (currently a week)",
};

// Set by deploy.yml on the `netlify build` step, and nowhere else. See the note above on why this is not
// CI or NETLIFY.
const publishing = process.env.PUBLISHING === "1";

const missing = Object.keys(REQUIRED).filter((k) => !(process.env[k] ?? "").trim());

if (!missing.length) {
  console.log(`check-env: ${Object.keys(REQUIRED).length} required variables present`);
} else if (!publishing) {
  console.warn(
    `check-env: ${missing.join(", ")} not set. Fine for a build that is not being published;` +
      " a deploy would be rejected.",
  );
} else {
  console.error("check-env: a required environment variable is missing.\n");
  for (const k of missing) console.error(`  ${k}\n      ${REQUIRED[k]}`);
  console.error(
    "\nThis build was marked PUBLISHING=1, so it is going live." +
      "\nSet it in Netlify under Site configuration > Environment variables, and check it reads" +
      '\n"Same value in all deploy contexts" rather than "0 values" -- an import creates empty shells' +
      "\nthat look populated in the list.",
  );
  process.exit(1);
}
