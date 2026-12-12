/**
 * EBATT-527 — an in-memory stand-in for the D1 battery catalogue, so any stage of
 * `selectBatteries` can be replayed offline against a committed production capture.
 * Answers EXACTLY the four statements the engine issues through `queries.ts` and THROWS on
 * anything else: a new query path must fail the replay loudly, never come back empty and
 * read as "no candidates". Ties break on id ASC, as `getBatteries` does since EBATT-BUGFIX-1194
 * (30-cap boundary ties: see `densityOf().boundaryTie`). Fidelity against real D1: RA-1.
 */
import { readFileSync } from "node:fs";
import type { D1Database } from "../../src/lib/cloudflare-types";
import { MAX_PARALLEL_STRINGS_HEURISTIC } from "../../src/lib/batteries/selection-schemas";

/** One `batteries` row joined to its manufacturer — capture Q1. Column names are D1's. */
export interface CatalogueBattery {
  id: number;
  manufacturer_id: number;
  manufacturer_name: string;
  tenant_id: string;
  deactivated_at: number | null;
  model_name: string;
  product_range: string | null;
  chemistry: string;
  nominal_voltage: number;
  cell_count: number;
  nominal_capacity_ah: number;
  weight_kg: number | null;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  design_life_years: number | null;
}

/** One `discharge_rates` row — capture Q2. */
export interface CatalogueRate {
  battery_id: number;
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

export interface Catalogue {
  batteries: readonly CatalogueBattery[];
  rates: readonly CatalogueRate[];
}

type DbRow = Record<string, unknown>;
type RatesById = Map<number, CatalogueRate[]>;

/** getBatteries' WHERE vocabulary (queries.ts:101-126). `binds: false` consumes no parameter. */
const CONDITIONS: Record<string, { binds: boolean; test: (b: CatalogueBattery, v: unknown) => boolean }> = {
  "b.tenant_id = ?": { binds: true, test: (b, v) => b.tenant_id === v },
  "b.deactivated_at IS NULL": { binds: false, test: (b) => b.deactivated_at === null },
  "b.chemistry = ?": { binds: true, test: (b, v) => b.chemistry === v },
  "m.name = ?": { binds: true, test: (b, v) => b.manufacturer_name === v },
  "b.nominal_capacity_ah >= ?": { binds: true, test: (b, v) => b.nominal_capacity_ah >= Number(v) },
  "b.nominal_capacity_ah <= ?": { binds: true, test: (b, v) => b.nominal_capacity_ah <= Number(v) },
  "b.nominal_voltage = ?": { binds: true, test: (b, v) => b.nominal_voltage === Number(v) },
};

/** Every `CatalogueBattery` column; the Record type makes the list exhaustive at compile time. */
const COLUMNS: Record<keyof CatalogueBattery, true> = {
  id: true, manufacturer_id: true, manufacturer_name: true, tenant_id: true, deactivated_at: true,
  model_name: true, product_range: true, chemistry: true, nominal_voltage: true, cell_count: true,
  nominal_capacity_ah: true, weight_kg: true, length_mm: true, width_mm: true, height_mm: true,
  design_life_years: true,
};

const RATES_SQL =
  "SELECT end_voltage_vpc, duration_minutes, amps FROM discharge_rates WHERE battery_id = ? " +
  "ORDER BY end_voltage_vpc DESC, duration_minutes ASC";
const COUNT_PREFIX = "SELECT COUNT(*) as count FROM batteries b JOIN manufacturers m ON b.manufacturer_id = m.id";
const LIST_PREFIX = "SELECT b.id, m.name as manufacturer_name";
const BY_ID_SUFFIX = "WHERE b.tenant_id = ? AND b.id = ?";
// Anchor on the JOIN: the page SELECT carries a correlated subquery with its OWN
// " WHERE dr.battery_id = b.id" (queries.ts:154), which a bare / WHERE / would match first.
const WHERE_RE = /JOIN manufacturers m ON b\.manufacturer_id = m\.id WHERE (.+?)(?: ORDER BY |$)/;
// Optional `, b.id ASC`: getBatteries' tie-break (queries.ts, EBATT-BUGFIX-1194). Optional so the
// hand-written SQL in ebatt-527-catalogue-d1.test.ts cases 5 and 7 still matches.
const PAGE_RE = / ORDER BY b\.(\w+) (ASC|DESC)(?:, b\.id ASC)? LIMIT \? OFFSET \?$/;

interface CatalogueStatement {
  bind: (...values: unknown[]) => CatalogueStatement;
  first: () => Promise<DbRow | null>;
  all: () => Promise<{ results: DbRow[]; success: true }>;
}

/** A read-only `D1Database` over `catalogue`. `bind` returns a new statement, so reuse is safe. */
export function createCatalogueD1(catalogue: Catalogue): D1Database {
  const ratesById: RatesById = new Map();
  for (const r of catalogue.rates) {
    const list = ratesById.get(r.battery_id);
    if (list) list.push(r);
    else ratesById.set(r.battery_id, [r]);
  }
  const statement = (sql: string, params: unknown[]): CatalogueStatement => ({
    bind: (...values: unknown[]) => statement(sql, values),
    first: async () => answer(catalogue, ratesById, sql, params)[0] ?? null,
    all: async () => ({ results: answer(catalogue, ratesById, sql, params), success: true }),
  });
  return { prepare: (sql: string) => statement(sql, []) } as unknown as D1Database;
}

function answer(catalogue: Catalogue, ratesById: RatesById, sql: string, params: unknown[]): DbRow[] {
  const s = sql.replace(/\s+/g, " ").trim();
  if (s === RATES_SQL) {
    return [...(ratesById.get(Number(params[0])) ?? [])]
      .sort((a, b) => b.end_voltage_vpc - a.end_voltage_vpc || a.duration_minutes - b.duration_minutes)
      .map(({ end_voltage_vpc, duration_minutes, amps }) => ({ end_voltage_vpc, duration_minutes, amps }));
  }
  const listSelect = s.startsWith(LIST_PREFIX);
  if (listSelect && s.endsWith(BY_ID_SUFFIX)) {
    const b = catalogue.batteries.find((x) => x.tenant_id === params[0] && x.id === Number(params[1]));
    return b ? [toDbRow(b, ratesById, true)] : [];
  }
  const where = WHERE_RE.exec(s)?.[1];
  const matched = where === undefined ? [...catalogue.batteries] : filterBy(catalogue.batteries, where, params);
  if (s.startsWith(COUNT_PREFIX)) return [{ count: matched.length }];
  const page = PAGE_RE.exec(s);
  if (listSelect && page) {
    const [, name, dir] = page;
    const column = toColumn(name);
    const sign = dir === "DESC" ? -1 : 1;
    const [limit, offset] = params.slice(-2).map(Number);
    return matched
      .sort((a, b) => sign * compareColumn(a, b, column) || a.id - b.id)
      .slice(offset, offset + limit)
      .map((b) => toDbRow(b, ratesById, false));
  }
  throw new Error(`catalogue-d1: unrecognised statement: ${s.slice(0, 160)}`);
}

/** Apply a `getBatteries` WHERE clause; one parameter per `binds: true`, consumed from the front. */
function filterBy(rows: readonly CatalogueBattery[], where: string, params: unknown[]): CatalogueBattery[] {
  let cursor = 0;
  const tests = where.split(" AND ").map((cond) => {
    const known = CONDITIONS[cond];
    if (!known) throw new Error(`catalogue-d1: unknown WHERE condition: ${cond}`);
    const value = known.binds ? params[cursor++] : undefined;
    return (b: CatalogueBattery): boolean => known.test(b, value);
  });
  return rows.filter((b) => tests.every((t) => t(b)));
}

/** Checked before sorting, so an unknown column throws even when fewer than two rows match. */
function toColumn(name: string): keyof CatalogueBattery {
  if (!Object.prototype.hasOwnProperty.call(COLUMNS, name)) throw new Error(`catalogue-d1: unknown ORDER BY column: ${name}`);
  return name as keyof CatalogueBattery;
}

/** SQLite BINARY collation (byte order, not locale), NULLs first in ASC. */
function compareColumn(a: CatalogueBattery, b: CatalogueBattery, column: keyof CatalogueBattery): number {
  const x = a[column];
  const y = b[column];
  if (x === y) return 0;
  if (x === null) return -1;
  if (y === null) return 1;
  if (typeof x === "number" && typeof y === "number") return x - y;
  return String(x) < String(y) ? -1 : 1;
}

/** The `BatteryDbRow` columns (queries.ts:17-36). No tenant_id / manufacturer_id: D1 omits unselected columns. */
function toDbRow(b: CatalogueBattery, ratesById: RatesById, byId: boolean): DbRow {
  const row: DbRow = {
    id: b.id, manufacturer_name: b.manufacturer_name, model_name: b.model_name,
    product_range: b.product_range, chemistry: b.chemistry, nominal_voltage: b.nominal_voltage,
    cell_count: b.cell_count, nominal_capacity_ah: b.nominal_capacity_ah, weight_kg: b.weight_kg,
    length_mm: b.length_mm, width_mm: b.width_mm, height_mm: b.height_mm,
    design_life_years: b.design_life_years,
    // EBATT-715: migration 0103 adds these four battery columns with exactly these defaults. The
    // fixture and the committed (pre-0103) capture both hold them, because no path here reviews a
    // battery, so stating the defaults keeps the replay payload faithful to what D1 serves. A capture
    // that ever selects them must extend CatalogueBattery + COLUMNS + parseCatalogueCapture + the
    // capture SQL (not COLUMNS now: it drives parseCatalogueCapture's required-column check).
    review_status: "unreviewed", capacity_rate_hours: null, end_cell_voltage: null, capacity_ref_temp_c: null,
    has_discharge_data: ratesById.has(b.id) ? 1 : 0,
  };
  if (byId) row.deactivated_at = b.deactivated_at;
  return row;
}

// --- Sprint 2: the capture loader and density ---

/** Result-set labels the loader requires (scripts/audit/EBATT-527-catalogue-capture.sql). */
export const CAPTURE_LABELS = ["Q0a", "Q0b", "Q0c", "Q0d", "Q1", "Q2"] as const;

/** A production catalogue capture: the replay's `Catalogue` plus its provenance and controls. */
export interface CatalogueCapture extends Catalogue {
  database: string;
  capturedAt: string;
  tenants: { tenant_id: string; n: number }[];
}

const RATE_COLUMNS: Record<keyof CatalogueRate, true> = {
  battery_id: true, end_voltage_vpc: true, duration_minutes: true, amps: true,
};

/**
 * Parse EBATT-408-run-audit.mjs output (`{ database, statements, queries[] }`, :45). The runner
 * stores the whole comment tail as the label ("Q0a population control: …", :20-21), so result
 * sets are matched on their leading token. Throws, naming the label, when a result set is
 * missing or duplicated, a control count disagrees, or a Q1/Q2 row lacks a column.
 */
export function parseCatalogueCapture(json: string): CatalogueCapture {
  const parsed = JSON.parse(json) as { database?: unknown; queries?: { label: string; results: DbRow[] }[] };
  if (!Array.isArray(parsed.queries)) throw new Error("catalogue-capture: no queries array");
  const byLabel = new Map<string, DbRow[]>();
  for (const q of parsed.queries) {
    const token = /^(Q[0-9a-z]+)\b/.exec(q.label)?.[1];
    if (token === undefined) continue;
    if (byLabel.has(token)) throw new Error(`catalogue-capture: duplicate result set ${token}`);
    byLabel.set(token, q.results);
  }
  const [q0a, q0b, q0c, q0d, q1, q2] = CAPTURE_LABELS.map((label) => {
    const rows = byLabel.get(label);
    if (!rows) throw new Error(`catalogue-capture: missing result set ${label}`);
    return rows;
  });
  checkCount("Q1", q1, "Q0a", q0a[0]?.batteries);
  checkCount("Q2", q2, "Q0b", q0b[0]?.rate_rows);
  checkColumns("Q1", q1, Object.keys(COLUMNS));
  checkColumns("Q2", q2, Object.keys(RATE_COLUMNS));
  return {
    database: String(parsed.database),
    capturedAt: String(q0d[0]?.captured_at),
    tenants: q0c as unknown as CatalogueCapture["tenants"],
    batteries: q1 as unknown as CatalogueBattery[],
    rates: q2 as unknown as CatalogueRate[],
  };
}

function checkCount(label: string, rows: readonly DbRow[], control: string, expected: unknown): void {
  if (rows.length !== Number(expected)) {
    throw new Error(`catalogue-capture: ${label} has ${rows.length} rows but ${control} counts ${String(expected)}`);
  }
}

/** First row only: a typo in the capture SQL's column list reads as undefined fields everywhere. */
function checkColumns(label: string, rows: readonly DbRow[], columns: readonly string[]): void {
  const first = rows[0];
  if (!first) return;
  for (const c of columns) {
    if (!(c in first)) throw new Error(`catalogue-capture: ${label} row lacks column ${c}`);
  }
}

/** Read and parse a committed capture (scripts/audit/data/EBATT-527-catalogue-capture.json). */
export function loadCatalogueCapture(path: string): CatalogueCapture {
  return parseCatalogueCapture(readFileSync(path, "utf8"));
}

/**
 * The single 100-row `getBatteries` page selectBatteries read before EBATT-BUGFIX-1194. The engine
 * now pages through the whole capacity window (up to MAX_SELECTION_CATALOGUE_PAGES x 100 rows);
 * this constant is kept for the EBATT-527 movement report's historical comparison.
 */
export const SELECTOR_QUERY_LIMIT = 100;
/** Candidates scored after the proximity sort (selectBatteries' `slice(0, 30)`). */
export const SELECTOR_SCORING_CAP = 30;

/** What the pre-EBATT-BUGFIX-1194 single-page selectBatteries truncated for one request (see `densityOf`). */
export interface Density {
  inWindow: number;
  limitBinds: boolean;
  compatible: number;
  sliceBinds: boolean;
  boundaryTie: boolean;
}

/**
 * What selectBatteries truncated for one request BEFORE EBATT-BUGFIX-1194, from the catalogue
 * alone and independently of the replay D1's SQL handling. The whole function models that
 * single-page read: `limitBinds`, `compatible`, `sliceBinds` and `boundaryTie` are all computed
 * over the first SELECTOR_QUERY_LIMIT rows of the window. The current engine pages through the
 * whole window and no longer truncates at 100; this is kept for the EBATT-527 movement report's
 * historical comparison. `voltages` is the stage's own metadata.voltageConfigurationsConsidered.
 * `boundaryTie`: the 30th and 31st candidates are equidistant, so which one is scored is decided
 * only by input order through the proximity sort, not by any explicit rule.
 */
export function densityOf(
  catalogue: Catalogue,
  request: { requiredCapacityAh: number; chemistry: string },
  voltages: readonly number[],
  tenantId = "ebatt",
): Density {
  const lo = request.requiredCapacityAh / MAX_PARALLEL_STRINGS_HEURISTIC; // selectBatteries' window
  const hi = request.requiredCapacityAh * 5;                               // bounds (Step 2)
  const window = catalogue.batteries
    .filter((b) => b.tenant_id === tenantId && b.deactivated_at === null &&
      b.chemistry === request.chemistry &&
      b.nominal_capacity_ah >= lo && b.nominal_capacity_ah <= hi)
    .sort((a, b) => a.nominal_capacity_ah - b.nominal_capacity_ah || a.id - b.id);
  const distances = window
    .slice(0, SELECTOR_QUERY_LIMIT) // pre-EBATT-BUGFIX-1194: the one page, cut BEFORE the voltage filter
    .filter((b) => voltages.includes(b.nominal_voltage))
    .map((b) => Math.abs(b.nominal_capacity_ah - request.requiredCapacityAh))
    .sort((x, y) => x - y);
  const sliceBinds = distances.length > SELECTOR_SCORING_CAP;
  return {
    inWindow: window.length,
    limitBinds: window.length > SELECTOR_QUERY_LIMIT,
    compatible: distances.length,
    sliceBinds,
    boundaryTie: sliceBinds &&
      distances[SELECTOR_SCORING_CAP - 1] === distances[SELECTOR_SCORING_CAP],
  };
}
