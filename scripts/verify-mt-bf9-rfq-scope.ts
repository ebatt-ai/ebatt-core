/**
 * EBATT-646 §8.A Runtime Acceptance (mt-bf BF-9): a submitted RFQ writes RFQ
 * rows for exactly the vendors its match preview listed, vendor-type scope
 * included.
 *
 * Browser-free. Runs against a real Workers preview (`npm run preview`,
 * BASE_URL defaults to http://localhost:8788) whose local D1 is migrated and
 * holds the shared fixture user:
 *
 *   npm run verify -- mt-bf9-rfq-scope
 *
 * Seeds, through the shared local-D1 handle (`scripts/lib/local-d1-sqlite.ts`
 * `runSqlite`), its own three manufacturers only (964601 battery, 964602
 * dc_system, 964603 both) with identical active profiles. They differ only in
 * `manufacturers.vendor_type`, so every non-scope filter admits all three: if
 * submit dropped the scope filter, an out-of-scope vendor would be written and
 * the leg would fail. The fixture is deleted before seeding and again in a
 * `finally`, in FK order, so it never enters another leg's candidate set.
 *
 * Legs (each prints `PASS  RA-646x` / `FAIL  RA-646x`; exit 1 on any FAIL):
 *   RA-646a  POST /api/v1/quotes (dcsc_configurator) → 201; POST …/match → 2xx;
 *            the preview ids include 964602 and 964603 and exclude 964601.
 *   RA-646b  POST …/submit → 2xx. The D1 set of quote_request_manufacturers
 *            rows equals the RA-646a preview id set; manufacturersMatched
 *            equals that row count; it contains 964602/964603, not 964601, and
 *            every written vendor is dc_system or both.
 *   RA-646c  the same three requests with sourceType ieee485_calculator: preview
 *            set equals the written set; it contains 964601/964603, not 964602, and
 *            every written vendor is battery or both.
 *
 * Expected on unfixed code: RA-646b and RA-646c FAIL (submit writes the
 * out-of-scope vendor too). After the fix all three pass.
 *
 * What this does NOT prove: that a vendor receives the email. Submit now emails
 * the RFQ's recipients; delivery in production is not observed here. Production
 * has no dc_system vendor today, so the exclusion is proven against the seeded
 * local D1, not production rows.
 *
 * Session: `ebatt_session=` + E2E_SESSION_COOKIE when non-blank, else
 * FIXTURE.sessionId (the shared seed's user). The owning user id is resolved
 * from user_sessions so cleanup is correct for whichever session is used. A
 * missing session is a FAIL for every leg (#785) — this probe never self-skips.
 */
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { DCSC_RFQ_SOURCE, IEEE485_RFQ_SOURCE } from "./lib/rfq-premises";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const COOKIE_NAME = SESSION_CONFIG.COOKIE_NAME;
const SESSION = (process.env.E2E_SESSION_COOKIE ?? "").trim() || FIXTURE.sessionId;
const COOKIE = `${COOKIE_NAME}=${SESSION}`;

const HTTP_CREATED = 201;
const HTTP_TOO_MANY = 429;
const HTTP_SERVER_ERROR = 500;
/** Upper bound on one 429 wait; the create/submit routes' window is 60 s. */
const MAX_RETRY_AFTER_S = 61;
const MS_PER_S = 1000;
const DETAIL_MAX_CHARS = 300;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;

const FIXTURE_MANUFACTURERS = [964601, 964602, 964603] as const;
const BATTERY_ID = 964601;
const DC_SYSTEM_ID = 964602;
const BOTH_ID = 964603;

const DCSC_BODY = {
  title: "RA-646 dcsc",
  sourceType: "dcsc_configurator",
  chemistry: "LiFePO4",
  systemVoltage: 48,
  minCapacityAh: 200,
  quantity: 1,
  deliveryRegion: "asia_pacific",
  sourceDataJson: JSON.stringify(DCSC_RFQ_SOURCE),
} as const;
const IEEE485_BODY = {
  ...DCSC_BODY,
  title: "RA-646 ieee485",
  sourceType: "ieee485_calculator",
  // After the spread: the IEEE 485 create must not send the DCSC payload.
  sourceDataJson: JSON.stringify(IEEE485_RFQ_SOURCE),
} as const;

type Check = [label: string, ok: boolean, detail?: string];

let failures = 0;

/** One `PASS  RA-646x` / `FAIL  RA-646x` line per leg, plus a line per check. */
async function leg(
  name: string,
  title: string,
  run: () => Promise<Check[]>,
): Promise<void> {
  const checks = await run().catch(
    (e: unknown): Check[] => [
      [
        "leg ran",
        false,
        e instanceof Error ? e.message.split("\n")[0] : String(e),
      ],
    ],
  );
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) {
    console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
  }
}

function lit(value: string): string {
  if (!SQL_SAFE.test(value)) {
    throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  }
  return `'${value}'`;
}

function assertUuid(value: string): string {
  if (!UUID_RE.test(value)) {
    throw new Error(`refusing to interpolate a non-UUID quote id: ${JSON.stringify(value)}`);
  }
  return value;
}

const clip = (value: unknown): string => {
  const s = typeof value === "string" ? value : JSON.stringify(value);
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};

interface ApiResponse {
  status: number;
  text: string;
  json: Record<string, unknown> | null;
  requestId: string;
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null; // non-JSON: the failing leg reports the raw body
  }
}

/**
 * One same-origin request as the fixture user. Mutating requests are never
 * retried (probeFetch retries 0); a first 429 waits Retry-After (≤61 s) and
 * resends once, as the mt-bf4 probe does.
 */
async function call(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<ApiResponse> {
  const method = init.method ?? "GET";
  const payload = init.body === undefined ? undefined : JSON.stringify(init.body);
  for (let attempt = 0; ; attempt += 1) {
    const res = await probeFetch(
      `${BASE_URL}${path}`,
      {
        method,
        redirect: "manual",
        headers: {
          cookie: COOKIE,
          "user-agent": "ebatt-ra-646-probe",
          ...(payload === undefined ? {} : { "content-type": "application/json" }),
        },
        body: payload,
      },
      { timeoutMs: TIMEOUT_MS, retries: 0, label: `EBATT-646 ${method} ${path}` },
    );
    if (res.status === HTTP_TOO_MANY && attempt === 0) {
      const wait = Math.min(
        Number(res.headers.get("retry-after")) || MAX_RETRY_AFTER_S,
        MAX_RETRY_AFTER_S,
      );
      console.log(
        `  [EBATT-646 ${method} ${path}] 429 from the velocity cap; waiting ${wait} s, then one more send`,
      );
      await new Promise((resolve) => setTimeout(resolve, wait * MS_PER_S));
      continue;
    }
    return {
      status: res.status,
      text: res.text,
      json: parseJson(res.text),
      requestId: res.headers.get("x-request-id") ?? "(none)",
    };
  }
}

function createdQuoteId(res: ApiResponse): string | null {
  const result = res.json?.result as { id?: string } | undefined;
  return typeof result?.id === "string" ? result.id : null;
}

function previewIds(res: ApiResponse): number[] {
  const result = res.json?.result as
    | { matches?: { manufacturerId?: number }[] }
    | undefined;
  return (result?.matches ?? [])
    .map((match) => Number(match.manufacturerId))
    .sort((a, b) => a - b);
}

function matchedCount(res: ApiResponse): number | null {
  const result = res.json?.result as
    | { manufacturersMatched?: number }
    | undefined;
  return typeof result?.manufacturersMatched === "number"
    ? result.manufacturersMatched
    : null;
}

interface MatchedRow {
  manufacturerId: number;
  vendorType: string;
}

/** The junction rows a submit wrote, joined to the vendor's type. */
function matchedRows(quoteId: string): MatchedRow[] {
  return runSqlite(
    `SELECT q.manufacturer_id AS manufacturer_id, m.vendor_type AS vendor_type
FROM quote_request_manufacturers q
JOIN manufacturers m ON m.id = q.manufacturer_id
WHERE q.quote_request_id = ${lit(assertUuid(quoteId))}`,
  ).map((row) => ({
    manufacturerId: Number(row.manufacturer_id),
    vendorType: String(row.vendor_type),
  }));
}

const sortedIds = (ids: number[]): number[] => [...ids].sort((a, b) => a - b);
const sameSet = (a: number[], b: number[]): boolean =>
  JSON.stringify(sortedIds(a)) === JSON.stringify(sortedIds(b));
const fmt = (ids: number[]): string => `[${sortedIds(ids).join(",")}]`;

function cleanup(userId: string): void {
  const uid = lit(userId);
  runSqlite(`DELETE FROM quote_request_manufacturers
WHERE manufacturer_id IN (${FIXTURE_MANUFACTURERS.join(",")})
   OR quote_request_id IN (SELECT id FROM quote_requests WHERE user_id = ${uid} AND title LIKE 'RA-646 %');
DELETE FROM quote_requests WHERE user_id = ${uid} AND title LIKE 'RA-646 %';
DELETE FROM manufacturer_profiles WHERE manufacturer_id IN (${FIXTURE_MANUFACTURERS.join(",")});
DELETE FROM manufacturers WHERE id IN (${FIXTURE_MANUFACTURERS.join(",")}) OR name LIKE 'RA-646 %';`);
}

function seed(userId: string): void {
  cleanup(userId);
  runSqlite(`INSERT INTO manufacturers (id, name, country, vendor_type) VALUES
  (${BATTERY_ID}, 'RA-646 battery vendor', 'XX', 'battery'),
  (${DC_SYSTEM_ID}, 'RA-646 dc_system vendor', 'XX', 'dc_system'),
  (${BOTH_ID}, 'RA-646 both vendor', 'XX', 'both');
INSERT INTO manufacturer_profiles
  (manufacturer_id, regions_served, chemistries_offered, accepts_rfq,
   min_capacity_ah, max_capacity_ah, voltage_ranges, profile_status)
VALUES
  (${BATTERY_ID}, '["asia_pacific"]', '["LiFePO4"]', 1, 10, 5000, '[48]', 'active'),
  (${DC_SYSTEM_ID}, '["asia_pacific"]', '["LiFePO4"]', 1, 10, 5000, '[48]', 'active'),
  (${BOTH_ID}, '["asia_pacific"]', '["LiFePO4"]', 1, 10, 5000, '[48]', 'active');`);
}

interface RunState {
  quoteId?: string;
  preview: number[];
}

const state: { a: RunState; c: RunState } = {
  a: { preview: [] },
  c: { preview: [] },
};

/** Create + preview for one source type; returns the id and preview set. */
async function createAndPreview(
  body: typeof DCSC_BODY | typeof IEEE485_BODY,
  checks: Check[],
): Promise<RunState> {
  const created = await call("/api/v1/quotes", { method: "POST", body });
  const id = createdQuoteId(created);
  checks.push([
    `create ${body.sourceType} → 201 with a quote id`,
    created.status === HTTP_CREATED && Boolean(id),
    `status ${created.status}, x-request-id ${created.requestId}` +
      (created.status === HTTP_CREATED ? "" : `, body ${clip(created.text)}`),
  ]);
  if (!id) return { preview: [] };

  assertUuid(id);
  const match = await call(`/api/v1/quotes/${id}/match`, { method: "POST" });
  const ids = previewIds(match);
  checks.push([
    "match preview → 2xx (not 500)",
    match.status >= 200 && match.status < 300 && match.status !== HTTP_SERVER_ERROR,
    `status ${match.status}, x-request-id ${match.requestId}` +
      (match.status >= 200 && match.status < 300 ? "" : `, body ${clip(match.text)}`),
  ]);
  return { quoteId: id, preview: ids };
}

async function legA(): Promise<Check[]> {
  const checks: Check[] = [];
  const run = await createAndPreview(DCSC_BODY, checks);
  state.a = run;
  checks.push([
    `preview includes ${DC_SYSTEM_ID} and ${BOTH_ID}, excludes ${BATTERY_ID}`,
    run.preview.includes(DC_SYSTEM_ID) &&
      run.preview.includes(BOTH_ID) &&
      !run.preview.includes(BATTERY_ID),
    `preview ids=${fmt(run.preview)}`,
  ]);
  return checks;
}

async function legB(): Promise<Check[]> {
  const run = state.a;
  if (!run.quoteId) {
    return [["prerequisite", false, "RA-646a produced no quote id"]];
  }
  const checks: Check[] = [];
  const submitted = await call(`/api/v1/quotes/${run.quoteId}/submit`, {
    method: "POST",
  });
  const matched = matchedCount(submitted);
  checks.push([
    "submit → 2xx",
    submitted.status >= 200 && submitted.status < 300,
    `status ${submitted.status}, x-request-id ${submitted.requestId}` +
      (submitted.status >= 200 && submitted.status < 300
        ? ""
        : `, body ${clip(submitted.text)}`),
  ]);

  const rows = matchedRows(run.quoteId);
  const written = rows.map((row) => row.manufacturerId);
  checks.push([
    "D1 rows equal the RA-646a preview set",
    sameSet(written, run.preview),
    `written=${fmt(written)} preview=${fmt(run.preview)}`,
  ]);
  checks.push([
    "manufacturersMatched equals the row count",
    matched !== null && matched === written.length,
    `manufacturersMatched=${String(matched)} rows=${written.length}`,
  ]);
  checks.push([
    `rows contain ${DC_SYSTEM_ID} and ${BOTH_ID}, not ${BATTERY_ID}`,
    written.includes(DC_SYSTEM_ID) &&
      written.includes(BOTH_ID) &&
      !written.includes(BATTERY_ID),
    `written=${fmt(written)}`,
  ]);
  const badTypes = rows
    .filter((row) => row.vendorType !== "dc_system" && row.vendorType !== "both")
    .map((row) => `${row.manufacturerId}:${row.vendorType}`);
  checks.push([
    "every written vendor is dc_system or both",
    badTypes.length === 0,
    badTypes.length === 0
      ? `types=[${rows.map((row) => row.vendorType).join(",")}]`
      : `out of scope: [${badTypes.join(",")}]`,
  ]);
  return checks;
}

async function legC(): Promise<Check[]> {
  const checks: Check[] = [];
  const run = await createAndPreview(IEEE485_BODY, checks);
  state.c = run;
  if (!run.quoteId) {
    checks.push(["prerequisite", false, "RA-646c produced no quote id"]);
    return checks;
  }

  const submitted = await call(`/api/v1/quotes/${run.quoteId}/submit`, {
    method: "POST",
  });
  const matched = matchedCount(submitted);
  const rows = matchedRows(run.quoteId);
  const written = rows.map((row) => row.manufacturerId);

  checks.push([
    "submit → 2xx",
    submitted.status >= 200 && submitted.status < 300,
    `status ${submitted.status}, x-request-id ${submitted.requestId}` +
      (submitted.status >= 200 && submitted.status < 300
        ? ""
        : `, body ${clip(submitted.text)}`),
  ]);
  checks.push([
    "preview set equals the written set",
    sameSet(written, run.preview),
    `written=${fmt(written)} preview=${fmt(run.preview)}`,
  ]);
  checks.push([
    "manufacturersMatched equals the row count",
    matched !== null && matched === written.length,
    `manufacturersMatched=${String(matched)} rows=${written.length}`,
  ]);
  checks.push([
    `rows contain ${BATTERY_ID} and ${BOTH_ID}, not ${DC_SYSTEM_ID}`,
    written.includes(BATTERY_ID) &&
      written.includes(BOTH_ID) &&
      !written.includes(DC_SYSTEM_ID),
    `written=${fmt(written)}`,
  ]);
  const badTypes = rows
    .filter((row) => row.vendorType !== "battery" && row.vendorType !== "both")
    .map((row) => `${row.manufacturerId}:${row.vendorType}`);
  checks.push([
    "every written vendor is battery or both",
    badTypes.length === 0,
    badTypes.length === 0
      ? `types=[${rows.map((row) => row.vendorType).join(",")}]`
      : `out of scope: [${badTypes.join(",")}]`,
  ]);
  return checks;
}

const LEGS: [name: string, title: string][] = [
  ["RA-646a", "DCSC preview lists only dc_system/both vendors"],
  ["RA-646b", "DCSC submit writes RFQ rows for exactly the preview set"],
  ["RA-646c", "IEEE 485 preview and submit use the battery scope"],
];

function failAll(reason: string): never {
  for (const [name, title] of LEGS) {
    console.log(`FAIL  ${name} — ${title} (${reason})`);
  }
  process.exit(1);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-646 RFQ preview/submit scope parity against ${BASE_URL}`);

  let userId: string | null = null;
  try {
    const rows = runSqlite(
      `SELECT user_id FROM user_sessions WHERE id = ${lit(SESSION)}`,
    );
    userId = rows.length > 0 ? String(rows[0].user_id) : null;
  } catch (err) {
    failAll(
      `session lookup failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!userId) failAll("fixture session missing");

  try {
    seed(userId);
  } catch (err) {
    failAll(
      `fixture seed failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  console.log(
    `[§8.A] seeded manufacturers ${FIXTURE_MANUFACTURERS.join(", ")} for user ${userId}`,
  );

  try {
    await leg("RA-646a", LEGS[0][1], legA);
    await leg("RA-646b", LEGS[1][1], legB);
    await leg("RA-646c", LEGS[2][1], legC);
  } finally {
    try {
      cleanup(userId);
    } catch (err) {
      console.error(
        `[§8.A] EBATT-646 cleanup failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  console.log(
    failures > 0
      ? `\n[§8.A] ${failures} EBATT-646 leg(s) failed.`
      : "\n[§8.A] all EBATT-646 runtime acceptance legs passed.",
  );
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error(
    `[§8.A] EBATT-646 probe crashed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
  );
  process.exit(1);
});
