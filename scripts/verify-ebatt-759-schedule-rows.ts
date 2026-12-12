/**
 * EBATT-759 (DL-8) §8.A runtime acceptance, browser-free: every schedule row lines up under its header.
 *
 *   RA-759a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with cabinetBody() → 200 in the shipped
 *            envelope (result.sheetsByType); FLOOR has sheets S-01 and S-02.
 *   RA-759b  S-02 bom[0].cells is the five-column BOM header; every row's column count (Σ spans, else
 *            cells.length) is 5; every present spans has cells.length entries, each a positive integer.
 *   RA-759c  S-02's floor-loading row (cells[0] "indicative — structural verification by others") has spans [4, 1];
 *            the "Per-cabinet payload" row has spans [1, 3, 1] (amendment A1) and cells[1] starts with "rated " or
 *            "rating by vendor".
 *   RA-759d  S-01 bomTitle is "Equipment schedule"; S-01 bom[0].cells is ["Tag", "Type", "Footprint (mm)", "Role"];
 *            S-02 has no bomTitle (JSON drops the undefined key).
 *   RA-759e  for every sheet of FLOOR and ELEVATION_2D, in each of its bom and electrical tables, every row's
 *            column count equals row 0's.
 *
 * On b0eaf8cbb RA-759b, c, d and e fail: the S-02 BOM rows count 5, 5, 4 and 2 columns, carry no spans, and S-01
 * has no bomTitle. Every expected literal is hoisted here; nothing is imported from src/.
 *
 * Writes nothing: prepare peeks doc numbers and files no document, no R2 object and no project update. Needs the
 * FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts).
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-759-schedule-rows
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PREPARE_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings/prepare`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const BOM_HEADER = ["Item", "Description", "Qty", "Unit wt (kg)", "Total wt (kg)"];
const BOM_COLUMNS = BOM_HEADER.length;
const SCHEDULE_HEADER = ["Tag", "Type", "Footprint (mm)", "Role"];
const EQUIPMENT_SCHEDULE_TITLE = "Equipment schedule";
const FLOOR_LOADING_LABEL = "indicative — structural verification by others";
const FLOOR_LOADING_SPANS = [4, 1];
const PAYLOAD_LABEL = "Per-cabinet payload";
const PAYLOAD_SPANS = [1, 3, 1];
const PAYLOAD_REMARK_PREFIXES = ["rated ", "rating by vendor"];
const TABLES = ["bom", "electrical"] as const;
const ALIGNED_TYPES = ["FLOOR", "ELEVATION_2D"] as const;

interface Row { cells?: unknown; spans?: unknown }
interface Sheet { sheetNo?: string; bomTitle?: unknown; bom?: Row[]; electrical?: Row[] }
type SheetsByType = Partial<Record<string, Sheet[]>>;

const st: { sheets: SheetsByType | null; reason: string } = { sheets: null, reason: "not called" };

const firstFailure = (checks: [boolean, string][]): LegVerdict => checks.find(([ok]) => !ok)?.[1] ?? null;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const cellsOf = (row: Row): string[] => (Array.isArray(row.cells) ? (row.cells as string[]) : []);

/** Σ spans when the row carries them, else its cell count. */
function columnCount(row: Row): number {
  return Array.isArray(row.spans)
    ? (row.spans as unknown[]).reduce<number>((a, b) => a + (typeof b === "number" ? b : 0), 0)
    : cellsOf(row).length;
}

/** A present spans must have one positive integer per cell. */
const spansValid = (row: Row): boolean =>
  row.spans === undefined ||
  (Array.isArray(row.spans) && row.spans.length === cellsOf(row).length &&
    row.spans.every((s) => Number.isInteger(s) && (s as number) > 0));

const floorSheet = (sheetNo: string): Sheet | undefined => st.sheets?.FLOOR?.find((s) => s.sheetNo === sheetNo);

/** RA-759a/b/c/d need the prepare response; a missing one is this leg's FAIL, not a throw. */
function needSheet(sheetNo: string): Sheet | string {
  if (!st.sheets) return `missing the prepare sheets (${st.reason})`;
  return floorSheet(sheetNo) ?? `FLOOR has no ${sheetNo} sheet`;
}

async function leg759a(): Promise<LegVerdict> {
  st.reason = "prepare threw or did not answer";
  const res = await probeFetch(`${BASE_URL}${PREPARE_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: COOKIE },
    body: JSON.stringify(cabinetBody()),
  }, { retries: 0, label: "ebatt-759 POST drawings/prepare" });
  if (res.status !== 200) return (st.reason = `prepare status ${res.status}`);
  const body = JSON.parse(res.text) as { success?: boolean; result?: { sheetsByType?: SheetsByType } };
  const by = body.result?.sheetsByType;
  if (body.success !== true || !by) return (st.reason = "prepare 200 without success and result.sheetsByType");
  st.sheets = by;
  const nos = (by.FLOOR ?? []).map((s) => s.sheetNo);
  return firstFailure([[nos.includes("S-01") && nos.includes("S-02"), `FLOOR sheets ${JSON.stringify(nos)} (want S-01 and S-02)`]]);
}

async function leg759b(): Promise<LegVerdict> {
  const s02 = needSheet("S-02");
  if (typeof s02 === "string") return s02;
  const rows = s02.bom ?? [];
  if (rows.length === 0) return "S-02 has no bom rows";
  return firstFailure([
    [same(cellsOf(rows[0]), BOM_HEADER), `S-02 bom row 0 cells ${JSON.stringify(rows[0].cells)} (want ${JSON.stringify(BOM_HEADER)})`],
    ...rows.map((r, i): [boolean, string] =>
      [columnCount(r) === BOM_COLUMNS, `S-02 bom row ${i} counts ${columnCount(r)} columns (want ${BOM_COLUMNS})`]),
    ...rows.map((r, i): [boolean, string] =>
      [spansValid(r), `S-02 bom row ${i} spans ${JSON.stringify(r.spans)} do not give one positive integer per cell`]),
  ]);
}

async function leg759c(): Promise<LegVerdict> {
  const s02 = needSheet("S-02");
  if (typeof s02 === "string") return s02;
  const rows = s02.bom ?? [];
  const loading = rows.findIndex((r) => cellsOf(r)[0] === FLOOR_LOADING_LABEL);
  const payload = rows.findIndex((r) => cellsOf(r)[0] === PAYLOAD_LABEL);
  if (loading < 0 || payload < 0) return `S-02 bom lacks the floor-loading (${loading}) or payload (${payload}) row`;
  const remark = String(cellsOf(rows[payload])[1] ?? "");
  return firstFailure([
    [same(rows[loading].spans, FLOOR_LOADING_SPANS),
      `S-02 bom row ${loading} (floor loading) spans ${JSON.stringify(rows[loading].spans)} (want ${JSON.stringify(FLOOR_LOADING_SPANS)})`],
    [same(rows[payload].spans, PAYLOAD_SPANS),
      `S-02 bom row ${payload} (payload) spans ${JSON.stringify(rows[payload].spans)} (want ${JSON.stringify(PAYLOAD_SPANS)})`],
    [PAYLOAD_REMARK_PREFIXES.some((p) => remark.startsWith(p)),
      `S-02 bom row ${payload} (payload) cells[1] does not start with ${PAYLOAD_REMARK_PREFIXES.map((p) => `"${p}"`).join(" or ")}`],
  ]);
}

async function leg759d(): Promise<LegVerdict> {
  const s01 = needSheet("S-01");
  if (typeof s01 === "string") return s01;
  const s02 = floorSheet("S-02");
  return firstFailure([
    [s01.bomTitle === EQUIPMENT_SCHEDULE_TITLE, `S-01 bomTitle ${JSON.stringify(s01.bomTitle)} (want "${EQUIPMENT_SCHEDULE_TITLE}")`],
    [same(cellsOf(s01.bom?.[0] ?? {}), SCHEDULE_HEADER),
      `S-01 bom row 0 cells ${JSON.stringify(s01.bom?.[0]?.cells)} (want ${JSON.stringify(SCHEDULE_HEADER)})`],
    [s02 !== undefined && s02.bomTitle === undefined, `S-02 bomTitle ${JSON.stringify(s02?.bomTitle)} (want absent)`],
  ]);
}

async function leg759e(): Promise<LegVerdict> {
  if (!st.sheets) return `missing the prepare sheets (${st.reason})`;
  const checks: [boolean, string][] = [];
  for (const type of ALIGNED_TYPES) {
    for (const sheet of st.sheets[type] ?? []) {
      for (const table of TABLES) {
        const rows = sheet[table];
        if (!rows || rows.length === 0) continue;
        const want = columnCount(rows[0]);
        rows.forEach((r, i) => checks.push([columnCount(r) === want,
          `${type} ${sheet.sheetNo} ${table} row ${i} counts ${columnCount(r)} columns (row 0 counts ${want})`]));
      }
    }
  }
  return firstFailure(checks);
}

const probe = createProbe("[§8.A] EBATT-759 DL-8 schedule rows");

async function main(): Promise<void> {
  await probe.leg("759a", leg759a);
  await probe.leg("759b", leg759b);
  await probe.leg("759c", leg759c);
  await probe.leg("759d", leg759d);
  await probe.leg("759e", leg759e);
  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("759-main", errorText(err));
  probe.finish();
});
