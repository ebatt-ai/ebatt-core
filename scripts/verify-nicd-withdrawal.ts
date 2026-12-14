/**
 * EBATT-992 §8.A Runtime Acceptance — the EverExceed NiCd withdrawal's user-visible surface.
 *
 * Browser-free, same-origin, against a Workers preview whose local D1 is migrated through 0137:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-nicd-withdrawal.ts
 *   (or: npm run verify -- nicd-withdrawal)
 *
 * LOCAL ONLY. `BASE_URL` defaults to http://localhost:8788 and is rejected when it is not loopback
 * before any SQL runs.
 *
 * `seed()` writes only its own `ra992-` buyer user, personal organisation, owner membership and
 * session row, plus the `ra992-` manufacturer, its user and session, two RFQs, their junction rows
 * and one stored response (delete-then-insert, idempotent). It removes exactly those rows
 * child-first in `finally`. It never inserts a catalogue or migration row, so RA-992a is red when
 * migration 0137 has not been applied. `--seed-only` seeds, reads the buyer and manufacturer
 * fixtures back through D1, cleans up and exits without a preview (the CLAUDE.md pre-handoff proof).
 *
 * Legs (Sprint 4 of 4):
 *   RA-992a  the 160 EverExceed NiCd batteries are withdrawn and nothing else moved.
 *   RA-992b  list, search and both exports no longer offer an EverExceed NiCd row.
 *   RA-992c  the by-id read still serves EBL10 with its flag and printed discharge table.
 *   RA-992d  selection and advanced search return no EverExceed NiCd candidate.
 *   RA-992e  the frozen NiCd sizing answer is unchanged (requiredCellCapacity 2629, IEEE Std 1115).
 *   RA-992f  a new response naming a withdrawn EBL10 is refused 409 and writes no row; an active
 *            EverExceed model still returns 201 and writes one.
 *   RA-992g  an old quote still renders its stored EBL10 snapshot byte-identically.
 *
 * Declared deviation from the literal spec §8.A wording (which says "no NiCd row" and "no NiCd
 * candidate"): every leg is scoped to the migration-0137-owned EverExceed corpus. The shared runtime
 * preview also carries another spec's active `EBATT-522 Fixture Co` NiCd fixture rows, so a global
 * chemistry check would red this leg for a withdrawal it does not own. The assertion stays
 * non-vacuous: a regression that reactivates any of the 160 EverExceed NiCd rows still fails it.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { MFR_SESSION_CONFIG } from "../src/lib/manufacturer-auth/session";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const IS_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(?::|\/|$)/.test(BASE_URL);
const MANUFACTURER = "EverExceed";
const NICD_MODEL = "EBL10";
const USER_ID = "ra992-user";
const ORG_ID = "ra992-org";
const SESSION_ID = "ra992-session";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;
const RA992_MFR_ID = 992001;
const RA992_MFR_NAME = "RA992 Probe Manufacturer";
const MFR_USER_ID = "ra992-mfr-user";
const MFR_SESSION_ID = "ra992-mfr-session";
const MFR_COOKIE = `${MFR_SESSION_CONFIG.COOKIE_NAME}=${MFR_SESSION_ID}`;
const RFQ_NEW = "ra992-rfq-new";
const RFQ_OLD = "ra992-rfq-old";
const RESPONSE_OLD = "ra992-resp-old";
const SNAPSHOT_TIMESTAMP = 1700000000;
const FAR_FUTURE_UNIX = 4102444800;
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";
const FIXTURE_PATH = "src/__tests__/calculations/fixtures/ieee485-frozen-lead-acid.json";
const FROZEN_ENTRY_ID = "governing-last-nicad-t25C-m1.15";
const NICD_NOTE = "IEEE Std 1115";
/** The migration-0137-owned corpus: 160 batteries, 7,320 discharge rows and 160 products. */
const WITHDRAWN_BATTERIES = 160;
const WITHDRAWN_DISCHARGE_ROWS = 7320;

const EVEREXCEED = `(SELECT id FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)})`;

type Json = Record<string, unknown>;

const probe = createProbe("EBATT-992");

/** Runs one read on D1's own engine (A5(b): not only `node:sqlite`). */
function d1Rows(sql: string): Json[] {
  const out = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--json", "--command", sql],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  const start = out.indexOf("[");
  const end = out.lastIndexOf("]");
  if (start < 0 || end < start) throw new Error(`wrangler returned no JSON: ${out.slice(0, 300)}`);
  const parsed = JSON.parse(out.slice(start, end + 1)) as Array<{ results?: Json[] }>;
  return parsed.flatMap((entry) => entry.results ?? []);
}

function countWhere(sql: string): number {
  const row = d1Rows(sql)[0];
  return row ? Number(row.n) : 0;
}

/** Child-first, FK-safe: every row this probe writes, and nothing else. */
function deleteOwnFixture(): void {
  runSqlite(
    `DELETE FROM quote_responses WHERE quote_request_id IN (${sqlLit(RFQ_NEW)}, ${sqlLit(RFQ_OLD)});
     DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${sqlLit(RFQ_NEW)}, ${sqlLit(RFQ_OLD)});
     DELETE FROM quote_requests WHERE id IN (${sqlLit(RFQ_NEW)}, ${sqlLit(RFQ_OLD)});
     DELETE FROM manufacturer_sessions WHERE id = ${sqlLit(MFR_SESSION_ID)};
     DELETE FROM manufacturer_users WHERE id = ${sqlLit(MFR_USER_ID)};
     DELETE FROM manufacturers WHERE id = ${RA992_MFR_ID};
     DELETE FROM usage_events WHERE user_id = ${sqlLit(USER_ID)};
     DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
     DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
     DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
     DELETE FROM users WHERE id = ${sqlLit(USER_ID)};`,
  );
}

export function seed(): void {
  deleteOwnFixture();
  // A stale idempotency row from a killed run would turn the withdrawn POST's expected 409 into
  // the idempotency 409, so deleteOwnFixture() above deletes the responses before this insert.
  const ebl10Id = batteryId(NICD_MODEL);
  const snapshotJson = JSON.stringify({
    id: ebl10Id,
    modelName: NICD_MODEL,
    manufacturer: MANUFACTURER,
    chemistry: "NiCd",
    nominalVoltage: 1.2,
    nominalCapacityAh: 10,
    snapshotTimestamp: SNAPSHOT_TIMESTAMP,
  });
  runSqlite(
    `INSERT INTO users
       (id, email, email_verified, email_domain, domain_type, first_name, last_name,
        account_status, tenant_id, role)
     VALUES
       (${sqlLit(USER_ID)}, ${sqlLit("ra992-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
        'RA', '992', 'active', 'ebatt', 'user');
     INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
       (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA992 probe workspace', ${sqlLit(USER_ID)});
     INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
       (${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'signup');
     INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
     VALUES
       (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
        '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});
     INSERT INTO manufacturers (id, name) VALUES
       (${RA992_MFR_ID}, ${sqlLit(RA992_MFR_NAME)});
     INSERT INTO manufacturer_users
       (id, manufacturer_id, email, first_name, last_name, role, email_verified, account_status)
     VALUES
       (${sqlLit(MFR_USER_ID)}, ${RA992_MFR_ID}, ${sqlLit("ra992-mfr@e2e.invalid")},
        'RA', '992', 'admin', 1, 'active');
     INSERT INTO manufacturer_sessions
       (id, manufacturer_user_id, expires_at, last_accessed, is_active)
     VALUES
       (${sqlLit(MFR_SESSION_ID)}, ${sqlLit(MFR_USER_ID)}, ${FAR_FUTURE_UNIX}, unixepoch(), 1);
     INSERT INTO quote_requests
       (id, user_id, org_id, title, source_type, chemistry, system_voltage, quantity, urgency,
        status, response_count)
     VALUES
       (${sqlLit(RFQ_NEW)}, ${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'RA992 new quote',
        'manual', 'NiCd', 1, 1, 'standard', 'sent', 0),
       (${sqlLit(RFQ_OLD)}, ${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'RA992 old quote',
        'manual', 'NiCd', 1, 1, 'standard', 'responses_received', 1);
     INSERT INTO quote_request_manufacturers
       (quote_request_id, manufacturer_id, sent_at, status)
     VALUES
       (${sqlLit(RFQ_NEW)}, ${RA992_MFR_ID}, unixepoch(), 'sent'),
       (${sqlLit(RFQ_OLD)}, ${RA992_MFR_ID}, unixepoch(), 'responded');
     INSERT INTO quote_responses
       (id, quote_request_id, manufacturer_id, manufacturer_user_id, battery_id,
        battery_snapshot_json, offered_model_name, offered_chemistry, offered_capacity_ah,
        offered_voltage, unit_price_amount, unit_price_currency, total_price_amount,
        quantity_offered, lead_time_days, incoterm, origin_country, status, created_at)
     VALUES
       (${sqlLit(RESPONSE_OLD)}, ${sqlLit(RFQ_OLD)}, ${RA992_MFR_ID}, ${sqlLit(MFR_USER_ID)},
        ${ebl10Id > 0 ? ebl10Id : "NULL"}, ${sqlLit(snapshotJson)}, ${sqlLit(NICD_MODEL)}, 'NiCd', 10,
        1.2, 100, 'USD', 100, 1, 30, 'CIF', 'CN', 'submitted', unixepoch());`,
  );
}

export function cleanup(): void {
  deleteOwnFixture();
}

function batteryId(model: string): number {
  const row = d1Rows(
    `SELECT id FROM batteries WHERE manufacturer_id = ${EVEREXCEED} AND model_name = ${sqlLit(model)}`,
  )[0];
  return row ? Number(row.id) : 0;
}

function parseJson(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "undefined").slice(0, 300);
};

async function request(
  method: "GET" | "POST",
  path: string,
  body?: Json,
  cookie: string = COOKIE,
): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method,
      headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-992 ${method} ${path}` },
  );
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** The same request as the manufacturer session (ebatt_mfr_session). */
function mfrRequest(
  method: "GET" | "POST",
  path: string,
  body?: Json,
): Promise<{ status: number; json: Json | null; text: string }> {
  return request(method, path, body, MFR_COOKIE);
}

const resultOf = (json: Json | null): Json => (json?.result ?? {}) as Json;
const batteryOf = (json: Json | null): Json => (resultOf(json).battery ?? {}) as Json;
const ratesOf = (json: Json | null): Json => (resultOf(json).discharge_rates ?? {}) as Json;
const close = (actual: unknown, expected: number): boolean =>
  typeof actual === "number" && Math.abs(actual - expected) < 1e-9;

/**
 * RA-992a: the 160 EverExceed NiCd batteries are withdrawn and nothing else moved. Every count is
 * scoped to the EverExceed NiCd corpus so a fixture battery another runtime leg seeds into the same
 * preview D1 cannot move it.
 */
function legA(): string | null {
  const nicd = countWhere(
    `SELECT COUNT(*) AS n FROM batteries b
      WHERE b.manufacturer_id = ${EVEREXCEED} AND b.chemistry = 'NiCd'`,
  );
  const withdrawn = countWhere(
    `SELECT COUNT(*) AS n FROM batteries b
      WHERE b.manufacturer_id = ${EVEREXCEED} AND b.chemistry = 'NiCd' AND b.deactivated_at IS NOT NULL`,
  );
  const discharge = countWhere(
    `SELECT COUNT(*) AS n FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
      WHERE b.manufacturer_id = ${EVEREXCEED} AND b.chemistry = 'NiCd'`,
  );
  const products = countWhere(
    `SELECT COUNT(*) AS n FROM products p JOIN batteries b
        ON p.spec_table = 'batteries' AND p.spec_id = CAST(b.id AS TEXT)
      WHERE b.manufacturer_id = ${EVEREXCEED} AND b.chemistry = 'NiCd' AND p.id LIKE 'prd_bat_%'`,
  );
  const batteryOffReview = countWhere(
    `SELECT COUNT(*) AS n FROM batteries b
      WHERE b.manufacturer_id = ${EVEREXCEED} AND b.chemistry = 'NiCd' AND b.review_status IS NOT 'unreviewed'`,
  );
  const productOffReview = countWhere(
    `SELECT COUNT(*) AS n FROM products p JOIN batteries b
        ON p.spec_table = 'batteries' AND p.spec_id = CAST(b.id AS TEXT)
      WHERE b.manufacturer_id = ${EVEREXCEED} AND b.chemistry = 'NiCd' AND p.review_status IS NOT 'unreviewed'`,
  );
  const ok =
    nicd === WITHDRAWN_BATTERIES &&
    withdrawn === WITHDRAWN_BATTERIES &&
    discharge === WITHDRAWN_DISCHARGE_ROWS &&
    products === WITHDRAWN_BATTERIES &&
    batteryOffReview === 0 &&
    productOffReview === 0;
  return ok
    ? null
    : `EverExceed NiCd batteries=${nicd} (expected ${WITHDRAWN_BATTERIES}), withdrawn=${withdrawn} ` +
        `(expected ${WITHDRAWN_BATTERIES}), discharge rows=${discharge} (expected ${WITHDRAWN_DISCHARGE_ROWS}), ` +
        `prd_bat_ products=${products} (expected ${WITHDRAWN_BATTERIES}), off-review batteries=${batteryOffReview}, ` +
        `off-review products=${productOffReview}`;
}

const csvLines = (text: string): string[] => text.split("\n").filter((line) => line.length > 0);

/**
 * RA-992b: list, search and both exports no longer offer an EverExceed NiCd row. The export check
 * is scoped to the EverExceed manufacturer (as RA-992a is) so another spec's active NiCd fixture on
 * the shared preview cannot red it; an EverExceed NiCd line is still a blocking failure.
 */
async function legB(): Promise<string | null> {
  const list = await request(
    "GET",
    `/api/v1/batteries?manufacturer=${MANUFACTURER}&chemistry=NiCd&limit=100`,
  );
  const listResult = resultOf(list.json);
  const listed = Array.isArray(listResult.batteries) ? (listResult.batteries as Json[]) : [];
  const total = (listResult.pagination as Json | undefined)?.total;
  if (list.status !== 200 || total !== 0 || listed.length !== 0) {
    return `list status=${list.status}, total=${clip(total)}, rows=${listed.length} — ${clip(list.text)}`;
  }

  const search = await request("POST", "/api/v1/batteries/search", { query: NICD_MODEL, limit: 50 });
  const searched = Array.isArray(resultOf(search.json).batteries)
    ? (resultOf(search.json).batteries as Json[])
    : [];
  const nicdFound = searched.filter((row) => row.chemistry === "NiCd");
  if (search.status !== 200 || nicdFound.length > 0) {
    return `search status=${search.status}, NiCd rows=${nicdFound.length} — ${clip(search.text)}`;
  }

  const batteriesCsv = await request("GET", "/api/v1/batteries/export?type=batteries");
  const batteryLines = csvLines(batteriesCsv.text);
  if (batteriesCsv.status !== 200 || batteryLines.length < 2) {
    return `batteries export status=${batteriesCsv.status}, lines=${batteryLines.length} — ${clip(batteriesCsv.text)}`;
  }
  const nicdLine = batteryLines.find(
    (line) => line.startsWith(`${MANUFACTURER},`) && line.includes(",NiCd,"),
  );
  if (nicdLine !== undefined) {
    return `batteries export still offers an ${MANUFACTURER} NiCd line: ${clip(nicdLine)}`;
  }

  const ratesCsv = await request("GET", "/api/v1/batteries/export?type=discharge_rates");
  const rateLines = csvLines(ratesCsv.text);
  if (ratesCsv.status !== 200 || rateLines.length < 2) {
    return `discharge-rates export status=${ratesCsv.status}, lines=${rateLines.length} — ${clip(ratesCsv.text)}`;
  }
  const eblLine = rateLines.find((line) => line.includes(`${NICD_MODEL},`));
  if (eblLine !== undefined) {
    return `discharge-rates export still offers ${NICD_MODEL}: ${clip(eblLine)}`;
  }
  return null;
}

/** RA-992c: the by-id read still serves EBL10 with its flag and printed discharge table. */
async function legC(): Promise<string | null> {
  const id = batteryId(NICD_MODEL);
  if (id <= 0) return `${NICD_MODEL} is absent — migration 0129 has not run`;
  const detail = await request("GET", `/api/v1/batteries/${id}`);
  if (detail.status !== 200) return `status=${detail.status} — ${clip(detail.text)}`;
  const battery = batteryOf(detail.json);
  if (battery.chemistry !== "NiCd") return `chemistry=${clip(battery.chemistry)}`;
  if (battery.deactivated !== true) return `deactivated=${clip(battery.deactivated)}`;
  const rates = ratesOf(detail.json);
  const at1 = (rates["1"] ?? {}) as Json;
  const at105 = (rates["1.05"] ?? {}) as Json;
  if (!close(at1["1"], 15)) return `discharge_rates["1"]["1"]=${clip(at1["1"])} (expected 15)`;
  if (!close(at105["60"], 6.67)) return `discharge_rates["1.05"]["60"]=${clip(at105["60"])} (expected 6.67)`;
  return null;
}

function rankedItems(result: Json): Json[] {
  const recommendation = result.recommendation as Json | null;
  const alternatives = Array.isArray(result.alternatives) ? (result.alternatives as Json[]) : [];
  return [...(recommendation ? [recommendation] : []), ...alternatives];
}

/**
 * EverExceed NiCd candidates in a ranked result. Scoped to the manufacturer and chemistry the
 * withdrawal owns (as RA-992a is), so an active NiCd fixture seeded by another runtime leg under a
 * different manufacturer is not mistaken for a regression.
 */
const nicdCandidates = (items: Json[]): string[] =>
  items
    .map((item) => item.battery as Json | undefined)
    .filter(
      (battery): battery is Json =>
        battery !== undefined && battery.chemistry === "NiCd" && battery.manufacturer === MANUFACTURER,
    )
    .map((battery) => String(battery.model_name));

/** RA-992d: selection and advanced search return no EverExceed NiCd candidate. */
async function legD(): Promise<string | null> {
  const selection = await request("POST", "/api/v1/batteries/select", {
    requiredCapacityAh: 100,
    systemVoltage: 48,
    chemistry: "NiCd",
    dischargeTimeMinutes: 60,
    maxResults: 10,
  });
  if (selection.status !== 200) return `select status=${selection.status} — ${clip(selection.text)}`;
  const selected = nicdCandidates(rankedItems(resultOf(selection.json)));
  if (selected.length > 0) {
    return `select ranked ${MANUFACTURER} NiCd candidates: ${clip(selected)}`;
  }

  // systemVoltage is sent so the advanced route runs the engine instead of returning its
  // "needs a system voltage" guidance hint, which would make "no EverExceed NiCd candidate" vacuous.
  const advanced = await request("POST", "/api/v1/batteries/search/advanced", {
    chemistry: "NiCd",
    systemVoltage: 48,
    maxResults: 5,
  });
  if (advanced.status !== 200) return `advanced status=${advanced.status} — ${clip(advanced.text)}`;
  const advancedItems = nicdCandidates(rankedItems(resultOf(advanced.json)));
  if (advancedItems.length > 0) {
    return `advanced search ranked ${MANUFACTURER} NiCd candidates: ${clip(advancedItems)}`;
  }
  return null;
}

interface FrozenEntry {
  id: string;
  args: Json;
  headline: { requiredCellCapacity: number; complianceNotes?: string[] };
}

/** RA-992e: the frozen NiCd sizing answer is unchanged after the withdrawal. */
async function legE(): Promise<string | null> {
  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, "utf-8")) as { entries: FrozenEntry[] };
  const entry = fixture.entries.find((item) => item.id === FROZEN_ENTRY_ID);
  if (!entry) return `frozen entry ${FROZEN_ENTRY_ID} is missing from ${FIXTURE_PATH}`;

  const res = await request("POST", "/api/v1/calculate/ieee485", entry.args);
  if (res.status !== 200) return `status=${res.status} — ${clip(res.text)}`;
  const result = resultOf(res.json);
  if (!close(result.requiredCellCapacity, entry.headline.requiredCellCapacity)) {
    return `requiredCellCapacity=${clip(result.requiredCellCapacity)}, expected ${entry.headline.requiredCellCapacity}`;
  }
  const notes = Array.isArray(result.complianceNotes)
    ? (result.complianceNotes as unknown[]).filter((line): line is string => typeof line === "string")
    : [];
  if (!notes.some((line) => line.includes(NICD_NOTE))) {
    return `no compliance note contains "${NICD_NOTE}" — ${clip(notes)}`;
  }
  return null;
}

/** The §4.8 respond body, naming `model`. */
function respondBody(model: string): Json {
  return {
    offeredModelName: model,
    offeredChemistry: "NiCd",
    offeredCapacityAh: 10,
    offeredVoltage: 1.2,
    unitPriceAmount: 100,
    unitPriceCurrency: "USD",
    quantityOffered: 1,
    leadTimeDays: 30,
    incoterm: "CIF",
    originCountry: "CN",
  };
}

function responseCount(rfqId: string): number {
  return countWhere(
    `SELECT COUNT(*) AS n FROM quote_responses WHERE quote_request_id = ${sqlLit(rfqId)}`,
  );
}

/**
 * RA-992f: a new response naming a withdrawn EBL10 is refused 409 validation_error and writes no
 * row; an active EverExceed model returns 201 and writes exactly one (the positive control).
 */
async function legF(): Promise<string | null> {
  const ebl10Id = batteryId(NICD_MODEL);
  if (ebl10Id <= 0) return `${NICD_MODEL} is absent — migration 0129 has not run`;

  const withdrawn = await mfrRequest(
    "POST",
    `/api/v1/manufacturer/rfqs/${RFQ_NEW}/respond`,
    respondBody(NICD_MODEL),
  );
  const error = (withdrawn.json?.error ?? {}) as Json;
  if (withdrawn.status !== 409) return `withdrawn response status=${withdrawn.status} — ${clip(withdrawn.text)}`;
  if (withdrawn.json?.success !== false || error.type !== "validation_error") {
    return `withdrawn response envelope — ${clip(withdrawn.text)}`;
  }
  const rowsAfterRefusal = responseCount(RFQ_NEW);
  if (rowsAfterRefusal !== 0) {
    return `refused response still wrote ${rowsAfterRefusal} quote_responses row(s)`;
  }

  // Positive control: resolve an active EverExceed model at run time (the spec names no model).
  const active = d1Rows(
    `SELECT b.model_name FROM batteries b JOIN manufacturers m ON b.manufacturer_id = m.id
      WHERE m.name = ${sqlLit(MANUFACTURER)} AND b.deactivated_at IS NULL
      ORDER BY b.model_name LIMIT 1`,
  )[0]?.model_name;
  if (typeof active !== "string" || active.length === 0) {
    return `no active ${MANUFACTURER} model resolves — RA-992a has already failed`;
  }

  const accepted = await mfrRequest(
    "POST",
    `/api/v1/manufacturer/rfqs/${RFQ_NEW}/respond`,
    respondBody(active),
  );
  if (accepted.status !== 201 || accepted.json?.success !== true) {
    return `active model ${clip(active)} status=${accepted.status} — ${clip(accepted.text)}`;
  }
  const rowsAfterAccept = responseCount(RFQ_NEW);
  if (rowsAfterAccept !== 1) {
    return `active model wrote ${rowsAfterAccept} quote_responses row(s) (expected 1)`;
  }
  return null;
}

/**
 * RA-992g: the old quote still renders its stored EBL10 snapshot. The quote-detail payload has no
 * batteryId, so the stored battery_id and the byte-identical snapshot are read from D1.
 */
async function legG(): Promise<string | null> {
  const ebl10Id = batteryId(NICD_MODEL);
  if (ebl10Id <= 0) return `${NICD_MODEL} is absent — migration 0129 has not run`;

  const detail = await request("GET", `/api/v1/quotes/${RFQ_OLD}`);
  if (detail.status !== 200) return `status=${detail.status} — ${clip(detail.text)}`;
  const responses = Array.isArray(resultOf(detail.json).responses)
    ? (resultOf(detail.json).responses as Json[])
    : [];
  const stored = responses.find((row) => row.offeredModelName === NICD_MODEL);
  if (!stored) {
    return `no ${NICD_MODEL} response in the quote detail (responses=${responses.length}, status=${clip((resultOf(detail.json).quote as Json | undefined)?.status)})`;
  }
  const snapshot = typeof stored.batterySnapshotJson === "string" ? stored.batterySnapshotJson : "";
  if (!snapshot.includes(`"modelName":${JSON.stringify(NICD_MODEL)}`)) {
    return `batterySnapshotJson lacks the stored modelName — ${clip(snapshot)}`;
  }
  if (!snapshot.includes(`"snapshotTimestamp":${SNAPSHOT_TIMESTAMP}`)) {
    return `batterySnapshotJson lacks snapshotTimestamp ${SNAPSHOT_TIMESTAMP} — ${clip(snapshot)}`;
  }

  const row = d1Rows(
    `SELECT battery_id, battery_snapshot_json FROM quote_responses WHERE id = ${sqlLit(RESPONSE_OLD)}`,
  )[0];
  if (!row) return `stored response ${RESPONSE_OLD} is not in D1`;
  if (Number(row.battery_id) !== ebl10Id) {
    return `stored battery_id=${clip(row.battery_id)} (expected ${ebl10Id})`;
  }
  if (row.battery_snapshot_json !== snapshot) {
    return `API snapshot is not the stored row (fresh build?) — ${clip(snapshot)}`;
  }
  return null;
}

/** D-S6-4: seed, read the fixture back through D1, clean up; records no leg and prints no marker. */
function seedOnly(): number {
  try {
    seed();
    const sessions = countWhere(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} AND user_id = ${sqlLit(USER_ID)}`,
    );
    if (sessions !== 1) {
      console.error(`seed-only failed: user_sessions row ${SESSION_ID} not readable (count ${sessions})`);
      return 1;
    }
    const mfrSessions = countWhere(
      `SELECT COUNT(*) AS n FROM manufacturer_sessions WHERE id = ${sqlLit(MFR_SESSION_ID)}`,
    );
    if (mfrSessions !== 1) {
      console.error(`seed-only failed: manufacturer_sessions row ${MFR_SESSION_ID} not readable (count ${mfrSessions})`);
      return 1;
    }
    const oldRfq = countWhere(
      `SELECT COUNT(*) AS n FROM quote_requests WHERE id = ${sqlLit(RFQ_OLD)}`,
    );
    if (oldRfq !== 1) {
      console.error(`seed-only failed: quote_requests row ${RFQ_OLD} not readable (count ${oldRfq})`);
      return 1;
    }
    const oldResponse = countWhere(
      `SELECT COUNT(*) AS n FROM quote_responses WHERE id = ${sqlLit(RESPONSE_OLD)}`,
    );
    if (oldResponse !== 1) {
      console.error(`seed-only failed: quote_responses row ${RESPONSE_OLD} not readable (count ${oldResponse})`);
      return 1;
    }
    console.log(`seed-only: seeded and read back ${SESSION_ID}, ${MFR_SESSION_ID}, ${RFQ_OLD}, ${RESPONSE_OLD}; cleaning up`);
    return 0;
  } catch (error) {
    console.error(`seed-only failed: ${errorText(error)}`);
    return 1;
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`seed-only cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  try {
    if (!IS_LOCAL) {
      probe.fail("992-setup", "this probe seeds the preview's local D1; BASE_URL must be a loopback host");
      probe.finish();
      return;
    }
    seed();
    // One bounded request first: a preview that is not up fails here, not inside a leg (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-992 preview liveness",
    });
    await probe.leg("992a", async () => legA());
    await probe.leg("992b", legB);
    await probe.leg("992c", legC);
    await probe.leg("992d", legD);
    await probe.leg("992e", legE);
    await probe.leg("992f", legF);
    await probe.leg("992g", legG);
  } catch (error) {
    probe.fail("992-setup", errorText(error));
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`cleanup failed: ${errorText(error)}`);
    }
  }
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-992 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
