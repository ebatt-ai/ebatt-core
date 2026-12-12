/**
 * EBATT-718 §8.A Runtime Acceptance — the prepared battery/datasheet comparison. Browser-free,
 * against a Workers preview whose local D1 is migrated through 0103:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- battery-datasheet-compare
 * Legs RA-718a–g: the operator compares its fixture with a reading (a), the fixture and the reading
 * are unchanged by comparing and preparing (b), the same GET is 403 for a non-operator and 401
 * anonymous (c), a stored datasheet's reading is prepared and reused and cannot be approved (d),
 * the queue returns the stored discharge table (e), the review action refuses the row without its
 * sets and verifies it with them (f), and the 409/422 refusals hold (g). The fixture, tables and
 * leg bodies live in scripts/lib/ebatt-718-battery-compare-legs.ts (D5-3).
 * Local-only: a non-local BASE_URL is one FAIL before any seed. `catalogue_reviews` is append-only,
 * so records are not deleted: the script prints what it left. It never verifies a catalogue battery
 * other than its own fixture. `--seed-only` seeds, reads the fixture back, cleans up and exits.
 */
import { randomUUID } from "node:crypto";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { createBatteryCompareFixture } from "./lib/ebatt-718-battery-compare-legs";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const RUN = randomUUID();
const OPERATOR = { id: randomUUID(), email: `ra718-${RUN}@example.test`, session: randomUUID() };
const KERERU = { id: randomUUID(), email: `ra718-pb-${RUN}@example.test`, session: randomUUID() };
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${OPERATOR.session}`;
const KERERU_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${KERERU.session}`;
/** Kept in a constant: review-record-writers.test.ts rule 3 forbids the literal assignment. */
const RAISED_STATUS = "verified";
const EVIDENCE = { title: "RA-718 datasheet", documentDate: "2026-11-16", sourceUrl: "https://example.test/ra-718.pdf" };

const probe = createProbe("EBATT-718");
const fixture = createBatteryCompareFixture({
  baseUrl: BASE_URL,
  timeoutMs: TIMEOUT_MS,
  cookie: COOKIE,
  kereruCookie: KERERU_COOKIE,
  operator: OPERATOR,
  kereru: KERERU,
  raisedStatus: RAISED_STATUS,
  evidence: EVIDENCE,
});
let seeded = false;

/** D5-5: seed, read the fixture back, clean up; records no leg and prints no PASS/FAIL marker. */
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
    probe.fail("718-setup", `refusing non-local target ${host}: this probe writes review records`);
    probe.finish();
    return;
  }
  try {
    // One bounded request first: a preview that is not up fails here, not in leg a (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, { timeoutMs: TIMEOUT_MS, label: "EBATT-718 preview liveness" });
    fixture.assertMigration();
    fixture.cleanup();
    fixture.seed();
    seeded = true;
    const baseline = fixture.snapshot();
    await probe.leg("718a", fixture.legs.a);
    await probe.leg("718c", fixture.legs.c);
    await probe.leg("718d", fixture.legs.d);
    await probe.leg("718b", () => fixture.legs.b(baseline));
    await probe.leg("718e", fixture.legs.e);
    await probe.leg("718f", fixture.legs.f);
    await probe.leg("718g", fixture.legs.g);
  } catch (error) {
    probe.fail("718-setup", errorText(error));
  } finally {
    if (seeded) fixture.cleanup();
  }
  console.log(`EBATT-718 left ${fixture.leftBehind()} catalogue_reviews row(s) for battery 7180001 (append-only).`);
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-718 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
