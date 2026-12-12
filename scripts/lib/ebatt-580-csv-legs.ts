/**
 * Legs RA-580a–i of the EBATT-580 §8.A probe (scripts/verify-dsc-p1-components.ts): the admin
 * CSV export → import → export round-trip on a REAL Workers preview. Part of the same §8.A
 * artefact; no other caller (precedent scripts/lib/ebatt-552-legs.ts). The probe passes its own
 * `leg`, so one failure counter and one `PASS  RA-` format (scripts/ra-floor-guard.sh) cover both.
 *   RA-580a  GET /api/v1/components/export, no session → 401.
 *   RA-580b  same, role-'user' session (leg 0120) → 403.
 *   RA-580c  same, admin session (leg 0140) → 200; content-type starts text/csv; cache-control
 *            contains no-store; first line === CSV_HEADER; body ends with \n; ≥ 1 data line.
 *   RA-580d  POST /api/v1/components/import text/csv csvOf(RA580_LINES), role 'user' → 403.
 *   RA-580e  same, admin → 200; result.errors is []; imported + updated === 4 (idempotent re-run).
 *   RA-580f  admin export → the line beginning `<id>,` is byte-equal to each fixture line.
 *            Records the whole body as exportBody.
 *   RA-580g  admin import of exportBody → 200; errors []; imported === 0;
 *            updated === totalRows === the number of data lines in exportBody.
 *   RA-580h  admin export → body === exportBody (the writable catalogue round-trips byte-equal).
 *   RA-580i  admin import of the fixture with the airflow column removed → 200; imported 0,
 *            updated 0; errors[0] is { row: 0, field: "headers" } (file rejected, nothing written).
 * g and h FAIL (never skip) when f recorded no exportBody. Admin imports per run: 3 (e, g, i),
 * inside the route's 10/hour per-isolate limit.
 */
import { probeFetch } from "./probe-fetch";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { COMPONENT_CSV_COLUMNS } from "../../src/lib/components/types";

/** The probe's `leg` signature. */
type LegFn = (name: string, run: () => Promise<string | null>, note?: () => string) => Promise<void>;

/** RA-580 fixture: the PRD §4.1 template shape, global rows, already in canonical form
 *  (spec §2.3). heat_load_w is explicit: a blank one is derived on import and the
 *  exported line would then differ. Ids/model numbers are probe-owned (no seed clash). */
const RA580_LINES = [
  "ra-580-rectifier,rectifier_module,dc_power,,Eltek,RA-580-R,RA-580 probe rectifier module,Flatpack2,,,front-to-rear,1,41.5,109,327,1.95,kg,79,48,41.7,2000,1,96.2,,,,USD,ra-580 probe fixture,unreviewed,ra-580,,,",
  'ra-580-subrack,subrack,dc_power,,Eltek,RA-580-S,"RA-580 probe shelf 1U, 4 positions",Flatpack2,1,true,front-to-rear,,44,483,350,4,kg,0,48,,,,,4,"[""Flatpack2""]",,USD,ra-580 probe fixture,unreviewed,ra-580,,,',
  "ra-580-mccb,mccb_panel,dc_power,,Eltek,RA-580-M,RA-580 probe MCCB panel 2U,,2,false,passive,,88,483,300,8,kg,0,48,125,,,,,,,USD,ra-580 probe fixture,unreviewed,ra-580,,,",
  "ra-580-meter,meter_panel,dc_power,,Eltek,RA-580-T,RA-580 probe meter panel 1U,,1,false,,,44,483,250,2,kg,5,48,,,,,,,1250.5,EUR,ra-580 probe fixture,unreviewed,ra-580,,,",
];
/** RA580_LINES with the airflow cell (index 10) removed, derived by hand with a CSV parser
 *  (Python csv module): the sub-rack name is a quoted cell with a comma, so a raw split(",")
 *  would cut the wrong field. */
const RA580_NO_AIRFLOW_LINES = [
  "ra-580-rectifier,rectifier_module,dc_power,,Eltek,RA-580-R,RA-580 probe rectifier module,Flatpack2,,,1,41.5,109,327,1.95,kg,79,48,41.7,2000,1,96.2,,,,USD,ra-580 probe fixture,unreviewed,ra-580,,,",
  'ra-580-subrack,subrack,dc_power,,Eltek,RA-580-S,"RA-580 probe shelf 1U, 4 positions",Flatpack2,1,true,,44,483,350,4,kg,0,48,,,,,4,"[""Flatpack2""]",,USD,ra-580 probe fixture,unreviewed,ra-580,,,',
  "ra-580-mccb,mccb_panel,dc_power,,Eltek,RA-580-M,RA-580 probe MCCB panel 2U,,2,false,,88,483,300,8,kg,0,48,125,,,,,,,USD,ra-580 probe fixture,unreviewed,ra-580,,,",
  "ra-580-meter,meter_panel,dc_power,,Eltek,RA-580-T,RA-580 probe meter panel 1U,,1,false,,44,483,250,2,kg,5,48,,,,,,,1250.5,EUR,ra-580 probe fixture,unreviewed,ra-580,,,",
];
const CSV_HEADER = COMPONENT_CSV_COLUMNS.join(",");
const NO_AIRFLOW_HEADER = COMPONENT_CSV_COLUMNS.filter((c) => c !== "airflow").join(",");
const csvOf = (lines: readonly string[], header = CSV_HEADER): string => `${[header, ...lines].join("\n")}\n`;

interface ImportBody {
  success?: boolean;
  result?: { totalRows?: number; imported?: number; updated?: number; errors?: { row?: number; field?: string }[] };
  error?: { type?: string };
}

interface ExportResponse {
  status: number;
  text: string;
  contentType: string | null;
  cache: string | null;
}

/** RA-580f's export body; g and h FAIL without it. */
let exportBody: string | null = null;

const cookie = (session?: string): Record<string, string> =>
  (session ? { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${session}` } : {});

async function exportCsv(baseUrl: string, session?: string): Promise<ExportResponse> {
  // No Origin header: the same-origin path of authenticateRequest's session check.
  const r = await probeFetch(`${baseUrl}/api/v1/components/export`, { headers: cookie(session) },
    { label: "dsc-p1-components GET export" });
  return { status: r.status, text: r.text, contentType: r.headers.get("content-type"), cache: r.headers.get("cache-control") };
}

async function importCsv(baseUrl: string, csv: string, session?: string): Promise<{ status: number; body: ImportBody | null }> {
  const r = await probeFetch(`${baseUrl}/api/v1/components/import`, {
    method: "POST",
    headers: { "content-type": "text/csv", ...cookie(session) },
    body: csv,
  }, { label: "dsc-p1-components POST import" });
  let body: ImportBody | null = null;
  try {
    body = JSON.parse(r.text) as ImportBody;
  } catch {
    body = null; // reported by the leg as a non-JSON status, never thrown out of main
  }
  return { status: r.status, body };
}

const dataLines = (csv: string): string[] => csv.split("\n").slice(1).filter((l) => l !== "");

function needExport(): string {
  if (exportBody === null) throw new Error("no exportBody (RA-580f failed)");
  return exportBody;
}

/** 200 with a result object; otherwise the leg's problem. */
function importProblem(status: number, body: ImportBody | null): string | null {
  if (status !== 200) return `status ${status} (expected 200)${body ? "" : ", non-JSON body"}`;
  return body?.result ? null : "no result in the 200 body";
}

function noErrors(errors: unknown[] | undefined): string | null {
  if (!Array.isArray(errors)) return "result.errors is not an array";
  return errors.length === 0 ? null : `${errors.length} error(s), first ${JSON.stringify(errors[0])}`;
}

function firstDiff(expected: string, actual: string): string {
  const a = expected.split("\n");
  const b = actual.split("\n");
  const i = a.findIndex((line, n) => line !== b[n]);
  const at = i === -1 ? a.length : i;
  return `line ${at + 1} differs: expected ${JSON.stringify(a[at])}, got ${JSON.stringify(b[at])}`;
}

/** RA-580a–i; runs after RA-570k, so the sub-rack RA-570i/j flipped is 'unreviewed' again. */
export async function csvRoundTripLegs(leg: LegFn, baseUrl: string, adminSession: string, userSession: string): Promise<void> {
  const expectExportStatus = async (expected: number, session?: string): Promise<string | null> => {
    const { status } = await exportCsv(baseUrl, session);
    return status === expected ? null : `status ${status} (expected ${expected})`;
  };
  await leg("RA-580a", () => expectExportStatus(401));
  await leg("RA-580b", () => expectExportStatus(403, userSession));

  let rows = 0;
  await leg("RA-580c", async () => {
    const { status, text, contentType, cache } = await exportCsv(baseUrl, adminSession);
    if (status !== 200) return `status ${status} (expected 200)`;
    if (!contentType?.startsWith("text/csv")) return `content-type "${contentType}"`;
    if (!cache?.includes("no-store")) return `Cache-Control "${cache}" lacks no-store`;
    if (text.split("\n")[0] !== CSV_HEADER) return `first line ${JSON.stringify(text.split("\n")[0])} !== CSV_HEADER`;
    if (!text.endsWith("\n")) return "body does not end with \\n";
    rows = dataLines(text).length;
    return rows >= 1 ? null : "0 data lines (expected ≥ 1 from the 0080 seed)";
  }, () => `${rows} rows`);

  await leg("RA-580d", async () => {
    const { status } = await importCsv(baseUrl, csvOf(RA580_LINES), userSession);
    return status === 403 ? null : `status ${status} (expected 403)`;
  });

  let counts = "";
  await leg("RA-580e", async () => {
    const { status, body } = await importCsv(baseUrl, csvOf(RA580_LINES), adminSession);
    const problem = importProblem(status, body) ?? noErrors(body?.result?.errors);
    if (problem) return problem;
    const { imported = -1, updated = -1 } = body?.result ?? {};
    counts = `imported=${imported} updated=${updated}`;
    return imported + updated === 4 ? null : `${counts} (expected a sum of 4)`;
  }, () => counts);

  await leg("RA-580f", async () => {
    const { status, text } = await exportCsv(baseUrl, adminSession);
    if (status !== 200) return `status ${status} (expected 200)`;
    const lines = text.split("\n");
    for (const fixture of RA580_LINES) {
      const id = fixture.slice(0, fixture.indexOf(","));
      const line = lines.find((l) => l.startsWith(`${id},`));
      if (line !== fixture) return `${id}: expected ${JSON.stringify(fixture)}, got ${JSON.stringify(line ?? null)}`;
    }
    exportBody = text;
    return null;
  });

  await leg("RA-580g", async () => {
    const body0 = needExport();
    const { status, body } = await importCsv(baseUrl, body0, adminSession);
    const problem = importProblem(status, body) ?? noErrors(body?.result?.errors);
    if (problem) return problem;
    const { imported, updated, totalRows } = body?.result ?? {};
    const n = dataLines(body0).length;
    if (imported !== 0) return `imported=${imported} (expected 0)`;
    return updated === n && totalRows === n ? null : `updated=${updated} totalRows=${totalRows} (expected ${n})`;
  });

  await leg("RA-580h", async () => {
    const body0 = needExport();
    const { status, text } = await exportCsv(baseUrl, adminSession);
    if (status !== 200) return `status ${status} (expected 200)`;
    return text === body0 ? null : firstDiff(body0, text);
  });

  await leg("RA-580i", async () => {
    const { status, body } = await importCsv(baseUrl, csvOf(RA580_NO_AIRFLOW_LINES, NO_AIRFLOW_HEADER), adminSession);
    const problem = importProblem(status, body);
    if (problem) return problem;
    const { imported, updated, errors } = body?.result ?? {};
    if (imported !== 0 || updated !== 0) return `imported=${imported} updated=${updated} (expected 0/0)`;
    const first = Array.isArray(errors) ? errors[0] : undefined;
    return first?.row === 0 && first.field === "headers" ? null : `errors[0]=${JSON.stringify(first ?? null)}`;
  });
}
