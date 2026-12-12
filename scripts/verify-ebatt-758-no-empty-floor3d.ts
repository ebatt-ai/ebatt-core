/**
 * EBATT-758 (DL-7) §8.A runtime acceptance, browser-free: without a snapshot there is no FLOOR3D document.
 *
 *   RA-758a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with cabinetBody() (no snapshot) → 200;
 *            docNumbers keys are exactly ELEVATION_2D and FLOOR; sheetsByType.FLOOR3D is []; FLOOR has ≥ 2 sheets
 *            and ELEVATION_2D ≥ 1; the raw response contains neither "P08" nor "Snapshot not captured".
 *   RA-758b  record the project's doc_register counts per doc_type, then a full-mode multipart POST …/drawings with
 *            pdf_FLOOR, pdf_ELEVATION_2D, composeInput and expectedDocNumbers, and no pdf_FLOOR3D → 2xx with
 *            drawings[].docType exactly ["FLOOR", "ELEVATION_2D"].
 *   RA-758c  the same save plus a stray pdf_FLOOR3D part (what a pre-change browser tab sends), and no
 *            expectedDocNumbers (the numbers advanced in 758b; the field is best-effort) → 2xx, drawings exactly
 *            ["FLOOR", "ELEVATION_2D"].
 *   RA-758d  the register counts read FLOOR +2, ELEVATION_2D +2 and FLOOR3D +0 against 758b's baseline.
 *   RA-758e  GET /api/v1/projects/{FIXTURE.projectId} → 200; drawingSet.floor3dDocId is null and floorDocId /
 *            elevationDocId equal the docRegisterIds RA-758c saved.
 *
 * Each leg fails on 775308430: the composer emits 3D-01 with the P08 note and prepare numbers FLOOR3D (a); the
 * save without the FLOOR3D part is a 400 "Missing pdf_FLOOR3D" (b); the stray part is filed (c, d); and
 * floor3dDocId is set (e).
 *
 * Every PDF part carries a per-run nonce and its leg and doc type: saveGeneratedDocument returns the existing row
 * for the same bytes, project and doc type within 30 s (src/lib/doc-register/save.ts:37), which would turn a
 * second save into +0.
 *
 * Writes, as the FIXTURE user on FIXTURE.projectId: four S0 doc_register rows (FLOOR and ELEVATION_2D, twice) with
 * their doc_versions, revision_events and R2 objects, one R2 compose-input object, and two drawingSet updates.
 * Reads the local D1 file (runSqlite) for the counts. Needs the FIXTURE session from shared leg 0250
 * (scripts/seed-design-studio-e2e.ts).
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-758-no-empty-floor3d
 */
import { randomUUID } from "node:crypto";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PROJECT_PATH = `/api/v1/projects/${FIXTURE.projectId}`;
const DRAWINGS_PATH = `${PROJECT_PATH}/drawings`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const BODY_SLICE = 300;
const RUN_NONCE = randomUUID();
/** The issued types in issuedDocOrder order, and the same set sorted (Object.keys of docNumbers). */
const ISSUED = ["FLOOR", "ELEVATION_2D"] as const;
const ISSUED_SORTED = ["ELEVATION_2D", "FLOOR"];
const MIN_FLOOR_SHEETS = 2;
const MIN_ELEVATION_SHEETS = 1;
const FORBIDDEN_TEXT = ["P08", "Snapshot not captured"];
/** Two full-mode saves, each filing FLOOR and ELEVATION_2D once; FLOOR3D never. */
const EXPECTED_DELTA: Record<string, number> = { FLOOR: 2, ELEVATION_2D: 2, FLOOR3D: 0 };

interface Reply { status: number; text: string }
interface CallInit { method: "GET" | "POST"; body?: BodyInit; headers?: Record<string, string> }
type DocType = "FLOOR" | "ELEVATION_2D" | "FLOOR3D";
interface Saved { docType?: string; docRegisterId?: string }

const st: {
  docNumbers: Record<string, string> | null;
  baseline: Map<string, number> | null;
  savedC: Partial<Record<DocType, string>>;
  reason: string;
} = { docNumbers: null, baseline: null, savedC: {}, reason: "not called" };

const firstFailure = (checks: [boolean, string][]): LegVerdict => checks.find(([ok]) => !ok)?.[1] ?? null;
const result = <T>(text: string): T | undefined => (JSON.parse(text) as { result?: T }).result;

/** A distinct minimal PDF per run, leg and doc type, so the 30 s idempotency window never merges two saves. */
const pdfPart = (leg: string, docType: DocType): Blob =>
  new Blob([`%PDF-1.4\n%EBATT-758 RA-758${leg} ${docType} ${RUN_NONCE}\n`], { type: "application/pdf" });

/** Rows per doc_type in the local D1 register for the FIXTURE project; a missing type reads 0. */
function registerCounts(): Map<string, number> {
  const rows = runSqlite(
    `SELECT doc_type AS t, COUNT(*) AS n FROM doc_register WHERE project_id = ${sqlLit(FIXTURE.projectId)} GROUP BY doc_type`,
  );
  return new Map(rows.map((r) => [String(r.t), Number(r.n)]));
}

/** One authenticated request, fully buffered; no retries (a retried save would file twice). */
async function call(path: string, init: CallInit, label: string): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${path}`, { ...init, headers: { ...init.headers, cookie: COOKIE } },
    { retries: 0, label: `ebatt-758 ${label}` });
  return { status: res.status, text: res.text };
}

/** A full-mode save: one part per type in `parts`, the compose input, and optionally the prepare peek. */
async function save(leg: string, parts: DocType[], withExpected: boolean): Promise<Reply> {
  const fd = new FormData();
  for (const t of parts) fd.append(`pdf_${t}`, pdfPart(leg, t), `${t}.pdf`);
  fd.append("composeInput", JSON.stringify(cabinetBody()));
  if (withExpected) fd.append("expectedDocNumbers", JSON.stringify(st.docNumbers));
  return call(DRAWINGS_PATH, { method: "POST", body: fd }, `POST drawings (RA-758${leg})`);
}

/** The saved docTypes in response order, or a failure reason. */
function savedTypes(r: Reply): Saved[] | string {
  if (r.status < 200 || r.status >= 300) return `save status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`;
  const drawings = result<{ drawings?: Saved[] }>(r.text)?.drawings;
  return Array.isArray(drawings) ? drawings : "save 2xx without result.drawings";
}

const typesOf = (ds: Saved[]): string => JSON.stringify(ds.map((d) => d.docType));

async function leg758a(): Promise<LegVerdict> {
  const r = await call(`${DRAWINGS_PATH}/prepare`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cabinetBody()),
  }, "POST drawings/prepare");
  if (r.status !== 200) return (st.reason = `prepare status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`);
  const res = result<{ docNumbers?: Record<string, string>; sheetsByType?: Partial<Record<DocType, unknown[]>> }>(r.text);
  if (!res?.docNumbers || !res.sheetsByType) return (st.reason = "prepare 200 without docNumbers or sheetsByType");
  st.docNumbers = res.docNumbers;
  const keys = Object.keys(res.docNumbers).sort();
  const by = res.sheetsByType;
  return firstFailure([
    [JSON.stringify(keys) === JSON.stringify(ISSUED_SORTED), `docNumbers keys ${JSON.stringify(keys)} (want ${JSON.stringify(ISSUED_SORTED)})`],
    [Array.isArray(by.FLOOR3D) && by.FLOOR3D.length === 0, `sheetsByType.FLOOR3D has ${by.FLOOR3D?.length ?? "no"} sheets (want [])`],
    [(by.FLOOR?.length ?? 0) >= MIN_FLOOR_SHEETS, `FLOOR has ${by.FLOOR?.length ?? 0} sheets (want ≥ ${MIN_FLOOR_SHEETS})`],
    [(by.ELEVATION_2D?.length ?? 0) >= MIN_ELEVATION_SHEETS,
      `ELEVATION_2D has ${by.ELEVATION_2D?.length ?? 0} sheets (want ≥ ${MIN_ELEVATION_SHEETS})`],
    ...FORBIDDEN_TEXT.map((t): [boolean, string] => [!r.text.includes(t), `prepare response contains "${t}"`]),
  ]);
}

async function leg758b(): Promise<LegVerdict> {
  if (!st.docNumbers) return `missing the prepare docNumbers (${st.reason})`;
  st.baseline = registerCounts();
  const saved = savedTypes(await save("b", [...ISSUED], true));
  if (typeof saved === "string") return saved;
  return firstFailure([[typesOf(saved) === JSON.stringify(ISSUED), `saved ${typesOf(saved)} (want ${JSON.stringify(ISSUED)})`]]);
}

async function leg758c(): Promise<LegVerdict> {
  if (!st.baseline) return "missing RA-758b's register baseline";
  const saved = savedTypes(await save("c", [...ISSUED, "FLOOR3D"], false));
  if (typeof saved === "string") return saved;
  for (const d of saved) if (d.docType && d.docRegisterId) st.savedC[d.docType as DocType] = d.docRegisterId;
  return firstFailure([[typesOf(saved) === JSON.stringify(ISSUED), `saved ${typesOf(saved)} (want ${JSON.stringify(ISSUED)})`]]);
}

async function leg758d(): Promise<LegVerdict> {
  const base = st.baseline;
  if (!base) return "missing RA-758b's register baseline";
  const now = registerCounts();
  const delta = (t: string): number => (now.get(t) ?? 0) - (base.get(t) ?? 0);
  const got = Object.keys(EXPECTED_DELTA).map((t) => `${t} +${delta(t)}`).join(", ");
  return firstFailure([[Object.entries(EXPECTED_DELTA).every(([t, n]) => delta(t) === n),
    `register deltas ${got} (want FLOOR +2, ELEVATION_2D +2, FLOOR3D +0)`]]);
}

async function leg758e(): Promise<LegVerdict> {
  if (!st.savedC.FLOOR || !st.savedC.ELEVATION_2D) return "missing RA-758c's saved docRegisterIds";
  const r = await call(PROJECT_PATH, { method: "GET" }, "GET project");
  if (r.status !== 200) return `project status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`;
  const ds = result<{ project?: { drawingSet?: Record<string, unknown> | null } }>(r.text)?.project?.drawingSet;
  if (!ds) return "project 200 without project.drawingSet";
  return firstFailure([
    [ds.floor3dDocId === null, `drawingSet.floor3dDocId ${JSON.stringify(ds.floor3dDocId)} (want null)`],
    [ds.floorDocId === st.savedC.FLOOR, `drawingSet.floorDocId ${String(ds.floorDocId)} (want ${st.savedC.FLOOR})`],
    [ds.elevationDocId === st.savedC.ELEVATION_2D,
      `drawingSet.elevationDocId ${String(ds.elevationDocId)} (want ${st.savedC.ELEVATION_2D})`],
  ]);
}

const probe = createProbe("[§8.A] EBATT-758 DL-7 no empty FLOOR3D");

async function main(): Promise<void> {
  await probe.leg("758a", leg758a);
  await probe.leg("758b", leg758b);
  await probe.leg("758c", leg758c);
  await probe.leg("758d", leg758d);
  await probe.leg("758e", leg758e);
  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("758-main", errorText(err));
  probe.finish();
});
