/**
 * EBATT-492 §8.A Runtime Acceptance — the HMAC `/kb` discharge-rate receiver and
 * its clobber guard, proven on a REAL Workers preview.
 *
 * Unit tests mock the Workers runtime, so a green vitest run is not a working edge
 * (the drawings-500 class, #304). Worse, every KbInsertResult count is historically
 * built from `dump.X.length` and spread straight into the response, so a 2xx with a
 * healthy count can describe a payload that reached no table at all — exactly how
 * `evidence_chunks` sat at 0 rows for four months (#949). Therefore EVERY write leg
 * below asserts a D1 READ-BACK, not the HTTP status.
 *
 * Browser-free and deterministic. Fixture ids come from
 * `seed-ebatt-492-kb-discharge-e2e.ts`, which must have run against the same local
 * D1 the preview reads.
 *
 * Leg names literally begin `RA-<n> ` and check() prints `PASS  `/`FAIL  ` with
 * exactly two spaces — `scripts/ra-floor-guard.sh:50-52` counts them with
 * `grep -cE 'PASS  RA-'`, so any other formatting makes the floor protect nothing.
 *
 * This probe NEVER self-skips. `verify-atlas-promotion-foundation.ts:78-81` exits 0
 * when ATLAS_INGEST_SECRET is absent; that is not copied here, because the workflow
 * provisions the secret — an absent secret means the CI wiring broke, and a silent
 * exit 0 would hide it behind a floor that only counts legs it can see. Nothing is
 * gated on a super_admin cookie either: CI provisions none, and a cookie-gated probe
 * contributes zero legs (spec §8.A).
 *
 * RA-1 → RA-7 are ORDER-DEPENDENT (each reads the state the previous one left), so
 * they run sequentially in one main(). `probeFetch`'s `retries` stays at its default
 * 0: these POSTs are non-idempotent relative to each other (probe-fetch.ts:37-41).
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-ebatt-492-kb-discharge-e2e.ts
 *        BASE_URL=http://localhost:8788 ATLAS_INGEST_SECRET=<local-secret> \
 *          npx tsx scripts/verify-ebatt-492-kb-discharge-runtime.ts
 */
import { execFileSync } from "node:child_process";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-ebatt-492-kb-discharge-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const KB_URL = `${BASE_URL}/api/v1/admin/atlas-ingest/kb`;
const SECRET = process.env.ATLAS_INGEST_SECRET ?? "";

/** Local D1 target: the stable `DB` *binding*, not the drifting database_name (EBATT-344). */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

const encoder = new TextEncoder();
const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

// --- HMAC signing (mirrors src/lib/api/hmac-webhook.ts via
//     verify-atlas-promotion-foundation.ts:29-36) ---

async function sign(body: string, ts: number, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const buf = await crypto.subtle.sign("HMAC", key, encoder.encode(`${ts}\n${body}`));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

interface ProbeResult {
  status: number;
  body: unknown;
}

function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // A non-JSON body is an assertable failure, not a throw — the legs report it
    // through `slice()` rather than aborting the whole run.
    return text.slice(0, 400);
  }
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

/** POST a KB dump, signed with `secret` (a wrong secret drives the 401 leg). */
async function postDump(dump: object, label: string, secret: string = SECRET): Promise<ProbeResult> {
  const raw = JSON.stringify(dump);
  const ts = Math.floor(Date.now() / 1000);
  const res = await probeFetch(
    KB_URL,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-atlas-signature": await sign(raw, ts, secret),
        "x-atlas-timestamp": String(ts),
      },
      body: raw,
    },
    { label: `§8.A EBATT-492 ${label}` },
  );
  return { status: res.status, body: parseBody(res.text) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** `result.inserted` from the shipped envelope, or undefined when absent. */
function inserted(body: unknown): Record<string, unknown> | undefined {
  if (!isRecord(body)) return undefined;
  const result = body.result;
  if (!isRecord(result)) return undefined;
  return isRecord(result.inserted) ? result.inserted : undefined;
}

// --- local D1 read-back. No try/catch: a thrown execFileSync error propagates to
//     main().catch below, which prints a labelled failure and exits 1.

function execWrangler(sql: string): string {
  return execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--json", "--command", sql],
    { encoding: "utf8" },
  );
}

/** Handles both the array-wrapped and bare `{results}` shapes wrangler emits. */
function parseD1Rows<T>(jsonOutput: string): T[] {
  const parsed: unknown = JSON.parse(jsonOutput);
  if (Array.isArray(parsed)) {
    const first = parsed[0] as { results?: T[] } | undefined;
    return first?.results ?? [];
  }
  return (parsed as { results?: T[] }).results ?? [];
}

/** wrangler 4.x `--json` serialises SQL NULL as the STRING "null" (verify-ebatt-455-…:255-258). */
function denull(v: unknown): unknown {
  return v === "null" ? null : v;
}

/** One atlas_product_discharge_rates row, all six columns. */
interface RateRow {
  atlas_product_id: string;
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
  entered_by: string;
  entered_at: string;
}

function readRates(productId: string): RateRow[] {
  return parseD1Rows<RateRow>(
    execWrangler(
      `SELECT atlas_product_id, end_voltage_vpc, duration_minutes, amps, entered_by, entered_at
       FROM atlas_product_discharge_rates WHERE atlas_product_id = '${productId}'
       ORDER BY end_voltage_vpc, duration_minutes;`,
    ),
  );
}

/** Stable, order-independent digest of a row set, used for before/after equality. */
function digest(rows: Record<string, unknown>[]): string {
  return JSON.stringify(
    rows
      .map((r) =>
        Object.keys(r)
          .sort()
          .map((k) => `${k}=${String(denull(r[k]))}`)
          .join("|"),
      )
      .sort(),
  );
}

/** Curation snapshot for both fixtures — RA-6 compares this before and after. */
function readCurationDigest(): string {
  return digest(
    parseD1Rows<Record<string, unknown>>(
      execWrangler(
        `SELECT atlas_product_id, chemistry_mapped, chemistry_confirmed, cell_count, updated_by, updated_at
         FROM atlas_product_curation
         WHERE atlas_product_id IN ('${FIXTURE.clean.id}', '${FIXTURE.held.id}')
         ORDER BY atlas_product_id;`,
      ),
    ),
  );
}

// --- the dumps ---

/** Three points the machine path should land on the CLEAN product. */
const CLEAN_RATES = [
  { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100.0 },
  { end_voltage_vpc: 1.75, duration_minutes: 120, amps: 55.0 },
  { end_voltage_vpc: 1.75, duration_minutes: 240, amps: 30.0 },
] as const;

/**
 * The clobber attempt. The 60-minute point collides with the reviewer's seeded
 * tuple at a DIFFERENT amps, so a successful overwrite would be unmistakable.
 */
const HELD_RATES = [
  { end_voltage_vpc: FIXTURE.held.endVoltageVpc, duration_minutes: FIXTURE.held.durationMinutes, amps: 1.5 },
  { end_voltage_vpc: FIXTURE.held.endVoltageVpc, duration_minutes: 120, amps: 2.5 },
] as const;

function dumpFor(
  runId: string,
  productId: string,
  rates: ReadonlyArray<{ end_voltage_vpc: number; duration_minutes: number; amps: number }>,
): object {
  return {
    run_id: runId,
    product_discharge_rates: [{ atlas_product_id: productId, rates: rates.map((r) => ({ ...r })) }],
  };
}

function ratesMatch(
  rows: RateRow[],
  expected: ReadonlyArray<{ end_voltage_vpc: number; duration_minutes: number; amps: number }>,
): boolean {
  if (rows.length !== expected.length) return false;
  return expected.every((e) =>
    rows.some(
      (r) =>
        r.end_voltage_vpc === e.end_voltage_vpc &&
        r.duration_minutes === e.duration_minutes &&
        r.amps === e.amps,
    ),
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-492 /kb discharge-rate receiver + clobber guard against ${BASE_URL}`);

  // RA-0 — named stop signal. Without it, an absent secret or an unseeded fixture
  // makes every leg below vacuously green, and `.github/ra-floor.json` (526, the
  // pre-492 count) would not notice the legs disappearing.
  const startClean = readRates(FIXTURE.clean.id);
  const startHeld = readRates(FIXTURE.held.id);
  const curationBefore = readCurationDigest();
  const reviewerRow = startHeld[0];
  check(
    "RA-0 ATLAS_INGEST_SECRET is set and both fixtures are seeded (CLEAN 0 rows, HELD 1 reviewer row)",
    SECRET.length > 0 &&
      startClean.length === 0 &&
      startHeld.length === 1 &&
      reviewerRow?.entered_by === FIXTURE.reviewerEnteredBy,
    `secret=${SECRET.length > 0}, clean=${startClean.length}, held=${startHeld.length}, heldEnteredBy=${reviewerRow?.entered_by}`,
  );

  // RA-1 — the receiver actually writes. The 2xx is NOT the assertion; the D1
  // read-back is (#949: a green count can echo a payload that reached no table).
  const ra1 = await postDump(dumpFor("ebatt492-ra1", FIXTURE.clean.id, CLEAN_RATES), "RA-1 clean write");
  const afterRa1 = readRates(FIXTURE.clean.id);
  check(
    `RA-1 a signed dump for the clean product returns 2xx and persists ${CLEAN_RATES.length} rows stamped '${FIXTURE.machineEnteredBy}'`,
    ra1.status >= 200 &&
      ra1.status < 300 &&
      ratesMatch(afterRa1, CLEAN_RATES) &&
      afterRa1.every((r) => r.entered_by === FIXTURE.machineEnteredBy),
    `${slice(ra1)}; d1=${JSON.stringify(afterRa1)}`,
  );

  // RA-2 — the leg this spec exists for. A machine dump must not alter a row a
  // reviewer entered, on a real runtime, not a vitest fake.
  const ra2 = await postDump(dumpFor("ebatt492-ra2", FIXTURE.held.id, HELD_RATES), "RA-2 clobber attempt");
  const afterRa2 = readRates(FIXTURE.held.id);
  const survivor = afterRa2[0];
  const byteIdentical =
    afterRa2.length === 1 &&
    survivor?.atlas_product_id === reviewerRow?.atlas_product_id &&
    survivor?.end_voltage_vpc === reviewerRow?.end_voltage_vpc &&
    survivor?.duration_minutes === reviewerRow?.duration_minutes &&
    survivor?.amps === reviewerRow?.amps &&
    survivor?.entered_by === reviewerRow?.entered_by &&
    survivor?.entered_at === reviewerRow?.entered_at;
  const dumpRowsAbsent = !afterRa2.some((r) => HELD_RATES.some((h) => r.amps === h.amps));
  check(
    "RA-2 a dump targeting the reviewer-held product leaves its row byte-identical (all six columns) and writes none of its own",
    byteIdentical && dumpRowsAbsent,
    `${slice(ra2)}; before=${JSON.stringify(reviewerRow)}; after=${JSON.stringify(afterRa2)}`,
  );

  // RA-3 — the refusal is reported back to the sender, so a machine caller can stop
  // re-sending. Same response as RA-2.
  const ra3Inserted = inserted(ra2.body);
  const skipList = ra3Inserted?.product_discharge_rates_skipped;
  check(
    "RA-3 the same response reports the held product skipped and counts none of its rates",
    Array.isArray(skipList) &&
      skipList.includes(FIXTURE.held.id) &&
      ra3Inserted?.product_discharge_rates === 0,
    slice(ra2),
  );

  // RA-4 — the silent-default hazard, exercised rather than merely described: a dump
  // omitting the key must be a no-op, not a delete.
  const ra4 = await postDump({ run_id: "ebatt492-ra4" }, "RA-4 absent key");
  const ra4Inserted = inserted(ra4.body);
  const ra4Clean = readRates(FIXTURE.clean.id);
  const ra4Held = readRates(FIXTURE.held.id);
  check(
    "RA-4 a dump omitting product_discharge_rates returns 2xx, reports 0 written with an empty skip list, and changes no fixture row",
    ra4.status >= 200 &&
      ra4.status < 300 &&
      ra4Inserted?.product_discharge_rates === 0 &&
      Array.isArray(ra4Inserted?.product_discharge_rates_skipped) &&
      (ra4Inserted.product_discharge_rates_skipped as unknown[]).length === 0 &&
      ra4Clean.length === CLEAN_RATES.length &&
      ra4Held.length === 1,
    `${slice(ra4)}; clean=${ra4Clean.length}, held=${ra4Held.length}`,
  );

  // RA-5 — the new payload does not widen the auth boundary. The read-back matters:
  // a 401 that still wrote would be the worst possible outcome.
  const ra5 = await postDump(
    dumpFor("ebatt492-ra5", FIXTURE.clean.id, [{ end_voltage_vpc: 1.6, duration_minutes: 480, amps: 7.5 }]),
    "RA-5 bad signature",
    `${SECRET}-tampered`,
  );
  const ra5Clean = readRates(FIXTURE.clean.id);
  check(
    "RA-5 a dump signed with the wrong secret returns 401 and writes no rows (D1 read-back confirms)",
    ra5.status === 401 && ratesMatch(ra5Clean, CLEAN_RATES),
    `${slice(ra5)}; d1=${JSON.stringify(ra5Clean)}`,
  );

  // RA-6 — these dumps must not disturb curation. "Still absent" is a valid pass:
  // the seed writes no curation row, and the assertion is equality, not presence.
  // EBATT-493 made curation REACHABLE from /kb via the product_curation_prefill key;
  // this assertion stays true and valuable because these dumps do not carry it.
  const curationAfter = readCurationDigest();
  check(
    "RA-6 atlas_product_curation for both fixtures is identical before and after every POST (these dumps carry no product_curation_prefill key — EBATT-493)",
    curationAfter === curationBefore,
    `before=${curationBefore}; after=${curationAfter}`,
  );

  // RA-7 — replace semantics, not accumulation: re-POSTing the SAME dump must leave
  // the same rows, with no duplicate of any (end_voltage_vpc, duration_minutes).
  const ra7 = await postDump(dumpFor("ebatt492-ra7", FIXTURE.clean.id, CLEAN_RATES), "RA-7 replay");
  const afterRa7 = readRates(FIXTURE.clean.id);
  const tuples = afterRa7.map((r) => `${r.end_voltage_vpc}:${r.duration_minutes}`);
  check(
    "RA-7 re-POSTing the same dump is idempotent — same row count, same amps, no duplicated tuple",
    ra7.status >= 200 &&
      ra7.status < 300 &&
      ratesMatch(afterRa7, CLEAN_RATES) &&
      new Set(tuples).size === tuples.length,
    `${slice(ra7)}; d1=${JSON.stringify(afterRa7)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-492 /kb discharge-rate RA-0…RA-7 assertions passed.");
}

// An unreachable preview makes this throw rather than return a status. Catch it so
// the failure is a labelled [§8.A] line and a deterministic exit 1, not an unhandled
// rejection.
void main().catch((err: unknown) => {
  console.error(`\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`);
  process.exit(1);
});
