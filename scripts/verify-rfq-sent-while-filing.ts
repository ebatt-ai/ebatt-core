/**
 * EBATT-984 §8.A Runtime Acceptance — the request the page reads right after a project-linked RFQ
 * is submitted is already "submitted" with its stored recipients, before any document is filed.
 *
 * Why: `QuoteSubmitSection` used to tell the page about the submit only after the browser had filed
 * the RFQ document, so the card showed the draft preview (heading, RANK_HINT, "% match") while the
 * request had already gone to manufacturers — and for good if the filing failed. The page now learns
 * at `onSent`, before the first filing step (browser case in
 * e2e/ebatt-785-rfq-sent-to.runtime.spec.ts). This probe proves the data the card reads at that
 * moment on a real opennext/workerd preview: the submit 200 carries `submitted`/`sentAt`/`routing`
 * and the very next GET carries the stored recipients while no document row exists yet.
 *
 * Legs (browser-free; each prints `PASS  RA-562x` / `FAIL  RA-562x`; exit 1 on any FAIL):
 *   RA-562a  fixtures: vendors 978561/978562 read back as active battery vendors from local D1, and
 *            FIXTURE.projectId reads back owned by FIXTURE.userId.
 *   RA-562b  POST /api/v1/quotes with projectId FIXTURE.projectId → 201; GET the quote returns
 *            status "draft", the same projectId and result.recipients: [].
 *   RA-562c  POST /api/v1/quotes/<b>/submit → 200; the response's result.quote.status is
 *            "submitted", result.quote.sentAt is a number, result.quote.projectId is the fixture
 *            project and result.routing is an object.
 *   RA-562d  the request the page reads next: GET the quote returns status "submitted", a numeric
 *            sentAt and result.recipients containing both vendors as { kind: "manufacturer" }; and
 *            local D1 holds zero rfq_schedule_documents rows for the quote and zero doc_register
 *            rows in the fixture project titled `RFQ — <id>`.
 *   RA-562z  cleanup: the quote's rows (children first) and the two vendors are deleted, and the
 *            fixture project still reads back.
 *
 * Falsifiability: a submit that stopped flipping the status or writing the junction rows before
 * returning fails RA-562c and RA-562d. The rendered half is the held-filing browser case: with the
 * `onSent` call removed the card keeps the draft heading and RANK_HINT while the save request is
 * held, so that case fails.
 *
 * Never self-skips: a non-local BASE_URL fails every leg before seeding, and a missing
 * E2E_SESSION_COOKIE fails every leg with the seed command named. A FAIL prints statuses, ids and
 * scalar fields only, never a response body. Only rows this run created are deleted.
 *
 * `seed()` and `cleanup()` are exported; `main()` runs only when this file is executed directly.
 *
 * Usage (local D1 migrated and seeded with scripts/seed-runtime-acceptance-e2e.ts, `npm run preview`
 * on 8788): BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<seed output> npm run verify -- rfq-sent-while-filing
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";

/** Local preview only: the probe seeds and deletes rows in this checkout's local D1. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const QUOTES_PATH = "/api/v1/quotes";
const RFQ_TITLE_PREFIX = "RFQ — ";
const VENDOR_A = { id: 978561, name: "EBATT-984 vendor A" };
const VENDOR_B = { id: 978562, name: "EBATT-984 vendor B" };
const ALL_VENDORS = [VENDOR_A, VENDOR_B];
const SUBMIT_TITLE = "RA-984 sent-while-filing RFQ";
const LEG_IDS = ["562a", "562b", "562c", "562d", "562z"];

const probe = createProbe("EBATT-984");
/** Quote ids this run created; cleanup deletes exactly these. */
const createdQuoteIds: string[] = [];

/** Untyped response JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;
interface Resp {
  status: number;
  json: Json | null;
}

/** True when BASE_URL points at the local preview the probe may seed. */
function isLocalTarget(): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(BASE_URL).hostname);
  } catch {
    return false;
  }
}

/** One request as the fixture user; a non-JSON body leaves `json` null. */
async function call(method: string, path: string, body?: unknown): Promise<Resp> {
  const headers: Record<string, string> = { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-984 ${method} ${path}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // An HTML error page: legs assert on the status instead.
    json = null;
  }
  return { status: res.status, json };
}

/** The response's error code, for a FAIL line that names the refusal without echoing the body. */
function codeOf(r: Resp): string {
  return String(r.json?.error?.code ?? "none");
}

/** SQL list of every reserved vendor id. */
function vendorIds(): string {
  return ALL_VENDORS.map((v) => sqlInt(v.id)).join(", ");
}

/** SQL list of every reserved vendor name. */
function vendorNames(): string {
  return ALL_VENDORS.map((v) => sqlLit(v.name)).join(", ");
}

/** INSERTs one battery vendor with the EBATT-773 profile columns (active, accepts RFQs). */
function vendorSql(v: { id: number; name: string }): string {
  const id = sqlInt(v.id);
  return `INSERT INTO manufacturers (id, name, country, vendor_type)
  VALUES (${id}, ${sqlLit(v.name)}, ${sqlLit("XX")}, ${sqlLit("battery")});
INSERT INTO manufacturer_profiles (manufacturer_id, accepts_rfq, profile_status, chemistries_offered,
  voltage_ranges, min_capacity_ah, max_capacity_ah)
  VALUES (${id}, 1, ${sqlLit("active")}, ${sqlLit('["VRLA"]')}, ${sqlLit("[48]")}, 50, 500);`;
}

/** Deletes the reserved vendors, children first. */
function deleteFixtures(): void {
  runSqlite(`DELETE FROM quote_request_manufacturers WHERE manufacturer_id IN (${vendorIds()});
DELETE FROM manufacturer_profiles WHERE manufacturer_id IN
  (SELECT id FROM manufacturers WHERE id IN (${vendorIds()}) OR name IN (${vendorNames()}));
DELETE FROM manufacturers WHERE id IN (${vendorIds()}) OR name IN (${vendorNames()});`);
}

/** Deletes leftovers of an aborted earlier run, then seeds vendors A and B. */
export function seed(): void {
  deleteFixtures();
  runSqlite(`${vendorSql(VENDOR_A)}
${vendorSql(VENDOR_B)}`);
}

/** Deletes this run's quote rows (children first), then the reserved fixtures when `fixtures` is set. */
export function cleanup(fixtures = true): void {
  if (createdQuoteIds.length > 0) {
    const ids = createdQuoteIds.map(sqlLit).join(", ");
    runSqlite(`DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${ids});
DELETE FROM rfq_invitations WHERE rfq_id IN (${ids});
DELETE FROM rfq_schedule_documents WHERE quote_request_id IN (${ids});
DELETE FROM quote_requests WHERE id IN (${ids});`);
  }
  if (fixtures) deleteFixtures();
}

/** True when `list` holds an entry with exactly this kind, id and name. */
function hasEntry(list: Json[], kind: string, id: string, name: string): boolean {
  return list.some((e) => e.kind === kind && e.id === id && e.name === name);
}

async function fixturesLeg(seedError: string | null): Promise<LegVerdict> {
  if (seedError) return `seed() failed: ${seedError}`;
  const vendors = runSqlite(`SELECT m.id FROM manufacturers m
  JOIN manufacturer_profiles p ON p.manufacturer_id = m.id
  WHERE m.id IN (${sqlInt(VENDOR_A.id)}, ${sqlInt(VENDOR_B.id)}) AND m.vendor_type = 'battery'
    AND p.accepts_rfq = 1 AND p.profile_status = 'active'`);
  if (vendors.length !== 2) {
    return `${vendors.length} of vendors ${VENDOR_A.id}/${VENDOR_B.id} read back, expected 2`;
  }
  const projects = runSqlite(`SELECT id FROM project_contexts
  WHERE id = ${sqlLit(FIXTURE.projectId)} AND user_id = ${sqlLit(FIXTURE.userId)}`);
  return projects.length === 1 ? null : `fixture project ${FIXTURE.projectId} is not owned by the fixture user`;
}

async function draftLeg(): Promise<{ id: string; verdict: LegVerdict }> {
  const created = await call("POST", QUOTES_PATH, {
    title: SUBMIT_TITLE,
    sourceType: "manual",
    quantity: 1,
    projectId: FIXTURE.projectId,
  });
  const id = created.json?.result?.id;
  if (created.status !== HTTP_CREATED || typeof id !== "string") {
    return { id: "", verdict: `POST ${QUOTES_PATH} → ${created.status}, error.code ${codeOf(created)}` };
  }
  createdQuoteIds.push(id);
  const read = await call("GET", `${QUOTES_PATH}/${encodeURIComponent(id)}`);
  if (read.status !== HTTP_OK) return { id, verdict: `GET status ${read.status}, error.code ${codeOf(read)}` };
  const quote = read.json?.result?.quote;
  if (quote?.status !== "draft") return { id, verdict: `status is ${String(quote?.status)}, expected draft` };
  if (quote?.projectId !== FIXTURE.projectId) return { id, verdict: `projectId is ${String(quote?.projectId)}` };
  const recipients: unknown = read.json?.result?.recipients;
  return {
    id,
    verdict: Array.isArray(recipients) && recipients.length === 0
      ? null
      : `result.recipients is ${Array.isArray(recipients) ? `${recipients.length} entries` : "not an array"} on a draft`,
  };
}

async function submitLeg(quoteId: string): Promise<LegVerdict> {
  const r = await call("POST", `${QUOTES_PATH}/${encodeURIComponent(quoteId)}/submit`);
  if (r.status !== HTTP_OK) return `submit status ${r.status}, error.code ${codeOf(r)}`;
  const quote = r.json?.result?.quote;
  if (quote?.status !== "submitted") return `result.quote.status is ${String(quote?.status)}, expected submitted`;
  if (typeof quote?.sentAt !== "number") return `result.quote.sentAt is ${typeof quote?.sentAt}, expected a number`;
  if (quote?.projectId !== FIXTURE.projectId) return `result.quote.projectId is ${String(quote?.projectId)}`;
  const routing: unknown = r.json?.result?.routing;
  return routing !== null && typeof routing === "object" && !Array.isArray(routing)
    ? null
    : `result.routing is ${routing === null ? "null" : typeof routing}, expected an object`;
}

async function nextReadLeg(quoteId: string): Promise<LegVerdict> {
  const r = await call("GET", `${QUOTES_PATH}/${encodeURIComponent(quoteId)}`);
  if (r.status !== HTTP_OK) return `GET status ${r.status}, error.code ${codeOf(r)}`;
  const quote = r.json?.result?.quote;
  if (quote?.status !== "submitted") return `status is ${String(quote?.status)}, expected submitted`;
  if (typeof quote?.sentAt !== "number") return `sentAt is ${typeof quote?.sentAt}, expected a number`;
  const list: unknown = r.json?.result?.recipients;
  if (!Array.isArray(list)) {
    return `result.recipients is ${list === undefined ? "undefined" : typeof list}`;
  }
  for (const v of ALL_VENDORS) {
    if (!hasEntry(list as Json[], "manufacturer", String(v.id), v.name)) {
      return `vendor ${v.id} not in ${list.length} recipient(s)`;
    }
  }
  const scheduleRows = runSqlite(`SELECT COUNT(*) AS n FROM rfq_schedule_documents
  WHERE quote_request_id = ${sqlLit(quoteId)}`);
  const schedules = Number(scheduleRows[0]?.n);
  if (schedules !== 0) return `${schedules} rfq_schedule_documents row(s) exist before the read`;
  const docRows = runSqlite(`SELECT COUNT(*) AS n FROM doc_register
  WHERE project_id = ${sqlLit(FIXTURE.projectId)} AND title = ${sqlLit(`${RFQ_TITLE_PREFIX}${quoteId}`)}`);
  const docs = Number(docRows[0]?.n);
  return docs === 0 ? null : `${docs} doc_register row(s) titled \`RFQ — ${quoteId}\` exist before the read`;
}

/** Deletes this run's rows and the vendors; the fixture project must still be there. */
function cleanupLeg(): LegVerdict {
  cleanup();
  const vendors = runSqlite(`SELECT id FROM manufacturers WHERE id IN (${vendorIds()})`);
  if (vendors.length !== 0) return `${vendors.length} reserved vendor(s) survived cleanup`;
  const projects = runSqlite(`SELECT id FROM project_contexts WHERE id = ${sqlLit(FIXTURE.projectId)}`);
  return projects.length === 1 ? null : `fixture project ${FIXTURE.projectId} disappeared with the cleanup`;
}

async function legs(seedError: string | null): Promise<void> {
  await probe.leg("562a", () => fixturesLeg(seedError));

  let quoteId = "";
  await probe.leg("562b", async (): Promise<LegVerdict> => {
    const draft = await draftLeg();
    quoteId = draft.id;
    return draft.verdict;
  });
  const noQuote = "prerequisite RA-562b (quote id) failed";

  await probe.leg("562c", async (): Promise<LegVerdict> => (quoteId ? submitLeg(quoteId) : noQuote));
  await probe.leg("562d", async (): Promise<LegVerdict> => (quoteId ? nextReadLeg(quoteId) : noQuote));
  await probe.leg("562z", async (): Promise<LegVerdict> => cleanupLeg());
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-984 RFQ sent-while-filing against ${BASE_URL}`);
  if (!isLocalTarget()) {
    const detail = `BASE_URL ${BASE_URL} is not localhost/127.0.0.1 — this probe seeds local D1 and never runs elsewhere`;
    for (const id of LEG_IDS) probe.fail(id, detail);
    return;
  }
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const id of LEG_IDS) probe.fail(id, detail);
    return;
  }
  let seeded = false;
  let seedError: string | null = null;
  try {
    seed();
    seeded = true;
  } catch (err) {
    seedError = errorText(err);
  }
  try {
    await legs(seedError);
  } finally {
    try {
      cleanup(seeded);
    } catch (err) {
      // Logged, never thrown past finish(): a cleanup error must not hide the leg verdicts.
      console.error(`[EBATT-984] cleanup failed: ${errorText(err)}`);
    }
  }
}

if (process.argv[1] && /verify-rfq-sent-while-filing(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("984-main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
