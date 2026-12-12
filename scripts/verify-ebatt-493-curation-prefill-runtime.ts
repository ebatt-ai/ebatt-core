/**
 * EBATT-493 §8.A Runtime Acceptance — the HMAC `/kb` curation pre-fill receiver and
 * its reviewer-ownership guard, proven on a REAL Workers preview.
 *
 * Unit tests mock the Workers runtime, so a green vitest run is not a working edge
 * (the drawings-500 class, #304). Worse here than usual: `kbIngestDumpSchema` is
 * deliberately NON-strict at the top level, so a MISSPELLED dump key is accepted and
 * silently ignored — a 200 with `product_curation_prefill: 0` is exactly what a
 * correctly-wired receiver returns for an empty dump AND what a broken one returns for
 * a full one. Therefore EVERY write leg below asserts a D1 READ-BACK, never the HTTP
 * status alone. A probe that asserts on the 2xx is worse than no probe, because it
 * reads as coverage.
 *
 * Browser-free and deterministic. Fixture ids come from
 * `seed-ebatt-493-curation-prefill-e2e.ts`, which must have run against the same local
 * D1 the preview reads.
 *
 * Leg names literally begin `RA-<n> ` and check() prints `PASS  `/`FAIL  ` with
 * exactly two spaces — `scripts/ra-floor-guard.sh:50-52` counts them with
 * `grep -cE 'PASS  RA-'`, so any other formatting makes the floor protect nothing.
 *
 * This probe NEVER self-skips. An absent ATLAS_INGEST_SECRET means the CI wiring
 * broke; a silent exit 0 would hide that behind a floor that only counts legs it can
 * see (atlas-agent#66). Nothing is gated on a super_admin cookie either: CI provisions
 * none, and a cookie-gated probe contributes zero legs.
 *
 * RA-1 → RA-7 are ORDER-DEPENDENT (each reads the state the previous one left), so
 * they run sequentially in one main(). `probeFetch`'s `retries` stays at its default
 * 0: these POSTs are non-idempotent relative to each other (probe-fetch.ts:37-41).
 *
 * LOCAL/CI ONLY — this WRITES. Never point it at production (ebatt-users-v6).
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-ebatt-493-curation-prefill-e2e.ts
 *        BASE_URL=http://localhost:8788 ATLAS_INGEST_SECRET=<local-secret> \
 *          npx tsx scripts/verify-ebatt-493-curation-prefill-runtime.ts
 */
import { execFileSync } from "node:child_process";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-ebatt-493-curation-prefill-e2e";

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

// --- HMAC signing (mirrors src/lib/api/hmac-webhook.ts) ---

async function sign(body: string, ts: number, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const buf = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${ts}\n${body}`),
  );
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
async function postDump(
  dump: object,
  label: string,
  secret: string = SECRET,
): Promise<ProbeResult> {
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
    { label: `§8.A EBATT-493 ${label}` },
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

/** The two EBATT-493 receipt fields, or undefined when the envelope lacks them. */
function receipt(
  body: unknown,
): { written: unknown; skipped: unknown } | undefined {
  const ins = inserted(body);
  if (!ins) return undefined;
  return {
    written: ins.product_curation_prefill,
    skipped: ins.product_curation_prefill_skipped,
  };
}

function skippedHas(body: unknown, id: string): boolean {
  const s = receipt(body)?.skipped;
  return Array.isArray(s) && s.includes(id);
}

// --- local D1 read-back. No try/catch: a thrown execFileSync error propagates to
//     main().catch below, which prints a labelled failure and exits 1.

function execWrangler(sql: string): string {
  return execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      D1_NAME,
      "--local",
      "--config",
      WRANGLER_CONFIG,
      "--json",
      "--command",
      sql,
    ],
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

/** One atlas_product_curation row, all 15 columns of migration 0066:51-67. */
interface CurationRow {
  atlas_product_id: string;
  cell_count: number | null;
  length_mm: number | null;
  width_mm: number | null;
  height_mm: number | null;
  weight_kg: number | null;
  design_life_years: number | null;
  product_range: string | null;
  corrected_nominal_voltage: number | null;
  corrected_capacity_ah: number | null;
  chemistry_mapped: string | null;
  chemistry_confirmed: number;
  notes: string | null;
  updated_by: string;
  updated_at: string;
}

const ALL_COLUMNS = `atlas_product_id, cell_count, length_mm, width_mm, height_mm,
          weight_kg, design_life_years, product_range, corrected_nominal_voltage,
          corrected_capacity_ah, chemistry_mapped, chemistry_confirmed, notes,
          updated_by, updated_at`;

function readCuration(productId: string): CurationRow | null {
  const rows = parseD1Rows<CurationRow>(
    execWrangler(
      `SELECT ${ALL_COLUMNS}
       FROM atlas_product_curation WHERE atlas_product_id = '${productId}';`,
    ),
  );
  return rows[0] ?? null;
}

/** Stable digest of one row across ALL 15 columns — byte-identity, not a spot check. */
function digest(row: CurationRow | null): string {
  if (row === null) return "<absent>";
  const r = row as unknown as Record<string, unknown>;
  return Object.keys(r)
    .sort()
    .map((k) => `${k}=${String(denull(r[k]))}`)
    .join("|");
}

/** A numeric column as D1 returns it, with wrangler's "null" string normalised. */
function num(v: unknown): number | null {
  const d = denull(v);
  return d === null || d === undefined ? null : Number(d);
}

// --- the dumps ---

/**
 * The CLEAN write. length/width/height carry FRACTIONAL millimetres, because Atlas
 * measures that way and the three columns are INTEGER — the half-up round happens once
 * at the bind, and RA-1 asserts the stored integers, not the numbers sent.
 */
const CLEAN_PREFILL = {
  cell_count: 6,
  length_mm: 173.99,
  width_mm: 232.91,
  height_mm: 100.5,
  weight_kg: 31.7,
  design_life_years: 20,
  product_range: "EBATT493 Xtreme VR",
} as const;

/** Rounded expectations for the three INTEGER columns (half-up, once, at the bind). */
const CLEAN_ROUNDED = {
  length_mm: 174,
  width_mm: 233,
  height_mm: 101,
} as const;

/**
 * The clobber attempt against HELD. Every value differs from the seeded reviewer row,
 * so a successful overwrite would be unmistakable rather than invisible.
 */
const HELD_PREFILL = {
  cell_count: 99,
  length_mm: 1,
  width_mm: 2,
  height_mm: 3,
  weight_kg: 0.5,
  design_life_years: 1,
  product_range: "MACHINE OVERWROTE THIS",
} as const;

function dumpFor(
  runId: string,
  productId: string,
  fields: Record<string, number | string>,
): object {
  return {
    run_id: runId,
    product_curation_prefill: [{ atlas_product_id: productId, ...fields }],
  };
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-493 /kb curation pre-fill receiver + reviewer-ownership guard against ${BASE_URL}`,
  );

  // RA-0 — named stop signal. Without it, an absent secret or an unseeded fixture
  // makes every leg below vacuously green, and `.github/ra-floor.json` would not
  // notice the legs disappearing. A hard FAIL, never a skip.
  const startClean = readCuration(FIXTURE.clean.id);
  const heldBefore = readCuration(FIXTURE.held.id);
  const machineBefore = readCuration(FIXTURE.machineConfirmed.id);
  const heldDigestBefore = digest(heldBefore);
  check(
    "RA-0 ATLAS_INGEST_SECRET is set and all three fixtures are in their seeded state (CLEAN absent, HELD reviewer-owned, MACHINE_CONFIRMED machine-owned with chemistry_confirmed=1)",
    SECRET.length > 0 &&
      startClean === null &&
      heldBefore?.updated_by === FIXTURE.reviewerUpdatedBy &&
      machineBefore?.updated_by === FIXTURE.machineUpdatedBy &&
      num(machineBefore?.chemistry_confirmed) === 1,
    `secret=${SECRET.length > 0}, clean=${digest(startClean)}, heldUpdatedBy=${heldBefore?.updated_by}, machineUpdatedBy=${machineBefore?.updated_by}, machineConfirmed=${machineBefore?.chemistry_confirmed}`,
  );

  // RA-1 — the receiver actually writes, and the wire's fractional millimetres land as
  // half-up INTEGERs. The 2xx is NOT the assertion; the D1 read-back is. The top-level
  // dump schema is non-strict, so a 200 alone cannot distinguish "written" from
  // "silently ignored".
  const ra1 = await postDump(
    dumpFor("ebatt493-ra1", FIXTURE.clean.id, { ...CLEAN_PREFILL }),
    "RA-1 clean insert",
  );
  const afterRa1 = readCuration(FIXTURE.clean.id);
  check(
    `RA-1 a signed prefill for the clean product returns 2xx, reports 1 written, and persists a row stamped '${FIXTURE.machineUpdatedBy}' with ${CLEAN_PREFILL.width_mm}mm stored as ${CLEAN_ROUNDED.width_mm} and chemistry_confirmed at its DEFAULT 0`,
    ra1.status >= 200 &&
      ra1.status < 300 &&
      receipt(ra1.body)?.written === 1 &&
      Array.isArray(receipt(ra1.body)?.skipped) &&
      (receipt(ra1.body)?.skipped as unknown[]).length === 0 &&
      afterRa1 !== null &&
      afterRa1.updated_by === FIXTURE.machineUpdatedBy &&
      num(afterRa1.cell_count) === CLEAN_PREFILL.cell_count &&
      num(afterRa1.length_mm) === CLEAN_ROUNDED.length_mm &&
      num(afterRa1.width_mm) === CLEAN_ROUNDED.width_mm &&
      num(afterRa1.height_mm) === CLEAN_ROUNDED.height_mm &&
      num(afterRa1.weight_kg) === CLEAN_PREFILL.weight_kg &&
      num(afterRa1.design_life_years) === CLEAN_PREFILL.design_life_years &&
      denull(afterRa1.product_range) === CLEAN_PREFILL.product_range &&
      num(afterRa1.chemistry_confirmed) === 0,
    `${slice(ra1)}; d1=${digest(afterRa1)}`,
  );

  // RA-2 — the leg this spec exists for. A machine dump must not alter a row a
  // reviewer owns, on a real runtime, not a vitest fake. All 15 columns compared.
  const ra2 = await postDump(
    dumpFor("ebatt493-ra2", FIXTURE.held.id, { ...HELD_PREFILL }),
    "RA-2 clobber attempt",
  );
  const afterRa2 = readCuration(FIXTURE.held.id);
  check(
    `RA-2 a prefill for the reviewer-owned product returns 2xx, reports 0 written and names the id in _skipped, and leaves all 15 columns byte-identical`,
    ra2.status >= 200 &&
      ra2.status < 300 &&
      receipt(ra2.body)?.written === 0 &&
      skippedHas(ra2.body, FIXTURE.held.id) &&
      digest(afterRa2) === heldDigestBefore,
    `${slice(ra2)}; before=${heldDigestBefore}; after=${digest(afterRa2)}`,
  );

  // RA-3 — the COALESCE invariant: an OMITTED field must not clear a known value.
  // A re-extraction that lost width_mm would otherwise silently NULL it.
  const ra3 = await postDump(
    dumpFor("ebatt493-ra3", FIXTURE.clean.id, { cell_count: 12 }),
    "RA-3 partial update",
  );
  const afterRa3 = readCuration(FIXTURE.clean.id);
  check(
    `RA-3 a prefill omitting width_mm updates cell_count to 12 and leaves width_mm at ${CLEAN_ROUNDED.width_mm} (COALESCE: omission never clears a known value)`,
    ra3.status >= 200 &&
      ra3.status < 300 &&
      receipt(ra3.body)?.written === 1 &&
      num(afterRa3?.cell_count) === 12 &&
      num(afterRa3?.width_mm) === CLEAN_ROUNDED.width_mm &&
      num(afterRa3?.length_mm) === CLEAN_ROUNDED.length_mm &&
      denull(afterRa3?.product_range) === CLEAN_PREFILL.product_range,
    `${slice(ra3)}; d1=${digest(afterRa3)}`,
  );

  // RA-4 — the omission under test with the guard REMOVED from the picture. This row
  // is machine-owned, so the guard does not fire; whether chemistry_confirmed and the
  // corrected_* columns survive is a property of the DO UPDATE SET list alone.
  const ra4 = await postDump(
    dumpFor("ebatt493-ra4", FIXTURE.machineConfirmed.id, {
      cell_count: 8,
      length_mm: 200,
    }),
    "RA-4 machine-owned re-run",
  );
  const afterRa4 = readCuration(FIXTURE.machineConfirmed.id);
  const m = FIXTURE.machineConfirmed;
  check(
    "RA-4 a machine re-run of a machine-owned row writes the dimensions but leaves chemistry_confirmed=1, chemistry_mapped, notes and both corrected_* untouched (the SET list cannot reach them)",
    ra4.status >= 200 &&
      ra4.status < 300 &&
      receipt(ra4.body)?.written === 1 &&
      num(afterRa4?.cell_count) === 8 &&
      num(afterRa4?.length_mm) === 200 &&
      num(afterRa4?.chemistry_confirmed) === 1 &&
      denull(afterRa4?.chemistry_mapped) === m.chemistryMapped &&
      denull(afterRa4?.notes) === m.notes &&
      num(afterRa4?.corrected_nominal_voltage) === m.correctedNominalVoltage &&
      num(afterRa4?.corrected_capacity_ah) === m.correctedCapacityAh,
    `${slice(ra4)}; d1=${digest(afterRa4)}`,
  );

  // RA-5 — backwards compatibility: an existing emitter that carries no
  // product_curation_prefill key at all must still be accepted and touch nothing.
  const cleanBeforeRa5 = digest(readCuration(FIXTURE.clean.id));
  const ra5 = await postDump({ run_id: "ebatt493-ra5" }, "RA-5 absent key");
  const cleanAfterRa5 = digest(readCuration(FIXTURE.clean.id));
  check(
    "RA-5 a dump omitting product_curation_prefill returns 2xx, reports 0 written and [] skipped, and changes no curation row",
    ra5.status >= 200 &&
      ra5.status < 300 &&
      receipt(ra5.body)?.written === 0 &&
      Array.isArray(receipt(ra5.body)?.skipped) &&
      (receipt(ra5.body)?.skipped as unknown[]).length === 0 &&
      cleanAfterRa5 === cleanBeforeRa5,
    `${slice(ra5)}; before=${cleanBeforeRa5}; after=${cleanAfterRa5}`,
  );

  // RA-6 — the three 400 legs. Each is read-back-confirmed to have written nothing:
  // a rejected dump that had already written half its entries would be the worse bug.
  const beforeRa6 = digest(readCuration(FIXTURE.clean.id));

  const ra6a = await postDump(
    dumpFor("ebatt493-ra6a", FIXTURE.clean.id, {
      cell_count: 6,
      // A reviewer-owned column. .strict() on the ENTRY must reject it at the wire —
      // this is the safety property asserted on the live runtime, not just in vitest.
      chemistry_confirmed: 1,
    }),
    "RA-6a reviewer column",
  );
  const ra6b = await postDump(
    {
      run_id: "ebatt493-ra6b",
      product_curation_prefill: [
        { atlas_product_id: FIXTURE.clean.id, cell_count: 6 },
        { atlas_product_id: FIXTURE.clean.id, cell_count: 4 },
      ],
    },
    "RA-6b duplicate id",
  );
  const ra6c = await postDump(
    {
      run_id: "ebatt493-ra6c",
      product_curation_prefill: [{ atlas_product_id: FIXTURE.clean.id }],
    },
    "RA-6c id-only entry",
  );
  const afterRa6 = digest(readCuration(FIXTURE.clean.id));
  check(
    "RA-6 an entry carrying a reviewer column, a dump repeating one atlas_product_id, and an id-only entry each return 400 and write nothing (D1 read-back confirms)",
    ra6a.status === 400 &&
      ra6b.status === 400 &&
      ra6c.status === 400 &&
      afterRa6 === beforeRa6,
    `a=${slice(ra6a)}; b=${slice(ra6b)}; c=${slice(ra6c)}; before=${beforeRa6}; after=${afterRa6}`,
  );

  // RA-7 — the HMAC boundary still holds for the new key: an unsigned-for-this-secret
  // dump is refused BEFORE the writer, not after a partial write.
  const beforeRa7 = digest(readCuration(FIXTURE.clean.id));
  const ra7 = await postDump(
    dumpFor("ebatt493-ra7", FIXTURE.clean.id, { cell_count: 42 }),
    "RA-7 wrong secret",
    `${SECRET}-wrong`,
  );
  const afterRa7 = digest(readCuration(FIXTURE.clean.id));
  check(
    "RA-7 a prefill signed with the wrong secret returns 401 and writes no curation row (D1 read-back confirms)",
    ra7.status === 401 && afterRa7 === beforeRa7,
    `${slice(ra7)}; before=${beforeRa7}; after=${afterRa7}`,
  );

  if (failures.length > 0) {
    console.error(
      `\n[§8.A] FAILED — ${failures.length} leg(s):\n${failures.map((f) => `  - ${f}`).join("\n")}`,
    );
    process.exit(1);
  }
  console.log("\n[§8.A] PASSED — all EBATT-493 runtime acceptance legs green.");
}

main().catch((err: unknown) => {
  // A transport error (preview unreachable, wrangler missing) is a FAILURE, never a
  // skip: an exit 0 here would report a gate that asserted nothing.
  console.error(
    `[§8.A] FAILED — ${err instanceof Error ? err.stack : String(err)}`,
  );
  process.exit(1);
});
