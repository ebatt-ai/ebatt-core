/**
 * EBATT-BUGFIX-1342 §8.A Runtime Acceptance — formula-leading cells in the admin
 * power_components CSV are neutralised on export (a leading `'`) and restored on
 * import, on a REAL Workers preview (opennextjs-cloudflare preview + the local D1
 * migrated by e2e-runtime-acceptance.yml). Nothing is rejected on write.
 *
 * Legs (browser-free; never self-skip — every leg prints PASS or FAIL). The admin legs
 * consume, never re-seed, the role 'admin' session of leg 0140 (as RA-580 does):
 *   RA-1342a  POST /api/v1/components/import, text/csv, one global rectifier row with id
 *             ra-1342-<runId>, model_number `-48V/ra-1342-<runId>` and name
 *             `=HYPERLINK("http://example.invalid","x")` → 200; errors []; imported === 1
 *             (a `-48V` model number is accepted, not refused).
 *   RA-1342b  GET /api/v1/components/export → 200 text/csv; the `<id>,` line is the input
 *             line with the model_number cell `'-48V/…` and the name cell
 *             `"'=HYPERLINK(""…"",""x"")"` (prefixed, then quoted). Records the line.
 *   RA-1342c  re-import exactly that exported line (header + line) → 200; errors [];
 *             imported 0, updated 1; a second export's `<id>,` line is byte-equal to it.
 *   RA-1342d  anonymous GET /api/v1/components?type=rectifier_module → 200; the row's
 *             model_number and name are the typed values, with no `'` stored.
 * c FAILS (never skips) when b recorded no line. Writes: 1 global row ra-1342-<runId> (a new
 * id per run) and 2 admin imports (the route allows 10/h per user per isolate).
 * Never run it against production.
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { COMPONENT_CSV_COLUMNS } from "../src/lib/components/types";
import { FIXTURE as ROLE_UPDATE } from "./seed-admin-role-update-e2e";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CSV_HEADER = COMPONENT_CSV_COLUMNS.join(",");
/** Lowercase base-36 satisfies the id slug regex. */
const RUN_ID = Date.now().toString(36);
const ID = `ra-1342-${RUN_ID}`;
const MODEL = `-48V/ra-1342-${RUN_ID}`;
const NAME = '=HYPERLINK("http://example.invalid","x")';
const quoted = (text: string): string => `"${text.replace(/"/g, '""')}"`;
/** The RA-580 rectifier fixture's shape: global, Eltek, explicit heat_load_w (nothing derived). */
const lineOf = (model: string, nameCell: string): string =>
  `${ID},rectifier_module,dc_power,,Eltek,${model},${nameCell},Flatpack2,,,front-to-rear,1,41.5,109,327,1.95,kg,79,48,41.7,2000,1,96.2,,,,USD,ra-1342 probe fixture,unreviewed,ra-1342,,,`;
const INPUT_LINE = lineOf(MODEL, quoted(NAME));
const EXPECTED_EXPORT_LINE = lineOf(`'${MODEL}`, quoted(`'${NAME}`));
const csvOf = (line: string): string => `${CSV_HEADER}\n${line}\n`;
const ADMIN_COOKIE = { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${ROLE_UPDATE.adminSessionId}` };

let failures = 0;
/** RA-1342b's exported line; c FAILS without it. */
let exportedLine: string | null = null;

interface ImportBody {
  result?: { imported?: number; updated?: number; errors?: unknown[] };
}

interface ListBody {
  result?: { components?: { id?: unknown; model_number?: unknown; name?: unknown }[] };
}

/** `PASS  RA-1342x` lines are what scripts/ra-floor-guard.sh counts. */
async function leg(name: string, run: () => Promise<string | null>, note?: () => string): Promise<void> {
  const problem = await run().catch((e: unknown) => `threw: ${e instanceof Error ? e.message : String(e)}`);
  if (problem === null) console.log(`PASS  ${name}${note ? ` (${note()})` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}: ${problem}`);
  }
}

function parseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null; // reported by the leg as a non-JSON status, never thrown out of main
  }
}

async function importCsv(csv: string): Promise<{ status: number; body: ImportBody | null }> {
  // No Origin header: the same-origin path of authenticateRequest's session check.
  const r = await probeFetch(`${BASE_URL}/api/v1/components/import`, {
    method: "POST",
    headers: { "content-type": "text/csv", ...ADMIN_COOKIE },
    body: csv,
  }, { label: "bugfix-1342 POST import" });
  return { status: r.status, body: parseJson<ImportBody>(r.text) };
}

async function exportedRow(): Promise<{ problem: string | null; line: string | null }> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components/export`, { headers: ADMIN_COOKIE },
    { label: "bugfix-1342 GET export" });
  if (r.status !== 200) return { problem: `export status ${r.status} (expected 200)`, line: null };
  const type = r.headers.get("content-type");
  if (!type?.startsWith("text/csv")) return { problem: `export content-type "${type}"`, line: null };
  const line = r.text.split("\n").find((l) => l.startsWith(`${ID},`)) ?? null;
  return { problem: line === null ? `no ${ID} line in the export` : null, line };
}

/** 200, a result, no row errors, and the expected imported/updated counts. */
function importProblem(status: number, body: ImportBody | null, imported: number, updated: number): string | null {
  if (status !== 200) return `status ${status} (expected 200)${body ? "" : ", non-JSON body"}`;
  const result = body?.result;
  if (!result) return "no result in the 200 body";
  if (!Array.isArray(result.errors) || result.errors.length > 0) return `errors ${JSON.stringify(result.errors)}`;
  return result.imported === imported && result.updated === updated
    ? null : `imported=${result.imported} updated=${result.updated} (expected ${imported}/${updated})`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-BUGFIX-1342 csv-formula against ${BASE_URL} (id ${ID})`);

  await leg("RA-1342a", async () => {
    const { status, body } = await importCsv(csvOf(INPUT_LINE));
    return importProblem(status, body, 1, 0);
  });

  await leg("RA-1342b", async () => {
    const { problem, line } = await exportedRow();
    if (problem !== null || line === null) return problem;
    if (!line.includes(`,'${MODEL},`)) return `model_number cell not neutralised: ${JSON.stringify(line)}`;
    if (!line.includes(`,"'=HYPERLINK`)) return `name cell not neutralised + quoted: ${JSON.stringify(line)}`;
    if (line !== EXPECTED_EXPORT_LINE) return `expected ${JSON.stringify(EXPECTED_EXPORT_LINE)}, got ${JSON.stringify(line)}`;
    exportedLine = line;
    return null;
  });

  await leg("RA-1342c", async () => {
    if (exportedLine === null) throw new Error("no exported line (RA-1342b failed)");
    const { status, body } = await importCsv(csvOf(exportedLine));
    const problem = importProblem(status, body, 0, 1);
    if (problem) return problem;
    const again = await exportedRow();
    if (again.problem !== null) return `second ${again.problem}`;
    return again.line === exportedLine ? null : `second export differs: ${JSON.stringify(again.line)}`;
  });

  await leg("RA-1342d", async () => {
    const r = await probeFetch(`${BASE_URL}/api/v1/components?type=rectifier_module`, undefined,
      { label: "bugfix-1342 GET list" });
    if (r.status !== 200) return `status ${r.status} (expected 200)`;
    const row = parseJson<ListBody>(r.text)?.result?.components?.find((c) => c.id === ID);
    if (!row) return `${ID} not in the anonymous list`;
    return row.model_number === MODEL && row.name === NAME
      ? null : `stored model_number=${JSON.stringify(row.model_number)} name=${JSON.stringify(row.name)}`;
  });

  console.log(failures === 0 ? "[§8.A] EBATT-BUGFIX-1342: all legs PASS" : `[§8.A] EBATT-BUGFIX-1342: ${failures} leg(s) FAILED`);
  if (failures > 0) process.exit(1);
}

main().catch((error: unknown) => {
  console.log(`FAIL  EBATT-BUGFIX-1342 probe crashed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
