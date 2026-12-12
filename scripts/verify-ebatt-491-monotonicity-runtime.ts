/**
 * §8.A Runtime Acceptance for EBATT-491 — DR-MON-001 / DR-MON-002 are enforcing
 * on BOTH ingest paths, and a rejected model's stored curve survives.
 *
 * Browser-free, same-origin, against a REAL Workers runtime (workerd + local
 * D1). Green vitest is not evidence for the load-bearing leg here: RA-4 turns on
 * statement ORDER inside importDischargeRates against a real database, and a
 * mocked D1 cannot distinguish "the DELETE never ran" from "the DELETE ran and
 * the mock forgot".
 *
 * Asserts, in order:
 *   RA-1  unauthenticated POST /api/v1/batteries/import gates (401), not 500.
 *   RA-2  a CLEAN single-column CSV imports for the seeded model. Establishes
 *         the stored curve AND falsifies RA-3 — a probe that could only observe
 *         rejection would pass RA-3 vacuously.
 *   RA-3  the OPzS-shaped CSV (a 1.67 column duplicating 1.75 across 4 shared
 *         durations) is REFUSED, and the body names DR-MON-002.
 *   RA-4  after RA-3, GET /api/v1/batteries/{id} still returns the RA-2 curve
 *         UNCHANGED — proving the `continue` at import-engine.ts:422 still
 *         precedes deleteBatteryDischargeRates on a real runtime. THE LOAD-
 *         BEARING LEG: every other leg could pass with a mocked D1.
 *   RA-5  a LEGITIMATE 1.67 column (Hoppecke-shaped: four distinct columns,
 *         amps rising as end voltage falls) imports cleanly. AC5(a) at runtime,
 *         and the falsifier for RA-3 — a rule keyed on the VALUE 1.67 rather
 *         than on structure would reject this and fail here.
 *   RA-6  PUT /api/v1/admin/atlas/products/{id}/discharge-rates with a
 *         non-monotonic payload returns 400 naming DR-MON-001, and a subsequent
 *         GET shows the curated rows unchanged. Curated-path parity (Sprint 2's
 *         production change) on the real runtime.
 *
 * Leg labels are `RA-<n>` on purpose: scripts/ra-floor-guard.sh counts only
 * `PASS  RA-<n>` lines (two spaces), so a probe naming them anything else
 * contributes zero to the floor and could be deleted without any job noticing
 * (#876, #945).
 *
 * Prerequisites:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-ebatt-491-monotonicity-e2e.ts
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-491-monotonicity-runtime.ts
 *
 * RESTART THE PREVIEW BETWEEN RUNS. The import route rate-limits 5 POSTs per
 * hour per userId from an in-memory Map (batteries/import/route.ts:69-88), and
 * this probe spends 3 of them (RA-2, RA-3, RA-5) on the one seeded super_admin.
 * A second run against a still-running preview therefore hits 429 on RA-5 and
 * reports a rate-limit failure that has nothing to do with monotonicity.
 * Re-seeding does NOT clear the counter — it lives in the worker process, not
 * in D1.
 *
 * Exits non-zero if any assertion fails, printing status + body.
 */
import { FIXTURE } from "./seed-ebatt-491-monotonicity-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const IMPORT_PATH = "/api/v1/batteries/import";
const COOKIE = `ebatt_session=${FIXTURE.superAdminSessionId}`;

interface Rate {
  endVoltageVpc: number;
  durationMinutes: number;
  amps: number;
}

/**
 * The clean baseline: one 1.75 V/cell column, strictly descending. Delivered Ah
 * climbs 50 -> 80 across the four durations, so DR-SYN-001 reads it as measured
 * and cannot be the reason any later leg is refused.
 */
const CLEAN: readonly Rate[] = [
  { endVoltageVpc: 1.75, durationMinutes: 30, amps: 100 },
  { endVoltageVpc: 1.75, durationMinutes: 60, amps: 60 },
  { endVoltageVpc: 1.75, durationMinutes: 120, amps: 35 },
  { endVoltageVpc: 1.75, durationMinutes: 240, amps: 20 },
];

/**
 * The measured EverExceed OPzS defect: the 1.67 column is the 1.75 column copied
 * verbatim. Four shared durations, over MIN_SHARED_DURATIONS_FOR_DUPLICATE (3),
 * so DR-MON-002 sub-check B fires. Each column is individually descending, so
 * DR-MON-001 stays silent and the signal is unambiguous.
 */
const DEFECTIVE_OPZS: readonly Rate[] = [
  ...CLEAN,
  ...CLEAN.map((r) => ({ ...r, endVoltageVpc: 1.67 })),
];

/**
 * Hoppecke-shaped: four DISTINCT columns, amps rising as end voltage falls, each
 * column descending with duration. Includes a genuine 1.67 column — the point of
 * AC5. No two columns agree on any duration, so sub-check B has nothing to key
 * on, and 1.67 sits inside the VRLA [1.60, 2.00] EODV window.
 */
const LEGITIMATE_167: readonly Rate[] = [
  { endVoltageVpc: 1.8, durationMinutes: 30, amps: 95 },
  { endVoltageVpc: 1.8, durationMinutes: 60, amps: 57 },
  { endVoltageVpc: 1.8, durationMinutes: 120, amps: 33 },
  { endVoltageVpc: 1.8, durationMinutes: 240, amps: 19 },
  { endVoltageVpc: 1.75, durationMinutes: 30, amps: 100 },
  { endVoltageVpc: 1.75, durationMinutes: 60, amps: 60 },
  { endVoltageVpc: 1.75, durationMinutes: 120, amps: 35 },
  { endVoltageVpc: 1.75, durationMinutes: 240, amps: 20 },
  { endVoltageVpc: 1.7, durationMinutes: 30, amps: 104 },
  { endVoltageVpc: 1.7, durationMinutes: 60, amps: 62.5 },
  { endVoltageVpc: 1.7, durationMinutes: 120, amps: 36.5 },
  { endVoltageVpc: 1.7, durationMinutes: 240, amps: 20.9 },
  { endVoltageVpc: 1.67, durationMinutes: 30, amps: 107 },
  { endVoltageVpc: 1.67, durationMinutes: 60, amps: 64.5 },
  { endVoltageVpc: 1.67, durationMinutes: 120, amps: 37.7 },
  { endVoltageVpc: 1.67, durationMinutes: 240, amps: 21.6 },
];

/**
 * RA-6's curated payload: 240 min draws MORE amps (60) than 120 min (55), which
 * is impossible on the duration axis. Delivered Ah climbs 100 -> 240, nowhere
 * near constant, so DR-SYN-001 — which runs FIRST in checkCuratedRates — cannot
 * be the gate that answers, and a DR-MON-001 message is the only correct verdict.
 */
const CURATED_NON_MONOTONIC: readonly Rate[] = [
  { endVoltageVpc: 1.75, durationMinutes: 60, amps: 100 },
  { endVoltageVpc: 1.75, durationMinutes: 120, amps: 55 },
  { endVoltageVpc: 1.75, durationMinutes: 240, amps: 60 },
];

function dischargeCsv(model: string, rates: readonly Rate[]): string {
  const lines = ["model_name,end_voltage_vpc,duration_minutes,amps"];
  for (const r of rates) {
    lines.push(`"${model}",${r.endVoltageVpc},${r.durationMinutes},${r.amps}`);
  }
  return lines.join("\n") + "\n";
}

/** The curve RA-4 expects to find intact, in the shape GET /batteries/{id} returns. */
function expectedCurve(rates: readonly Rate[]): Record<string, Record<string, number>> {
  const curve: Record<string, Record<string, number>> = {};
  for (const r of rates) {
    const key = String(r.endVoltageVpc);
    curve[key] = curve[key] ?? {};
    curve[key][String(r.durationMinutes)] = r.amps;
  }
  return curve;
}

interface ProbeJson {
  status: number;
  body: Record<string, any> | null;
  text: string;
}

async function request(
  path: string,
  init: RequestInit,
  label: string,
): Promise<ProbeJson> {
  const res = await probeFetch(`${BASE_URL}${path}`, init, { label });
  let parsed: Record<string, any> | null = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* non-JSON body is fine for assertions */
  }
  return { status: res.status, body: parsed, text: res.text };
}

async function postCsv(csv: string, cookie?: string): Promise<ProbeJson> {
  const headers: Record<string, string> = { "content-type": "text/csv" };
  if (cookie) headers.cookie = cookie;
  return request(
    `${IMPORT_PATH}?type=discharge_rates`,
    { method: "POST", headers, body: csv },
    "EBATT-491 discharge import",
  );
}

/**
 * Every operator-facing string the import route can carry a rule id in: the top
 * level message and the per-row reasons that ride in `details.result.errors`.
 * Searching both means the leg does not turn on which envelope field the route
 * happens to use.
 */
function importMessages(res: ProbeJson): string {
  const rowErrors = res.body?.error?.details?.result?.errors ?? res.body?.result?.errors ?? [];
  return [
    String(res.body?.error?.message ?? ""),
    ...(Array.isArray(rowErrors) ? rowErrors.map((e: { message?: string }) => String(e.message ?? "")) : []),
  ].join(" | ");
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function main(): Promise<void> {
  console.log(`[EBATT-491] monotonicity runtime acceptance against ${BASE_URL}`);

  const CLEAN_CSV = dischargeCsv(FIXTURE.modelName, CLEAN);

  // RA-1 — the route is alive and gates, rather than 500/503.
  const unauth = await postCsv(CLEAN_CSV);
  check(
    "RA-1 unauthenticated discharge import gates (401)",
    unauth.status === 401,
    `got ${unauth.status}: ${unauth.text.slice(0, 200)}`,
  );

  // RA-2 — establish the stored curve through the REAL import route.
  const clean = await postCsv(CLEAN_CSV, COOKIE);
  check(
    `RA-2 clean discharge CSV imports ${CLEAN.length} rows`,
    clean.status === 200 &&
      clean.body?.success === true &&
      clean.body?.result?.imported === CLEAN.length,
    `got ${clean.status} imported=${clean.body?.result?.imported}: ${clean.text.slice(0, 300)}`,
  );

  // RA-3 — the OPzS duplicated column is refused, by name.
  const defective = await postCsv(
    dischargeCsv(FIXTURE.modelName, DEFECTIVE_OPZS),
    COOKIE,
  );
  const defectiveMessages = importMessages(defective);
  check(
    "RA-3 duplicated 1.67 column is refused, naming DR-MON-002",
    defective.status >= 400 &&
      defective.body?.success === false &&
      defectiveMessages.includes("DR-MON-002"),
    `got ${defective.status} success=${defective.body?.success} messages=${defectiveMessages.slice(0, 400)}`,
  );

  // RA-4 — THE LOAD-BEARING LEG. The rejected model's stored curve survives.
  const detail = await request(
    `/api/v1/batteries/${FIXTURE.batteryId}`,
    { method: "GET", headers: { cookie: COOKIE } },
    "EBATT-491 battery detail",
  );
  const storedCurve = detail.body?.result?.discharge_rates ?? null;
  const expected = expectedCurve(CLEAN);
  check(
    "RA-4 rejected import left the stored curve unchanged",
    detail.status === 200 &&
      storedCurve !== null &&
      JSON.stringify(storedCurve) === JSON.stringify(expected),
    `got ${detail.status}; expected ${JSON.stringify(expected)}, stored ${JSON.stringify(storedCurve)}`,
  );

  // RA-5 — AC5(a): a genuine 1.67 column is NOT collateral damage.
  const legitimate = await postCsv(
    dischargeCsv(FIXTURE.modelName, LEGITIMATE_167),
    COOKIE,
  );
  check(
    `RA-5 legitimate 1.67 column imports ${LEGITIMATE_167.length} rows`,
    legitimate.status === 200 &&
      legitimate.body?.success === true &&
      legitimate.body?.result?.imported === LEGITIMATE_167.length,
    `got ${legitimate.status} imported=${legitimate.body?.result?.imported}: ${legitimate.text.slice(0, 300)}`,
  );

  // RA-6 — curated-path parity: the PUT refuses, and writes nothing.
  const curatedPath = `/api/v1/admin/atlas/products/${FIXTURE.atlasProductId}/discharge-rates`;
  const put = await request(
    curatedPath,
    {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: COOKIE },
      body: JSON.stringify({
        rates: CURATED_NON_MONOTONIC.map((r) => ({
          end_voltage_vpc: r.endVoltageVpc,
          duration_minutes: r.durationMinutes,
          amps: r.amps,
        })),
      }),
    },
    "EBATT-491 curated PUT",
  );
  const putMessage = String(put.body?.error?.message ?? put.text);
  const afterPut = await request(
    curatedPath,
    { method: "GET", headers: { cookie: COOKIE } },
    "EBATT-491 curated GET",
  );
  const curatedRows: Array<{
    end_voltage_vpc: number;
    duration_minutes: number;
    amps: number;
  }> = afterPut.body?.result?.rates ?? [];
  const curatedUnchanged =
    curatedRows.length === FIXTURE.curatedRows.length &&
    FIXTURE.curatedRows.every((want) =>
      curatedRows.some(
        (got) =>
          got.end_voltage_vpc === want.endVoltageVpc &&
          got.duration_minutes === want.durationMinutes &&
          got.amps === want.amps,
      ),
    );
  check(
    "RA-6 curated PUT returns 400 naming DR-MON-001 and writes nothing",
    put.status === 400 &&
      putMessage.includes("DR-MON-001") &&
      afterPut.status === 200 &&
      curatedUnchanged,
    `PUT ${put.status} message=${putMessage.slice(0, 250)}; GET ${afterPut.status} rates=${JSON.stringify(curatedRows).slice(0, 250)}`,
  );

  if (failures.length > 0) {
    console.error(
      `\n[EBATT-491] ${failures.length} assertion(s) FAILED: ${failures.join(", ")}`,
    );
    process.exit(1);
  }
  console.log("\n[EBATT-491] all runtime assertions passed.");
}

main().catch((err) => {
  console.error("[EBATT-491] probe threw:", err);
  process.exit(1);
});
