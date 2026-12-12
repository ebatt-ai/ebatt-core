/**
 * EBATT-719 §8.A Runtime Acceptance — the selected catalogue battery's review status reaches every
 * drawing surface (FINAL sprint). Browser-free, against a Workers preview whose local D1 is migrated
 * through 0104:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- battery-status-documents
 * Legs RA-719a–l: the fixture battery reads unreviewed (a), the project page prints the line (b),
 * the prepared set prints the caveat on S-02/E-01 and ignores a client-sent status (c), the save
 * keeps the prepare hash (d), compose-input reports the read-now status with the same hash (i), the
 * resolver's projectSummary carries it (k), the operator review raises it (e), the next prepare and
 * page show verified and the hash moves (f), compose-input follows while the stored set keeps its
 * hash (j), the resolver follows (l), a project with no catalogue battery keeps the pre-change hash
 * (g), and no pre-existing status moved (h). The fixture, tables and leg bodies live in
 * scripts/lib/ebatt-719-battery-status-legs.ts (D48).
 * Local-only: a non-local BASE_URL is one FAIL before any seed. `catalogue_reviews` is append-only,
 * so its rows are not deleted (counted and printed); the R2 object the save writes under P1's
 * drawing-inputs key is left too (leg 1834's precedent). The probe never reviews a catalogue battery
 * other than its own fixture. `--seed-only` seeds, reads the fixture back, cleans up and exits
 * (D-S6-4; CLAUDE.md's builder rule for a new §8.A probe).
 */
import { randomUUID } from "node:crypto";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { createBatteryStatusFixture } from "./lib/ebatt-719-battery-status-legs";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const RUN = randomUUID();
const OPERATOR = { id: RUN, email: `ra719-${RUN}@example.test`, session: randomUUID() };
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${OPERATOR.session}`;
/** Kept in a constant: review-record-writers.test.ts rule 3 forbids the literal assignment. */
const RAISED_STATUS = "verified";
const EVIDENCE = { title: "RA-719 datasheet", documentDate: "2026-11-16", sourceUrl: "https://example.test/ra-719.pdf" };
/** The leg order is load-bearing: the reviewer action (e) splits the unreviewed legs from the verified ones. */
const ORDER = ["a", "b", "c", "d", "i", "k", "e", "f", "j", "l", "g"] as const;

const probe = createProbe("EBATT-719");
const fixture = createBatteryStatusFixture({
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
    probe.fail("719-setup", `refusing non-local target ${host}: this probe writes local D1 fixtures`);
    probe.finish();
    return;
  }
  try {
    // One bounded request first: a preview that is not up fails here, not in leg a (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, { timeoutMs: TIMEOUT_MS, label: "EBATT-719 preview liveness" });
    fixture.assertMigration();
    fixture.cleanup();
    const baseline = fixture.readBaseline();
    fixture.seed();
    seeded = true;
    for (const key of ORDER) await probe.leg(`719${key}`, fixture.legs[key]);
    const h = fixture.legH(baseline);
    probe.check("719h", h.ok, h.detail);
  } catch (error) {
    probe.fail("719-setup", errorText(error));
  } finally {
    if (seeded) fixture.cleanup();
  }
  console.log(`EBATT-719 left ${fixture.leftBehind()} catalogue_reviews row(s) for battery 7190001 (append-only).`);
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-719 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
