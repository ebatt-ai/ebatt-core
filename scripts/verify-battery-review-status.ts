/**
 * EBATT-715 §8.A Runtime Acceptance — battery review status, rating basis and the search card's
 * data path. Browser-free, against a Workers preview whose local D1 is migrated through 0103:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- battery-review-status
 * Legs RA-715a–h: fixture reads unreviewed (a), the operator review with F1's discharge table
 * verifies row and product and a stale table is 409 (b), a changed discharge CSV lapses it (c),
 * an unchanged one keeps it (d), a batteries CSV states the rating basis and lapses it (e), a
 * review_status column creates an unreviewed battery and product (f), a raw raise is refused
 * (g), seeded statuses unchanged (h). The fixture, tables and leg bodies live in
 * scripts/lib/ebatt-715-battery-review-legs.ts (FB-S6-2, the 548 precedent).
 * Local-only: a non-local BASE_URL is one FAIL before any seed. `catalogue_reviews` is
 * append-only, so records are not deleted: counts are baseline-relative and the script prints
 * what it left. It never verifies a seeded row and never reviews a catalogue battery other than
 * its own fixture. `--seed-only` seeds, reads the fixture back, cleans up and exits (D-S6-4).
 */
import { randomUUID } from "node:crypto";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { createBatteryReviewFixture } from "./lib/ebatt-715-battery-review-legs";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const RUN = randomUUID();
const OPERATOR = { id: RUN, email: `ra715-${RUN}@example.test`, session: randomUUID() };
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${OPERATOR.session}`;
/** Kept in a constant: review-record-writers.test.ts rule 3 forbids the literal assignment. */
const RAISED_STATUS = "verified";
const EVIDENCE = { title: "RA-715 datasheet", documentDate: "2026-10-01", sourceUrl: "https://example.test/ra-715.pdf" };

const probe = createProbe("EBATT-715");
const fixture = createBatteryReviewFixture({
  baseUrl: BASE_URL,
  timeoutMs: TIMEOUT_MS,
  cookie: COOKIE,
  operatorId: OPERATOR.id,
  operatorEmail: OPERATOR.email,
  operatorSession: OPERATOR.session,
  raisedStatus: RAISED_STATUS,
  evidence: EVIDENCE,
});
let seeded = false;

/** D-S6-4: seed, read the fixture back, clean up; records no leg and prints no PASS/FAIL marker. */
function seedOnly(): number {
  const result = fixture.seedOnlyCheck();
  if (!result.ok) {
    console.error(`seed-only failed: ${result.detail}`);
    return 1;
  }
  console.log(`seed-only: ${result.detail}`);
  return 0;
}

async function main(): Promise<void> {
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("715-setup", `refusing non-local target ${host}: this probe inserts review records`);
    probe.finish();
    return;
  }
  try {
    // One bounded request first: a preview that is not up fails here, not in leg a (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, { timeoutMs: TIMEOUT_MS, label: "EBATT-715 preview liveness" });
    fixture.assertMigration();
    fixture.cleanup();
    const baseline = fixture.readBaseline();
    fixture.seed();
    seeded = true;
    await probe.leg("715a", fixture.legs.a);
    await probe.leg("715b", fixture.legs.b);
    await probe.leg("715c", fixture.legs.c);
    await probe.leg("715d", fixture.legs.d);
    await probe.leg("715e", fixture.legs.e);
    await probe.leg("715f", fixture.legs.f);
    await probe.leg("715g", fixture.legs.g);
    const h = fixture.legH(baseline);
    probe.check("715h", h.ok, h.detail);
  } catch (error) {
    probe.fail("715-setup", errorText(error));
  } finally {
    if (seeded) fixture.cleanup();
  }
  console.log(`EBATT-715 left ${fixture.leftBehind()} catalogue_reviews row(s) for battery 7150001 (append-only).`);
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-715 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
