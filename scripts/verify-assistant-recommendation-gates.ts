/**
 * EBATT-956 §8.A Runtime Acceptance — the recommendation engine checks the peak
 * at 1 min and the continuous current at the backup duration, and the shipped
 * card/footer state four counts that add up with no "Size recommended battery"
 * action when nothing qualifies. Browser-free, same-origin, local-D1 backed.
 * No Anthropic key and no model call.
 *
 * EBATT-976 extends the same probe (no new leg file) with two catalogue
 * batteries whose published currents do or do not exceed their rated capacity:
 * a flagged row stays ranked, carries `dataQuality` and the "could not be
 * confirmed" line instead of "Discharge rate meets"; a clean row keeps it.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- assistant-recommendation-gates
 *   npx tsx scripts/verify-assistant-recommendation-gates.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only its RA956/RA976 fixtures through scripts/lib/local-d1-sqlite.ts
 * and deletes them in a finally. It refuses a non-local BASE_URL before any SQL.
 * Every request sends `Host: ebatt.ai` (node:http; WHATWG fetch cannot set Host)
 * so the seeded session resolves to the ebatt tenant.
 *
 * Legs (each prints `PASS  RA-956…` / `FAIL  RA-956…`; exit 1 on any FAIL or zero legs):
 *   RA-956seed        one manufacturer, six VRLA fixtures, their 1.85 V/cell rates,
 *                     a user and a session read back.
 *   RA-956-pair       RA956-PASS is ranked; its reasoning states both design totals and
 *                     both checks; qualified + excluded = checked and checked <= inRange.
 *   RA-956-peak       RA956-FAIL-480 is excluded on the peak for 1 min; RA956-NODATA is
 *                     excluded as discharge_data_absent and never ranked.
 *   RA-956-continuous RA956-WEAK-480 is excluded on the continuous check at 480 min.
 *   RA-976-flag       RA976-FLAGGED is ranked, carries dataQuality, shows the
 *                     data-quality reasoning line (not "Discharge rate meets") and the
 *                     shipped card renders that line.
 *   RA-976-short      the same battery at a 60-minute discharge is still flagged — the
 *                     predicate judges the battery, not the request.
 *   RA-976-clean      RA976-CLEAN is ranked with no dataQuality and keeps
 *                     "Discharge rate meets".
 *   RA-976-cards      the shipped card replaces the discharge bar with the
 *                     unconfirmed row for RA976-FLAGGED (recommendation and
 *                     alternative) and keeps the bar and figure for RA976-CLEAN.
 *   RA-956-counts     an impossible design returns 0 qualified; the shipped card renders
 *                     `0 qualified,` and `checked (`; the shipped footer offers the two
 *                     generic actions and no Size action. Positive control: the first
 *                     design's response renders a qualified line naming RA956-PASS.
 *   RA-956-surface    GET /ai-assistant returns 200 text/html; cleanup leaves no fixture
 *                     row behind and the shared ebatt tenant survives.
 */
import { request } from "node:http";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { RecommendBatteriesCard } from "../src/components/ai/cards/battery-cards";
import { ToolActionFooter } from "../src/components/ai/cards/tool-action-footer";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const SELECT_PATH = "/api/v1/batteries/select";
const SURFACE_PATH = "/ai-assistant";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";
const HTTP_UNKNOWN = 0;

const probe = createProbe("EBATT-956");
let seeded = false;

const USER_ID = "ra956-user";
const USER_EMAIL = "ra956@e2e.invalid";
const SESSION_ID = "ra956-session";
const MANUFACTURER_ID = 9560000;
const MANUFACTURER_NAME = "EBATT-956 Fixture Co";
const END_VPC = 1.85;

interface Fixture {
  readonly id: number;
  readonly model: string;
  /** Printed nameplate capacity. */
  readonly capacityAh: number;
  /** Unit weight; chosen so each fixture's Wh/kg leaves another's score intact. */
  readonly weightKg: number;
  /** duration_minutes → amps, all at 1.85 V/cell. */
  readonly rates: ReadonlyArray<readonly [number, number]>;
}

const FIXTURES: readonly Fixture[] = [
  { id: 9560001, model: "RA956-PASS", capacityAh: 300, weightKg: 25, rates: [[1, 80], [480, 40]] },
  { id: 9560002, model: "RA956-FAIL-480", capacityAh: 300, weightKg: 25, rates: [[1, 20], [480, 71.6]] },
  { id: 9560003, model: "RA956-NODATA", capacityAh: 300, weightKg: 25, rates: [[5, 968], [480, 78.1]] },
  { id: 9560004, model: "RA956-WEAK-480", capacityAh: 300, weightKg: 25, rates: [[1, 80], [480, 5]] },
  // EBATT-976: 480-minute row implies 756 Ah from a 350 Ah battery (2.16x) — flagged.
  { id: 9560005, model: "RA976-FLAGGED", capacityAh: 350, weightKg: 29.1667, rates: [[1, 200], [60, 180], [480, 94.5]] },
  // EBATT-976: worst implied row is 315.2 Ah (0.90x) — clean, keeps the old sentence.
  { id: 9560006, model: "RA976-CLEAN", capacityAh: 350, weightKg: 40, rates: [[1, 180], [60, 140], [480, 39.4]] },
];

const batteryIds = (): string => FIXTURES.map((f) => sqlInt(f.id)).join(", ");

/** `BASE_URL` must be local: the probe seeds local D1. Run before any SQL. */
function localHostProblem(): string | null {
  let hostname: string;
  try {
    hostname = new URL(BASE_URL).hostname;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
  return LOCAL_HOSTS.has(hostname)
    ? null
    : `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
}

/** The shared local-D1 row the probe depends on. */
function preflightProblem(): string | null {
  try {
    const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`);
    if (tenant.length !== 1) {
      return `local D1 has no tenants row for domain ${EBATT_HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
  return null;
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`
DELETE FROM discharge_rates WHERE battery_id IN (${batteryIds()});
DELETE FROM batteries       WHERE id IN (${batteryIds()});
DELETE FROM manufacturers   WHERE id = ${sqlInt(MANUFACTURER_ID)}
                               OR name = ${sqlLit(MANUFACTURER_NAME)};
DELETE FROM user_sessions   WHERE id = ${sqlLit(SESSION_ID)};
DELETE FROM users           WHERE id = ${sqlLit(USER_ID)};`);
}

/** Delete-then-insert the manufacturer, six batteries, their rates, a user and a session. */
function seed(): void {
  cleanup();
  const batteries = FIXTURES.map((f) => `(${sqlInt(f.id)}, ${sqlInt(MANUFACTURER_ID)},
   ${sqlLit(f.model)}, 'EBATT-956 §8.A', 'VRLA', 2.0, 1, ${f.capacityAh.toFixed(1)}, ${f.weightKg.toFixed(4)},
   170, 110, 330, 12, ${sqlLit("ebatt")})`).join(",\n");
  const rates = FIXTURES.flatMap((f) =>
    f.rates.map(
      ([duration, amps]) =>
        `(${sqlInt(f.id)}, ${END_VPC}, ${sqlInt(duration)}, ${amps})`,
    ),
  ).join(",\n");
  runSqlite(`
INSERT INTO manufacturers (id, name, country)
VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER_NAME)}, 'XX');

INSERT INTO batteries
  (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
   cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm,
   design_life_years, tenant_id)
VALUES
  ${batteries};

INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps)
VALUES
  ${rates};

INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(USER_EMAIL)}, 1, 'e2e.invalid', 'business',
   'RA', '956', 'active', ${sqlLit("ebatt")}, 'user');

INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, ${sqlLit("ebatt")},
   ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);`);
}

/** Rows matching `sql`'s single `n` column. */
function count(sql: string): number {
  const rows = runSqlite(sql);
  return Number(rows[0]?.n ?? 0);
}

/** Reads the seeded rows back; throws with the mismatch on a failed seed. */
function readBack(): void {
  const expected: Array<[string, number, string]> = [
    ["manufacturer", 1, `SELECT COUNT(*) AS n FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)}`],
    ["batteries", FIXTURES.length, `SELECT COUNT(*) AS n FROM batteries WHERE id IN (${batteryIds()})`],
    [
      "discharge rates",
      FIXTURES.reduce((sum, f) => sum + f.rates.length, 0),
      `SELECT COUNT(*) AS n FROM discharge_rates WHERE battery_id IN (${batteryIds()})`,
    ],
    ["user", 1, `SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(USER_ID)}`],
    ["session", 1, `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)}`],
  ];
  for (const [label, want, sql] of expected) {
    const got = count(sql);
    if (got !== want) throw new Error(`seeded ${label} read back ${got}, expected ${want}`);
  }
}

interface HostResponse {
  status: number;
  raw: string;
  json: Record<string, unknown> | null;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** A request with an explicit Host header (node:http; WHATWG fetch cannot set Host). */
function call(method: "GET" | "POST", path: string, body?: unknown): Promise<HostResponse> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers: Record<string, string> = {
    host: EBATT_HOST,
    connection: "close",
    "accept-encoding": "identity",
    "user-agent": "ebatt-ra-956-probe",
  };
  if (payload !== undefined) {
    headers["content-type"] = "application/json";
    headers["content-length"] = String(Buffer.byteLength(payload));
  }
  headers.cookie = `${SESSION_COOKIE}=${SESSION_ID}`;

  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path, method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode ?? HTTP_UNKNOWN, raw, json: parseJson(raw) });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-956 ${method} ${path} Host ${EBATT_HOST}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** The T1-shaped design: 319 Ah, 108 V, 123.2 A peak for 1 min, 23.4 A for 480 min. */
const T1_REQUEST = {
  requiredCapacityAh: 319,
  systemVoltage: 108,
  chemistry: "VRLA",
  dischargeTimeMinutes: 480,
  peakCurrentA: 123.2,
  continuousCurrentA: 23.4,
  peakDurationMinutes: 1,
  maxResults: 10,
} as const;

/** The impossible design: no real VRLA candidate can carry 50 000 A. */
const IMPOSSIBLE_REQUEST = { ...T1_REQUEST, peakCurrentA: 50000, continuousCurrentA: 10000 };

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | null {
  return typeof value === "object" && value !== null ? (value as Json) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function modelNameOf(entry: unknown): string | null {
  const row = asRecord(entry);
  const battery = asRecord(row?.battery);
  const name = battery?.model_name;
  return typeof name === "string" ? name : null;
}

/** Ranked entries (recommendation + alternatives) from the raw API result. */
function rankedOf(result: Json): Json[] {
  return [result.recommendation, ...asArray(result.alternatives)]
    .map(asRecord)
    .filter((r): r is Json => r !== null);
}

function excludedNamed(result: Json, model: string): Json | null {
  const hit = asArray(result.excluded)
    .map(asRecord)
    .find((e): e is Json => e !== null && e.modelName === model);
  return hit ?? null;
}

function reasonOf(entry: Json): string {
  return asArray(entry.reasoning).filter((r): r is string => typeof r === "string").join(" ");
}

function metadataOf(result: Json): Json {
  return asRecord(result.metadata) ?? {};
}

/** Calls the select route and returns `{ result }`; throws with the observed status on a non-200. */
async function selectResult(body: unknown): Promise<Json> {
  const res = await call("POST", SELECT_PATH, body);
  if (res.status !== 200) throw new Error(`POST ${SELECT_PATH} status ${res.status}: ${res.raw.slice(0, 300)}`);
  const result = asRecord(res.json?.result);
  if (!result) throw new Error(`POST ${SELECT_PATH} returned no result: ${res.raw.slice(0, 300)}`);
  return result;
}

/** RA-956seed: fixtures read back from local D1. */
function seedLeg(): LegVerdict {
  seed();
  seeded = true;
  readBack();
  return null;
}

/** RA-956-pair: the PASS fixture is ranked and states both design totals and both checks. */
async function pairLeg(): Promise<LegVerdict> {
  const result = await selectResult(T1_REQUEST);
  const ranked = rankedOf(result);
  const pass = ranked.find((r) => modelNameOf(r) === "RA956-PASS");
  if (!pass) {
    return `RA956-PASS not ranked; ranked: ${ranked.map(modelNameOf).join(", ") || "(none)"}`;
  }
  const reason = reasonOf(pass);
  for (const phrase of [
    "123.2A peak for 1 min",
    "23.4A for 480 min",
    "61.6A and 11.7A per string",
    "80A available",
    "40A available",
  ]) {
    if (!reason.includes(phrase)) return `RA956-PASS reasoning lacks ${JSON.stringify(phrase)}: ${reason}`;
  }
  const m = metadataOf(result);
  const qualified = Number(m.candidatesQualified);
  const excluded = Number(m.candidatesExcluded);
  const checked = Number(m.candidatesChecked);
  const inRange = Number(m.candidatesInRange);
  if (![qualified, excluded, checked, inRange].every(Number.isInteger)) {
    return `counts missing/not integers: qualified=${String(m.candidatesQualified)} excluded=${String(m.candidatesExcluded)} checked=${String(m.candidatesChecked)} inRange=${String(m.candidatesInRange)}`;
  }
  if (qualified + excluded !== checked) return `identity broken: ${qualified} + ${excluded} !== ${checked}`;
  if (checked > inRange) return `checked ${checked} exceeds inRange ${inRange}`;
  return null;
}

/** RA-956-peak: FAIL-480 excluded on the peak; NODATA absent from every ranked list. */
async function peakLeg(): Promise<LegVerdict> {
  const result = await selectResult(T1_REQUEST);
  const fail = excludedNamed(result, "RA956-FAIL-480");
  if (!fail) return "RA956-FAIL-480 not in excluded";
  if (fail.cause !== "discharge_below_required") return `FAIL-480 cause ${String(fail.cause)}`;
  const failReason = typeof fail.reason === "string" ? fail.reason : "";
  for (const phrase of ["1 min", "20A", "61.6A"]) {
    if (!failReason.includes(phrase)) return `FAIL-480 reason lacks ${JSON.stringify(phrase)}: ${failReason}`;
  }
  if (failReason.includes("71.6A available at 1 min")) return `FAIL-480 reason uses the 480-minute rate for the peak: ${failReason}`;

  const nodata = excludedNamed(result, "RA956-NODATA");
  if (!nodata) return "RA956-NODATA not in excluded";
  if (nodata.cause !== "discharge_data_absent") return `NODATA cause ${String(nodata.cause)}`;
  const nodataReason = typeof nodata.reason === "string" ? nodata.reason : "";
  if (!nodataReason.includes("does not reach 1 min")) return `NODATA reason does not state the gap: ${nodataReason}`;
  if (rankedOf(result).some((r) => modelNameOf(r) === "RA956-NODATA")) return "RA956-NODATA is in a ranked list";
  return null;
}

/** RA-956-continuous: WEAK-480 excluded on the continuous check at 480 min. */
async function continuousLeg(): Promise<LegVerdict> {
  const result = await selectResult(T1_REQUEST);
  const weak = excludedNamed(result, "RA956-WEAK-480");
  if (!weak) return "RA956-WEAK-480 not in excluded";
  if (weak.cause !== "discharge_below_required") return `WEAK-480 cause ${String(weak.cause)}`;
  const reason = typeof weak.reason === "string" ? weak.reason : "";
  if (!reason.includes("480 min")) return `WEAK-480 reason does not name 480 min: ${reason}`;
  if (!reason.includes("5A")) return `WEAK-480 reason does not name 5A: ${reason}`;
  if (!reason.includes("Discharge rate meets the 123.2A peak current requirement")) {
    return `WEAK-480 peak clause is not the adequate sentence: ${reason}`;
  }
  return null;
}

/** EBATT-976: the exact replacement line. */
const DATA_QUALITY_LINE =
  "Discharge adequacy could not be confirmed: the published discharge currents exceed the rated capacity, so the catalogue rate data is under review.";
const DATA_QUALITY_CODE = "catalogue_rate_exceeds_rated_capacity";

/** Finds a ranked entry by model name (A5: never assert the recommendation identity). */
function rankedNamed(result: Json, model: string): Json | null {
  return rankedOf(result).find((r) => modelNameOf(r) === model) ?? null;
}

function dataQualityOf(entry: Json): Json | null {
  return asRecord(entry.dataQuality);
}

/** RA-976-flag: the inflated catalogue row stays ranked, flagged, and the card shows the line. */
async function flagLeg(): Promise<LegVerdict> {
  const result = await selectResult(T1_REQUEST);
  const flagged = rankedNamed(result, "RA976-FLAGGED");
  if (!flagged) {
    return `RA976-FLAGGED not ranked; ranked: ${rankedOf(result).map(modelNameOf).join(", ") || "(none)"}`;
  }
  if (excludedNamed(result, "RA976-FLAGGED")) return "RA976-FLAGGED is in excluded";

  const reason = reasonOf(flagged);
  if (!reason.includes(DATA_QUALITY_LINE)) {
    return `RA976-FLAGGED reasoning lacks the data-quality line: ${reason}`;
  }
  if (reason.includes("Discharge rate meets")) {
    return `RA976-FLAGGED reasoning still claims the discharge rate meets: ${reason}`;
  }

  const dataQuality = dataQualityOf(flagged);
  if (!dataQuality) return "RA976-FLAGGED has no dataQuality";
  if (dataQuality.code !== DATA_QUALITY_CODE) {
    return `RA976-FLAGGED dataQuality.code ${String(dataQuality.code)}`;
  }
  const detail = typeof dataQuality.detail === "string" ? dataQuality.detail : "";
  if (!detail.includes("350 Ah")) return `RA976-FLAGGED dataQuality.detail lacks "350 Ah": ${detail}`;

  const cardText = renderedText(
    renderCard({
      recommendation: flagged,
      alternatives: rankedOf(result).filter((r) => r !== flagged),
      metadata: result.metadata,
    }),
  );
  if (!cardText.includes("catalogue rate data is under review")) {
    return `card does not render the data-quality line: ${cardText}`;
  }
  return null;
}

/** RA-976-short: a 60-minute request does not change the battery's flag. */
async function shortLeg(): Promise<LegVerdict> {
  const result = await selectResult({ ...T1_REQUEST, dischargeTimeMinutes: 60 });
  const flagged = rankedNamed(result, "RA976-FLAGGED");
  if (!flagged) return "RA976-FLAGGED not ranked at 60 min";
  if (dataQualityOf(flagged)?.code !== DATA_QUALITY_CODE) {
    return "RA976-FLAGGED carries no flag at 60 min";
  }
  if (!reasonOf(flagged).includes(DATA_QUALITY_LINE)) {
    return `RA976-FLAGGED reasoning at 60 min lacks the data-quality line: ${reasonOf(flagged)}`;
  }
  return null;
}

/** RA-976-clean: the clean control keeps the old sentence and no flag. */
async function cleanLeg(): Promise<LegVerdict> {
  const result = await selectResult(T1_REQUEST);
  const clean = rankedNamed(result, "RA976-CLEAN");
  if (!clean) {
    return `RA976-CLEAN not ranked; ranked: ${rankedOf(result).map(modelNameOf).join(", ") || "(none)"}`;
  }
  if ("dataQuality" in clean) return "RA976-CLEAN carries a dataQuality key";
  if (!reasonOf(clean).includes("Discharge rate meets")) {
    return `RA976-CLEAN reasoning lacks "Discharge rate meets": ${reasonOf(clean)}`;
  }
  return null;
}

/** Counts rendered ScoreBar tracks (the flagged card replaces one with a text row). */
function barCount(markup: string): number {
  return (markup.match(/flex-1 h-1\.5 rounded-full bg-bg-near/g) ?? []).length;
}
const DISCHARGE_ROW = "Not confirmed: catalogue data under review";
const DISCHARGE_LINE = "Discharge rate not confirmed: catalogue data under review";

/** RA-976-cards: the shipped card replaces the discharge bar for a flagged entry (A4). */
async function cardsLeg(): Promise<LegVerdict> {
  const result = await selectResult(T1_REQUEST);
  const flagged = rankedNamed(result, "RA976-FLAGGED");
  if (!flagged) return `RA976-FLAGGED not ranked; ranked: ${rankedOf(result).map(modelNameOf).join(", ") || "(none)"}`;
  const clean = rankedNamed(result, "RA976-CLEAN");
  if (!clean) return `RA976-CLEAN not ranked; ranked: ${rankedOf(result).map(modelNameOf).join(", ") || "(none)"}`;

  // Flagged as the recommendation: one text row replaces the bar, no figure.
  const recMarkup = renderCard({ recommendation: flagged, alternatives: [], metadata: result.metadata });
  const recText = renderedText(recMarkup);
  if (!recText.includes(DISCHARGE_ROW)) return `flagged recommendation card lacks ${JSON.stringify(DISCHARGE_ROW)}: ${recText}`;
  if (/Discharge rate\s+\d/.test(recText)) return `flagged recommendation card still shows a discharge figure: ${recText}`;
  if (barCount(recMarkup) !== 2) return `flagged recommendation card has ${barCount(recMarkup)} score bars, expected 2`;

  // Flagged as an alternative: one line under the row.
  const altMarkup = renderCard({ recommendation: clean, alternatives: [flagged], metadata: result.metadata });
  if (!renderedText(altMarkup).includes(DISCHARGE_LINE)) {
    return `flagged alternative lacks ${JSON.stringify(DISCHARGE_LINE)}: ${renderedText(altMarkup)}`;
  }

  // Positive control: a clean recommendation keeps the bar and its figure.
  const cleanMarkup = renderCard({ recommendation: clean, alternatives: [], metadata: result.metadata });
  const cleanText = renderedText(cleanMarkup);
  if (cleanText.includes(DISCHARGE_ROW)) return `clean card shows the unconfirmed row: ${cleanText}`;
  if (!/Discharge rate\s+\d/.test(cleanText)) return `clean card lost the discharge figure: ${cleanText}`;
  if (barCount(cleanMarkup) !== 3) return `clean card has ${barCount(cleanMarkup)} score bars, expected 3`;
  return null;
}

/** Text view of rendered markup: strips comments/tags, decodes entities, collapses whitespace. */
function renderedText(markup: string): string {
  return markup
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Renders the shipped card with a tool-shaped output (the probe is `.ts`, so createElement). */
function renderCard(data: unknown): string {
  const Card = RecommendBatteriesCard as unknown as ComponentType<{ data: unknown }>;
  return renderToStaticMarkup(createElement(Card, { data }));
}

/** Renders the shipped footer for a recommendation tool output. */
function renderFooter(output: unknown): string {
  const Footer = ToolActionFooter as unknown as ComponentType<{
    toolName: string;
    args: Record<string, unknown>;
    output: unknown;
  }>;
  return renderToStaticMarkup(createElement(Footer, { toolName: "recommendBatteries", args: {}, output }));
}

/** RA-956-counts: 0 qualified on an impossible design; no Size action; positive control. */
async function countsLeg(): Promise<LegVerdict> {
  const impossible = await selectResult(IMPOSSIBLE_REQUEST);
  const a = metadataOf(impossible);
  const qualified = Number(a.candidatesQualified);
  const excluded = Number(a.candidatesExcluded);
  const checked = Number(a.candidatesChecked);
  if (qualified !== 0) return `impossible design qualified ${String(a.candidatesQualified)}, expected 0`;
  if (excluded !== checked) return `impossible design excluded ${String(a.candidatesExcluded)} !== checked ${String(a.candidatesChecked)}`;

  // The card render is scoped to {recommendation, alternatives, metadata}: the raw
  // API `excluded` is an array, not the tool's summary object.
  const impossibleData = {
    recommendation: impossible.recommendation ?? null,
    alternatives: asArray(impossible.alternatives),
    metadata: impossible.metadata,
  };
  const cardText = renderedText(renderCard(impossibleData));
  if (!cardText.includes("0 qualified,")) return `empty card lacks "0 qualified,": ${cardText}`;
  if (!cardText.includes("checked (")) return `empty card lacks "checked (": ${cardText}`;

  const footer = renderFooter({ recommendation: null, alternatives: [], metadata: impossible.metadata });
  if (!footer.includes("tool-action-layout-generic")) return "footer lacks tool-action-layout-generic";
  if (!footer.includes("tool-action-quote-generic")) return "footer lacks tool-action-quote-generic";
  if (footer.includes("tool-action-size-generic")) return "footer renders tool-action-size-generic";
  if (footer.includes("Size recommended battery")) return "footer renders Size recommended battery";

  const positive = await selectResult(T1_REQUEST);
  const positiveMetadata = metadataOf(positive);
  if (!(Number(positiveMetadata.candidatesQualified) >= 1)) {
    return `positive control qualified ${String(positiveMetadata.candidatesQualified)}, expected >= 1`;
  }
  const positiveData = {
    recommendation: positive.recommendation ?? null,
    alternatives: asArray(positive.alternatives),
    metadata: positive.metadata,
  };
  const positiveText = renderedText(renderCard(positiveData));
  if (!positiveText.includes("RA956-PASS")) return `positive card does not name RA956-PASS: ${positiveText}`;
  if (!positiveText.includes("qualified")) return `positive card lacks "qualified": ${positiveText}`;
  return null;
}

/** Rows matching the probe's fixtures that remain (0 after cleanup). */
function leftoverRows(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)} OR name = ${sqlLit(MANUFACTURER_NAME)}`) +
    count(`SELECT COUNT(*) AS n FROM batteries WHERE id IN (${batteryIds()})`) +
    count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(USER_ID)}`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)}`)
  );
}

/** RA-956-surface: the deployed surface serves, and cleanup left the shared rows alone. */
async function surfaceLeg(): Promise<LegVerdict> {
  const res = await probeFetch(`${BASE_URL}${SURFACE_PATH}`, {}, { timeoutMs: TIMEOUT_MS, retries: 1, label: "EBATT-956 /ai-assistant" });
  if (res.status !== 200) return `GET ${SURFACE_PATH} status ${res.status}`;
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) return `GET ${SURFACE_PATH} content-type ${JSON.stringify(type)}`;
  if (renderedText(res.text).length === 0) return `GET ${SURFACE_PATH} body is empty`;
  const leftover = leftoverRows();
  if (leftover !== 0) return `${leftover} of the probe's rows remain after cleanup`;
  const tenant = count(`SELECT COUNT(*) AS n FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`);
  if (tenant !== 1) return `shared ebatt tenant count ${tenant}`;
  return null;
}

async function main(): Promise<void> {
  const host = localHostProblem();
  if (host) {
    probe.fail("956-pre", host);
    probe.finish();
    return;
  }
  const problem = preflightProblem();
  if (problem) {
    probe.fail(SEED_ONLY ? "956seed" : "956-pre", problem);
    probe.finish();
    return;
  }

  if (SEED_ONLY) {
    try {
      seed();
      seeded = true;
      readBack();
      cleanup();
      seeded = false;
      const leftover = leftoverRows();
      probe.check(
        "956seed",
        leftover === 0,
        leftover === 0
          ? `seeded and read back 1 manufacturer, ${FIXTURES.length} batteries, ${FIXTURES.reduce((sum, f) => sum + f.rates.length, 0)} rates, a user and a session; cleanup left 0 rows`
          : `${leftover} of the probe's rows remain`,
      );
    } catch (err) {
      probe.fail("956seed", errorText(err));
    } finally {
      if (seeded) {
        try {
          cleanup();
          seeded = false;
        } catch (err) {
          console.error(`EBATT-956 cleanup failed: ${errorText(err)}`);
        }
      }
    }
    probe.finish();
    return;
  }

  const seedOk = await probe.leg("956seed", async () => seedLeg());
  if (!seedOk) {
    try {
      cleanup();
      seeded = false;
    } catch (err) {
      console.error(`EBATT-956 cleanup failed: ${errorText(err)}`);
    }
    probe.finish();
    return;
  }

  try {
    await probe.leg("956-pair", pairLeg);
    await probe.leg("956-peak", peakLeg);
    await probe.leg("956-continuous", continuousLeg);
    await probe.leg("976-flag", flagLeg);
    await probe.leg("976-short", shortLeg);
    await probe.leg("976-clean", cleanLeg);
    await probe.leg("976-cards", cardsLeg);
    await probe.leg("956-counts", countsLeg);
  } finally {
    if (seeded) {
      try {
        cleanup();
        seeded = false;
      } catch (err) {
        console.error(`EBATT-956 cleanup failed: ${errorText(err)}`);
      }
    }
  }

  await probe.leg("956-surface", surfaceLeg);
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-956 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
