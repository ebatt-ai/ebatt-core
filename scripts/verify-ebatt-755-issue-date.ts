/**
 * EBATT-755 (DL-3, OD-4) §8.A runtime acceptance, browser-free.
 *
 *   RA-755a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with issueDate "2026-11-20T19:07:14.462Z"
 *            (the value every live title block printed) → 400 in the shipped envelope: success false,
 *            error.type validation_error, an issue whose path is ["issueDate"].
 *   RA-755b  issueDate "2026-02-30" → the same 400; "2028-02-29" (a leap day) → 200.
 *   RA-755c  localIssueDate(that instant, "Pacific/Auckland") is "2026-11-21"; prepare with it → 200 and every sheet
 *            of every sheetsByType group carries titleBlock.issueDate "2026-11-21" (TitleBlock.tsx prints it as is).
 *   RA-755d  multipart POST …/drawings (the save route) with the datetime in composeInput and no PDF parts → the
 *            same 400. Validation runs before the project read, so nothing is written.
 *
 * Fails on 4c7d06f4f: requestSchema.issueDate is z.string().min(1), so RA-755a and the "2026-02-30" half of
 * RA-755b get 200, and RA-755d gets 400 "Missing pdf_FLOOR" with no issues; src/lib/drawings/issue-date.ts does
 * not exist, so the import fails before any leg runs.
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts). No writes.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-755-issue-date
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { localIssueDate } from "../src/lib/drawings/issue-date";
import type { DrawingSheet } from "../src/lib/drawings/sheet-model";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DRAWINGS_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const BODY_SLICE = 300;
/** The value every live title block printed on 2026-11-21 (PRD §DL-3): 08:07 NZDT on the 21st. */
const LIVE_TIMESTAMP = "2026-11-20T19:07:14.462Z";
const AUCKLAND = "Pacific/Auckland";
const WANT_AUCKLAND_DATE = "2026-11-21";

interface Reply { status: number; text: string }
interface Envelope {
  success?: boolean;
  result?: { sheetsByType?: Record<string, DrawingSheet[]> };
  error?: { type?: string; message?: string; details?: { issues?: { path?: unknown[] }[] } };
}

function parse(text: string): Envelope | null {
  try {
    return JSON.parse(text) as Envelope;
  } catch {
    return null; // a non-JSON body fails the envelope checks below with the body quoted
  }
}

/** One authenticated prepare POST of cabinetBody() with `issueDate`; no retries. */
async function prepare(issueDate: string): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}/prepare`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE },
    body: JSON.stringify({ ...cabinetBody(), issueDate }),
  }, { retries: 0, label: `ebatt-755 POST drawings/prepare issueDate=${issueDate}` });
  return { status: res.status, text: res.text };
}

/** null when `r` is the shipped 400 validation envelope with an issue on issueDate; else why not. */
function refusesIssueDate(r: Reply, what: string): LegVerdict {
  const env = parse(r.text);
  const body = r.text.slice(0, BODY_SLICE);
  if (r.status !== 400) return `${what}: status ${r.status} (want 400): ${body}`;
  if (env?.success !== false || env.error?.type !== "validation_error") return `${what}: not the shipped envelope: ${body}`;
  const issues = env.error.details?.issues ?? [];
  return issues.some((i) => Array.isArray(i.path) && i.path[0] === "issueDate") ? null : `${what}: no issueDate issue: ${body}`;
}

async function leg755a(): Promise<LegVerdict> {
  return refusesIssueDate(await prepare(LIVE_TIMESTAMP), `prepare ${LIVE_TIMESTAMP}`);
}

async function leg755b(): Promise<LegVerdict> {
  const overflow = refusesIssueDate(await prepare("2026-02-30"), "prepare 2026-02-30");
  if (overflow) return overflow;
  const leap = await prepare("2028-02-29");
  return leap.status === 200 ? null : `prepare 2028-02-29: status ${leap.status}: ${leap.text.slice(0, BODY_SLICE)}`;
}

async function leg755c(): Promise<LegVerdict> {
  const date = localIssueDate(new Date(LIVE_TIMESTAMP), AUCKLAND);
  if (date !== WANT_AUCKLAND_DATE) return `localIssueDate(${LIVE_TIMESTAMP}, ${AUCKLAND}) = ${date} (want ${WANT_AUCKLAND_DATE})`;
  const r = await prepare(date);
  if (r.status !== 200) return `prepare ${date}: status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`;
  const sheets = Object.values(parse(r.text)?.result?.sheetsByType ?? {}).flat();
  if (sheets.length === 0) return `prepare ${date}: no sheets in sheetsByType`;
  const wrong = sheets.find((s) => s.titleBlock.issueDate !== date);
  return wrong ? `${wrong.sheetNo} titleBlock.issueDate ${JSON.stringify(wrong.titleBlock.issueDate)} (want ${date})` : null;
}

async function leg755d(): Promise<LegVerdict> {
  const fd = new FormData();
  fd.append("composeInput", JSON.stringify({ ...cabinetBody(), issueDate: LIVE_TIMESTAMP }));
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}`, { method: "POST", headers: { cookie: COOKIE }, body: fd },
    { retries: 0, label: "ebatt-755 POST drawings (save) with a datetime issueDate" });
  return refusesIssueDate({ status: res.status, text: res.text }, "save");
}

const probe = createProbe("[§8.A] EBATT-755 DL-3 issue date");

async function main(): Promise<void> {
  await probe.leg("755a", leg755a);
  await probe.leg("755b", leg755b);
  await probe.leg("755c", leg755c);
  await probe.leg("755d", leg755d);
  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("755-main", errorText(err));
  probe.finish();
});
