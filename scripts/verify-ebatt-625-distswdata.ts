/**
 * EBATT-625 §8.A Runtime Acceptance — the switching-device catalogue on a REAL Workers preview
 * (opennextjs-cloudflare preview + the local D1 migrated by e2e-runtime-acceptance.yml, 0079–0084).
 * vitest mocks D1, so only a real response proves 0084 applied and that the write path, the read
 * path and the 33-column admin CSV carry the three rating columns.
 *
 * Legs (browser-free; never self-skips — every leg prints PASS or FAIL). b runs before any write.
 * The admin legs consume, never re-seed, the role-'admin' session of leg 0140.
 *   RA-625a  GET /api/v1/components?type=<t> for bus_tie, battery_isolator, battery_fuse, lvd,
 *            anonymous → each 200 (not 400), success === true, result.components is an array.
 *   RA-625b  GET /api/v1/components, anonymous → for every row whose id does not start with
 *            `ra-625-`: no rating key, and the key set equals POWER_COMPONENT_COLUMNS ∪
 *            {manufacturer_name, weight_kg}, plus controller_provision exactly when the row has
 *            one (the pre-0084 keys). FAILs on an empty list (0080 seeds 21 rows).
 *   RA-625c  admin POST /api/v1/components/import, text/csv, the 33-column header + the fixture
 *            line → 200; errors []; imported + updated === 1 (idempotent on re-run).
 *   RA-625d  GET ?type=battery_fuse → ra-625-fuse has breaking_capacity_ka === 10, poles === 1,
 *            trip_characteristic === "gG" (number, number, string).
 *   RA-625e  admin export; import that body; export again → (1) the `ra-625-fuse,` line is
 *            byte-equal to the fixture line, ending `,10,1,gG`; (2) re-import 200, errors [],
 *            imported 0, updated === totalRows === the data-line count; (3) the second export is
 *            byte-equal to the first. (2) and (3) FAIL (never skip) when (1) recorded no body.
 *   RA-625f  admin import of a 30-column file (header and row minus the three) → 200; imported 0,
 *            updated 0; errors[0] is { row: 0, field: "headers" } and its message contains
 *            `missing: breaking_capacity_ka, poles, trip_characteristic`; then ra-625-fuse still
 *            has 10 / 1 / "gG" (DP2: never silently cleared).
 *   RA-625g  admin import of a 33-column file with one row ra-625-fuse-formula (model RA-625-X,
 *            trip_characteristic `=1+1`) → 200; imported 0, updated 0; errors contains
 *            { row: 1, id: "ra-625-fuse-formula", field: "trip_characteristic" }; then no
 *            ra-625-fuse-formula row is listed (DP1).
 * Writes: one upserted fixture row plus a no-op re-import of the probe's own export. Admin
 * imports per run: 4 (c, e, f, g); with leg 1500's 3 that is 7 of the route's 10/h per isolate.
 * RA625_READ_ONLY=1 runs a and b only (the Deployer's anonymous production check); the leg file
 * never sets it.
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { COMPONENT_CSV_COLUMNS, COMPONENT_RATING_COLUMNS, POWER_COMPONENT_COLUMNS } from "../src/lib/components/types";
import { FIXTURE as ROLE_UPDATE } from "./seed-admin-role-update-e2e";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const READ_ONLY = process.env.RA625_READ_ONLY === "1";
const ADMIN_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${ROLE_UPDATE.adminSessionId}`;
const SWITCHING_TYPES = ["bus_tie", "battery_isolator", "battery_fuse", "lvd"] as const;
const RATINGS: readonly string[] = COMPONENT_RATING_COLUMNS;
const MISSING_RATINGS = "missing: breaking_capacity_ka, poles, trip_characteristic";
let failures = 0;

/** The §8.A fixture, keyed by column. Already canonical: sector is the default, heat_load_w
 *  derives only from power_w/efficiency_pct (both blank), so export emits this line unchanged. */
const FIXTURE: Record<string, string> = {
  id: "ra-625-fuse", component_type: "battery_fuse", sector: "dc_power", manufacturer: "Eltek",
  model_number: "RA-625-F", name: "RA-625 probe battery fuse", voltage_dc: "48", current_a: "125",
  source_citation: "ra-625 probe fixture", review_status: "unreviewed", data_vintage: "ra-625",
  breaking_capacity_ka: "10", poles: "1", trip_characteristic: "gG",
};
const FORMULA_ID = "ra-625-fuse-formula";
const COLS30 = COMPONENT_CSV_COLUMNS.filter((c) => !RATINGS.includes(c));

/** One CSV line keyed by column, never hand-counted commas. No fixture cell holds a comma,
 *  quote or newline, so no cell needs quoting. */
const lineOf = (rec: Record<string, string>, cols: readonly string[] = COMPONENT_CSV_COLUMNS): string =>
  cols.map((c) => rec[c] ?? "").join(",");
const csvOf = (line: string, cols: readonly string[] = COMPONENT_CSV_COLUMNS): string => `${cols.join(",")}\n${line}\n`;
const dataLines = (csv: string): string[] => csv.split("\n").slice(1).filter((l) => l !== "");

type Row = Record<string, unknown>;

interface ListBody {
  success?: boolean;
  result?: { components?: Row[] };
}

interface ImportError {
  row?: number;
  id?: string | null;
  field?: string;
  message?: string;
}

interface ImportBody {
  result?: { totalRows?: number; imported?: number; updated?: number; errors?: ImportError[] };
}

function parse<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null; // reported by the leg as a non-JSON status, never thrown out of main
  }
}

/** `PASS  RA-625x` lines are what scripts/ra-floor-guard.sh counts. */
async function leg(name: string, run: () => Promise<string | null>, note?: () => string): Promise<void> {
  const problem = await run().catch((e: unknown) => `threw: ${e instanceof Error ? e.message : String(e)}`);
  if (problem === null) console.log(`PASS  ${name}${note ? ` (${note()})` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}: ${problem}`);
  }
}

/** Anonymous list GET; a string is the leg's problem. */
async function listRows(query: string): Promise<Row[] | string> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components${query}`, undefined,
    { label: `ebatt-625 GET components${query}` });
  const body = parse<ListBody>(r.text);
  if (r.status !== 200) return `GET${query} status ${r.status} (expected 200)${body ? "" : ", non-JSON body"}`;
  if (body?.success !== true) return `GET${query} success !== true`;
  const rows = body.result?.components;
  return Array.isArray(rows) ? rows : `GET${query} result.components is not an array`;
}

async function importCsv(csv: string): Promise<{ status: number; body: ImportBody | null }> {
  // No Origin header: the same-origin path of authenticateRequest's session check.
  const r = await probeFetch(`${BASE_URL}/api/v1/components/import`, {
    method: "POST",
    headers: { "content-type": "text/csv", cookie: ADMIN_COOKIE },
    body: csv,
  }, { label: "ebatt-625 POST import" });
  return { status: r.status, body: parse<ImportBody>(r.text) };
}

async function exportCsv(): Promise<{ status: number; text: string }> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components/export`, { headers: { cookie: ADMIN_COOKIE } },
    { label: "ebatt-625 GET export" });
  return { status: r.status, text: r.text };
}

/** 200 with a result object; otherwise the leg's problem. */
function importProblem(status: number, body: ImportBody | null): string | null {
  if (status !== 200) return `import status ${status} (expected 200)${body ? "" : ", non-JSON body"}`;
  return body?.result ? null : "no result in the 200 import body";
}

function noErrors(errors: ImportError[] | undefined): string | null {
  if (!Array.isArray(errors)) return "result.errors is not an array";
  return errors.length === 0 ? null : `${errors.length} error(s), first ${JSON.stringify(errors[0])}`;
}

/** A rejected file or row: imported 0 and updated 0. */
function nothingWritten(body: ImportBody | null): string | null {
  const { imported, updated } = body?.result ?? {};
  return imported === 0 && updated === 0 ? null : `imported=${imported} updated=${updated} (expected 0/0)`;
}

function firstDiff(expected: string, actual: string): string {
  const a = expected.split("\n");
  const b = actual.split("\n");
  const i = a.findIndex((line, n) => line !== b[n]);
  const at = i === -1 ? a.length : i;
  return `line ${at + 1} differs: expected ${JSON.stringify(a[at])}, got ${JSON.stringify(b[at])}`;
}

/** The fixture row served by GET ?type=battery_fuse carries 10 / 1 / "gG"; else the problem. */
async function fixtureRatingsProblem(): Promise<string | null> {
  const rows = await listRows("?type=battery_fuse");
  if (typeof rows === "string") return rows;
  const fuse = rows.find((r) => r.id === FIXTURE.id);
  if (!fuse) return `${FIXTURE.id} is not listed by ?type=battery_fuse`;
  const { breaking_capacity_ka: ka, poles, trip_characteristic: trip } = fuse;
  if (typeof ka !== "number" || ka !== 10) return `breaking_capacity_ka=${JSON.stringify(ka)} (expected 10)`;
  if (typeof poles !== "number" || poles !== 1) return `poles=${JSON.stringify(poles)} (expected 1)`;
  return typeof trip === "string" && trip === "gG" ? null : `trip_characteristic=${JSON.stringify(trip)} (expected "gG")`;
}

/** RA-625b: a non-probe row keeps its pre-0084 key set; else the problem. */
function shapeProblem(row: Row): string | null {
  const id = String(row.id);
  const rating = RATINGS.find((k) => k in row);
  if (rating) return `${id} carries ${rating}=${JSON.stringify(row[rating])}`;
  const hasProvision = "controller_provision" in row;
  if (hasProvision && row.controller_provision == null) return `${id} serves controller_provision as null`;
  const expected = [...POWER_COMPONENT_COLUMNS, "manufacturer_name", "weight_kg", ...(hasProvision ? ["controller_provision"] : [])];
  const actual = Object.keys(row);
  const extra = actual.filter((k) => !expected.includes(k));
  const missing = expected.filter((k) => !actual.includes(k));
  return extra.length + missing.length === 0 ? null : `${id} keys: extra [${extra.join(", ")}], missing [${missing.join(", ")}]`;
}

async function readLegs(): Promise<void> {
  await leg("RA-625a", async () => {
    for (const t of SWITCHING_TYPES) {
      const rows = await listRows(`?type=${t}`);
      if (typeof rows === "string") return rows;
    }
    return null;
  });

  let checked = 0;
  await leg("RA-625b", async () => {
    const rows = await listRows("");
    if (typeof rows === "string") return rows;
    if (rows.length === 0) return "0 rows (expected the 0080 seed; is the preview's D1 migrated?)";
    for (const row of rows.filter((r) => !String(r.id).startsWith("ra-625-"))) {
      const problem = shapeProblem(row);
      if (problem) return problem;
      checked += 1;
    }
    return null;
  }, () => `${checked} rows keep the pre-0084 keys`);
}

async function writeLegs(): Promise<void> {
  const fixtureLine = lineOf(FIXTURE);
  let counts = "";
  await leg("RA-625c", async () => {
    const { status, body } = await importCsv(csvOf(fixtureLine));
    const problem = importProblem(status, body) ?? noErrors(body?.result?.errors);
    if (problem) return problem;
    const { imported = -1, updated = -1 } = body?.result ?? {};
    counts = `imported=${imported} updated=${updated}`;
    return imported + updated === 1 ? null : `${counts} (expected a sum of 1)`;
  }, () => counts);

  await leg("RA-625d", fixtureRatingsProblem);

  await leg("RA-625e", async () => {
    const first = await exportCsv();
    if (first.status !== 200) return `export status ${first.status} (expected 200)`;
    const line = first.text.split("\n").find((l) => l.startsWith(`${FIXTURE.id},`));
    if (line !== fixtureLine || !line.endsWith(",10,1,gG")) {
      return `(1) expected ${JSON.stringify(fixtureLine)}, got ${JSON.stringify(line ?? null)}`;
    }
    const { status, body } = await importCsv(first.text);
    const problem = importProblem(status, body) ?? noErrors(body?.result?.errors);
    if (problem) return `(2) ${problem}`;
    const { imported, updated, totalRows } = body?.result ?? {};
    const n = dataLines(first.text).length;
    if (imported !== 0 || updated !== n || totalRows !== n) {
      return `(2) imported=${imported} updated=${updated} totalRows=${totalRows} (expected 0/${n}/${n})`;
    }
    const second = await exportCsv();
    if (second.status !== 200) return `(3) export status ${second.status} (expected 200)`;
    return second.text === first.text ? null : `(3) ${firstDiff(first.text, second.text)}`;
  });

  await leg("RA-625f", async () => {
    const { status, body } = await importCsv(csvOf(lineOf(FIXTURE, COLS30), COLS30));
    const problem = importProblem(status, body) ?? nothingWritten(body);
    if (problem) return problem;
    const first = body?.result?.errors?.[0];
    if (first?.row !== 0 || first.field !== "headers") return `errors[0]=${JSON.stringify(first ?? null)}`;
    if (!first.message?.includes(MISSING_RATINGS)) return `errors[0].message ${JSON.stringify(first.message)} lacks "${MISSING_RATINGS}"`;
    const after = await fixtureRatingsProblem();
    return after ? `after the rejected file: ${after}` : null;
  });

  await leg("RA-625g", async () => {
    const formula = { ...FIXTURE, id: FORMULA_ID, model_number: "RA-625-X", trip_characteristic: "=1+1" };
    const { status, body } = await importCsv(csvOf(lineOf(formula)));
    const problem = importProblem(status, body) ?? nothingWritten(body);
    if (problem) return problem;
    const errors = body?.result?.errors ?? [];
    const hit = errors.some((e) => e.row === 1 && e.id === FORMULA_ID && e.field === "trip_characteristic");
    if (!hit) return `errors lack { row: 1, id: "${FORMULA_ID}", field: "trip_characteristic" }: ${JSON.stringify(errors)}`;
    const rows = await listRows("?type=battery_fuse");
    if (typeof rows === "string") return rows;
    return rows.some((r) => r.id === FORMULA_ID) ? `${FORMULA_ID} is listed (the formula row was written)` : null;
  });
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-625 distswdata against ${BASE_URL}${READ_ONLY ? " (read-only)" : ""}`);
  await readLegs();
  if (READ_ONLY) console.log("[§8.A] EBATT-625: RA625_READ_ONLY=1, RA-625c–g not run (read-only mode)");
  else await writeLegs();
  console.log(`[§8.A] EBATT-625: ${failures === 0 ? "all legs passed" : `${failures} leg(s) failed`}`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((error: unknown) => {
  console.log(`FAIL  EBATT-625 probe crashed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
