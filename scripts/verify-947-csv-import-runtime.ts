/**
 * Runtime acceptance for ebatt-ai/ebatt#947 — "Import successful (0 records
 * processed)", in green, for a 36-row discharge CSV that landed nothing.
 *
 * Browser-free, same-origin, against a REAL Workers runtime (workerd + local
 * D1). Green vitest is not evidence here: every layer of #947 passed its mocks.
 *
 * Asserts, in order:
 *   RA-1  unauthenticated POST gates (401) rather than 500 — the route is alive.
 *   RA-2  the 36-row discharge CSV, whose model_name field is QUOTED and
 *       pipe-bearing, imports 36 rows via ?type=discharge_rates.
 *   RA-3  the curve is then readable — GET /api/v1/batteries/{id} returns the
 *       four EODV series, i.e. /batteries/{id} stops saying "No discharge rate
 *       data available". (DoD #1)
 *   RA-4..RA-7  THE #947 REPRO: the SAME file posted as ?type=batteries returns 422,
 *       not 200/success, names "0 of 36", carries the per-row reasons, and
 *       tells the operator it looks like a discharge CSV. (DoD #2)
 *   RA-8  a discharge CSV naming an unknown model returns 422 with a per-row
 *       reason that names the tenant, and writes nothing.
 *
 * Prerequisites:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-947-csv-import-e2e.ts
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-947-csv-import-runtime.ts
 *
 * Exits non-zero on the first failed assertion set, printing status + body.
 */
import { FIXTURE } from "./seed-947-csv-import-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const IMPORT_PATH = "/api/v1/batteries/import";
const COOKIE = `ebatt_session=${FIXTURE.adminSessionId}`;

/**
 * Legs are named `RA-<n>` on purpose: scripts/ra-floor-guard.sh counts only
 * `PASS  RA-<n>` lines, so a probe naming them anything else contributes zero to
 * the floor and could be deleted again without any job noticing (#876).
 */

/**
 * The owner's real file, inlined so the probe needs no fixture on disk: four
 * EODVs x nine durations = 36 rows, delivered Ah rising with duration (so
 * DR-SYN-001 reads "measured") and every EODV inside the VRLA 1.60-2.00 window.
 * The model_name field is QUOTED — that is the shape #947 was blamed on.
 */
const DURATIONS = [60, 120, 180, 240, 300, 360, 420, 480, 600] as const;
const AMPS: Record<string, readonly number[]> = {
  "1.75": [65.0, 36.4, 25.6, 19.9, 16.3, 13.8, 12.0, 10.6, 8.7],
  "1.80": [63.4, 35.7, 25.2, 19.5, 16.0, 13.6, 11.8, 10.5, 8.6],
  "1.85": [60.4, 34.2, 24.2, 18.8, 15.4, 13.1, 11.4, 10.2, 8.3],
  "1.90": [55.0, 31.4, 22.3, 17.4, 14.3, 12.2, 10.6, 9.5, 7.8],
};

function dischargeCsv(model: string): string {
  const lines = ["model_name,end_voltage_vpc,duration_minutes,amps"];
  for (const evpc of Object.keys(AMPS)) {
    DURATIONS.forEach((d, i) => {
      lines.push(`"${model}",${evpc},${d},${AMPS[evpc][i]}`);
    });
  }
  return lines.join("\n") + "\n";
}

const CSV = dischargeCsv(FIXTURE.modelName);
const EXPECTED_ROWS = DURATIONS.length * Object.keys(AMPS).length; // 36

async function post(
  type: string,
  csv: string,
  cookie?: string,
): Promise<{ status: number; body: any; text: string }> {
  const headers: Record<string, string> = { "content-type": "text/csv" };
  if (cookie) headers.cookie = cookie;
  const res = await probeFetch(
    `${BASE_URL}${IMPORT_PATH}?type=${type}`,
    { method: "POST", headers, body: csv },
    { label: `#947 import ?type=${type}` },
  );
  let parsed: any = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* non-JSON body is fine for assertions */
  }
  return { status: res.status, body: parsed, text: res.text };
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function main(): Promise<void> {
  console.log(`[#947] CSV-import runtime acceptance against ${BASE_URL}`);

  // RA-1 — the route is alive and gates, rather than 500/503.
  const unauth = await post("discharge_rates", CSV);
  check(
    "RA-1 unauthenticated import gates (401)",
    unauth.status === 401,
    `got ${unauth.status}: ${unauth.text.slice(0, 200)}`,
  );

  // RA-2 — the quoted, pipe-bearing model name imports all 36 rows.
  const ok = await post("discharge_rates", CSV, COOKIE);
  check(
    `RA-2 discharge import writes ${EXPECTED_ROWS} rows`,
    ok.status === 200 &&
      ok.body?.success === true &&
      ok.body?.result?.imported === EXPECTED_ROWS,
    `got ${ok.status} imported=${ok.body?.result?.imported} errors=${JSON.stringify(
      ok.body?.result?.errors ?? ok.body?.error,
    ).slice(0, 300)}`,
  );

  // RA-3 — the curve is readable afterwards (DoD #1).
  // Resolve the fixture by its unique manufacturer, not by a free-text term:
  // batteryListQuerySchema has no `search` field, so `?search=` is stripped and
  // the list returns default page 1 (limit 50, model_name ASC). Once migration
  // 0129 added 160 NiCd rows, the lowercase fixture sorted past row 50 and RA-3
  // could not resolve it. `manufacturer` is an exact match (`m.name = ?`) and
  // `Hoppecke E2E` is the seed fixture's own manufacturer, so this is stable
  // regardless of catalogue size.
  const listRes = await probeFetch(
    `${BASE_URL}/api/v1/batteries?manufacturer=${encodeURIComponent(
      FIXTURE.manufacturerName,
    )}&limit=100`,
    { method: "GET", headers: { cookie: COOKIE } },
    { label: "#947 battery lookup" },
  );
  let batteryId: number | undefined;
  try {
    const list = JSON.parse(listRes.text);
    batteryId = list?.result?.batteries?.find(
      (b: { model_name?: string; id?: number }) =>
        b.model_name === FIXTURE.modelName,
    )?.id;
  } catch {
    /* reported by the check below */
  }

  if (batteryId === undefined) {
    check(
      "RA-3 discharge curve is readable",
      false,
      `could not resolve the battery id: ${listRes.status} ${listRes.text.slice(0, 200)}`,
    );
  } else {
    const detail = await probeFetch(
      `${BASE_URL}/api/v1/batteries/${batteryId}`,
      { method: "GET", headers: { cookie: COOKIE } },
      { label: "#947 battery detail" },
    );
    let rates: Record<string, unknown> = {};
    try {
      rates = JSON.parse(detail.text)?.result?.discharge_rates ?? {};
    } catch {
      /* reported by the check below */
    }
    check(
      "RA-3 discharge curve is readable (4 EODV series)",
      Object.keys(rates).length === Object.keys(AMPS).length,
      `battery ${batteryId} returned ${Object.keys(rates).length} EODV series: ${detail.text.slice(0, 300)}`,
    );
  }

  // RA-4..RA-7 — THE REPRO. Same file, wrong type: must NOT be styled as success.
  const wrongType = await post("batteries", CSV, COOKIE);
  const msg = String(wrongType.body?.error?.message ?? "");
  check(
    "RA-4 wrong-type import returns 422, not success",
    wrongType.status === 422 && wrongType.body?.success === false,
    `got ${wrongType.status} success=${wrongType.body?.success}: ${wrongType.text.slice(0, 300)}`,
  );
  check(
    "RA-5 wrong-type import states 0 of 36 and names the reason",
    msg.includes(`0 of ${EXPECTED_ROWS}`) &&
      msg.includes("Missing required headers"),
    `message was: ${msg}`,
  );
  check(
    "RA-6 wrong-type import tells the operator it is a discharge CSV",
    msg.toLowerCase().includes("discharge-rates format"),
    `message was: ${msg}`,
  );
  check(
    "RA-7 the per-row reasons reach the operator",
    Array.isArray(wrongType.body?.error?.details?.result?.errors) &&
      wrongType.body.error.details.result.errors.length > 0,
    `details were: ${JSON.stringify(wrongType.body?.error?.details ?? null).slice(0, 300)}`,
  );

  // RA-8 — an unknown model fails loudly, and names the tenant.
  const unknown = await post("discharge_rates", dischargeCsv("NO-SUCH-MODEL-947"), COOKIE);
  const rowErrors: Array<{ message?: string }> =
    unknown.body?.error?.details?.result?.errors ?? [];
  check(
    "RA-8 unknown model returns 422 with per-row reasons naming the tenant",
    unknown.status === 422 &&
      rowErrors.length > 0 &&
      rowErrors.some(
        (e) =>
          String(e.message).includes("not found") &&
          String(e.message).includes(FIXTURE.tenantId),
      ),
    `got ${unknown.status}: ${unknown.text.slice(0, 300)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[#947] ${failures.length} assertion(s) FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[#947] all runtime assertions passed.");
}

main().catch((err) => {
  console.error("[#947] probe threw:", err);
  process.exit(1);
});
