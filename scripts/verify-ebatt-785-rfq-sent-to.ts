/**
 * EBATT-785 §8.A Runtime Acceptance — the "Request Routing" card shows who the RFQ went to
 * (walkthrough Q5).
 *
 * Why: after submit, GET /api/v1/quotes/{id} returned no recipients, so a reloaded quote page printed
 * "Match data not available.". The route now returns `result.recipients`, read by listRfqRecipients
 * from the rows submit stored (rfq_invitations ∪ quote_request_manufacturers); matching is not
 * re-run. This probe proves it on a real opennext/workerd preview.
 *
 * Legs (browser-free; each prints `PASS  RA-785x` / `FAIL  RA-785x`; exit 1 on any FAIL):
 *   RA-785a  E2E_SESSION_COOKIE is set; vendors 978501, 978502 and organisation org_ebatt785 read
 *            back from local D1.
 *   RA-785b  POST /api/v1/quotes { title, sourceType: "manual", quantity: 1 } → 201;
 *            GET /api/v1/quotes/<b> → 200 with result.recipients an empty array (a draft).
 *   RA-785c  POST /api/v1/quotes/<b>/submit → 200; local D1 holds a quote_request_manufacturers row
 *            for (<b>, 978501) and one for (<b>, 978502).
 *   RA-785d  GET /api/v1/quotes/<b> → 200; result.recipients contains both vendors as
 *            { kind: "manufacturer", id, name }; every name is non-empty; no kind:id pair repeats.
 *   RA-785e  stored rows, not a re-match: seed vendor 978503 after the submit and insert one
 *            rfq_invitations row (<b>, org_ebatt785) with an id this run records. GET <b> lists
 *            { kind: "invitation", id: <that id>, name: "EBATT-785 publisher" }, never 978503 and
 *            never the org id. Control: a fresh draft's POST /match lists 978503, so a re-run
 *            would have added it.
 *
 * Falsifiability: with the route change reverted, RA-785b, d and e fail (result.recipients is
 * undefined). A fix that re-runs matching fails RA-785e (978503 appears, the invitation does not); a
 * fix that reads only quote_request_manufacturers fails RA-785e (no invitation).
 *
 * Never self-skips: a missing E2E_SESSION_COOKIE fails every leg, and a leg whose prerequisite (the
 * quote id) is missing fails and names it. A FAIL prints statuses, ids and scalar fields only, never
 * a response body. Cleanup deletes only what this run created: the quote rows by recorded id, then
 * vendors 978501-978503 and org_ebatt785 when this run seeded them.
 *
 * `seed()` and `cleanup()` are exported; `main()` runs only when this file is executed directly.
 *
 * Usage (local D1 migrated and seeded with scripts/seed-runtime-acceptance-e2e.ts, `npm run preview`
 * on 8788): BASE_URL=http://localhost:8788 npm run verify -- ebatt-785-rfq-sent-to
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const QUOTES_PATH = "/api/v1/quotes";
const VENDOR_A = { id: 978501, name: "EBATT-785 vendor A" };
const VENDOR_B = { id: 978502, name: "EBATT-785 vendor B" };
const VENDOR_C = { id: 978503, name: "EBATT-785 vendor C" };
const ALL_VENDORS = [VENDOR_A, VENDOR_B, VENDOR_C];
const ORG = { id: "org_ebatt785", slug: "ebatt-785-publisher", name: "EBATT-785 publisher" };
const SUBMIT_TITLE = "RA-785 sent-to RFQ";
const CONTROL_TITLE = "RA-785 control draft";
const LEG_IDS = ["785a", "785b", "785c", "785d", "785e"];

const probe = createProbe("EBATT-785");
/** Quote ids this run created; cleanup deletes exactly these. */
const createdQuoteIds: string[] = [];

/** Untyped response JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;
interface Resp {
  status: number;
  json: Json | null;
}

/** One request as the fixture user; a non-JSON body leaves `json` null. */
async function call(method: string, path: string, body?: unknown): Promise<Resp> {
  const headers: Record<string, string> = { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-785 ${method} ${path}` },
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

/** Deletes the reserved vendors and organisation, children first. */
function deleteFixtures(): void {
  runSqlite(`DELETE FROM quote_request_manufacturers WHERE manufacturer_id IN (${vendorIds()});
DELETE FROM manufacturer_profiles WHERE manufacturer_id IN
  (SELECT id FROM manufacturers WHERE id IN (${vendorIds()}) OR name IN (${vendorNames()}));
DELETE FROM manufacturers WHERE id IN (${vendorIds()}) OR name IN (${vendorNames()});
DELETE FROM rfq_invitations WHERE invitee_org_id = ${sqlLit(ORG.id)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG.id)} OR slug = ${sqlLit(ORG.slug)};`);
}

/** Deletes leftovers of an aborted earlier run, then seeds vendors A and B and the organisation. */
export function seed(): void {
  deleteFixtures();
  runSqlite(`${vendorSql(VENDOR_A)}
${vendorSql(VENDOR_B)}
INSERT INTO organisations (id, slug, kind, name)
  VALUES (${sqlLit(ORG.id)}, ${sqlLit(ORG.slug)}, ${sqlLit("business")}, ${sqlLit(ORG.name)});`);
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

/** POST a manual draft; records its id for cleanup. */
async function createQuote(title: string): Promise<{ id?: string; reason?: string }> {
  const r = await call("POST", QUOTES_PATH, { title, sourceType: "manual", quantity: 1 });
  const id = r.json?.result?.id;
  if (r.status !== HTTP_CREATED || typeof id !== "string") {
    return { reason: `POST ${QUOTES_PATH} → ${r.status}, error.code ${codeOf(r)}` };
  }
  createdQuoteIds.push(id);
  return { id };
}

/** GET the quote's `result.recipients`, or the reason it is not an array. */
async function readRecipients(quoteId: string): Promise<{ list?: Json[]; reason?: string }> {
  const r = await call("GET", `${QUOTES_PATH}/${encodeURIComponent(quoteId)}`);
  if (r.status !== HTTP_OK) return { reason: `GET status ${r.status}, error.code ${codeOf(r)}` };
  const list: unknown = r.json?.result?.recipients;
  if (!Array.isArray(list)) return { reason: `result.recipients is ${list === undefined ? "undefined" : typeof list}` };
  return { list: list as Json[] };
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
  if (vendors.length !== 2) return `${vendors.length} of vendors ${VENDOR_A.id}/${VENDOR_B.id} read back, expected 2`;
  const orgs = runSqlite(`SELECT name FROM organisations WHERE id = ${sqlLit(ORG.id)}`);
  return orgs[0]?.name === ORG.name ? null : `organisation ${ORG.id} does not read back`;
}

async function draftLeg(): Promise<{ id: string; verdict: LegVerdict }> {
  const created = await createQuote(SUBMIT_TITLE);
  if (!created.id) return { id: "", verdict: created.reason ?? "no id" };
  const read = await readRecipients(created.id);
  if (!read.list) return { id: created.id, verdict: read.reason ?? "no recipients" };
  return { id: created.id, verdict: read.list.length === 0 ? null : `${read.list.length} recipient(s) on a draft, expected 0` };
}

async function submitLeg(quoteId: string): Promise<LegVerdict> {
  const r = await call("POST", `${QUOTES_PATH}/${encodeURIComponent(quoteId)}/submit`);
  if (r.status !== HTTP_OK) return `submit status ${r.status}, error.code ${codeOf(r)}`;
  for (const v of [VENDOR_A, VENDOR_B]) {
    const rows = runSqlite(`SELECT COUNT(*) AS n FROM quote_request_manufacturers
  WHERE quote_request_id = ${sqlLit(quoteId)} AND manufacturer_id = ${sqlInt(v.id)}`);
    const n = Number(rows[0]?.n);
    if (n !== 1) return `${n} quote_request_manufacturers row(s) for (quote, ${v.id}), expected 1`;
  }
  return null;
}

async function storedRecipientsLeg(quoteId: string): Promise<LegVerdict> {
  const read = await readRecipients(quoteId);
  if (!read.list) return read.reason ?? "no recipients";
  const list = read.list;
  for (const v of [VENDOR_A, VENDOR_B]) {
    if (!hasEntry(list, "manufacturer", String(v.id), v.name)) return `vendor ${v.id} not in ${list.length} recipient(s)`;
  }
  const unnamed = list.filter((e) => typeof e.name !== "string" || e.name.length === 0).length;
  if (unnamed > 0) return `${unnamed} recipient(s) with an empty name`;
  const keys = list.map((e) => `${String(e.kind)}:${String(e.id)}`);
  return new Set(keys).size === keys.length ? null : `${keys.length - new Set(keys).size} repeated kind:id pair(s)`;
}

/** Seeds vendor C and the invitation row; returns the recorded invitation id. */
function seedLateRows(quoteId: string): string {
  const invitationId = `inv-ebatt785-${Date.now()}`;
  runSqlite(`${vendorSql(VENDOR_C)}
INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, role, reason, status)
  VALUES (${sqlLit(invitationId)}, ${sqlLit(quoteId)}, ${sqlLit(ORG.id)}, 'prime', 'site_owner', 'pending');`);
  return invitationId;
}

async function noRematchLeg(quoteId: string): Promise<LegVerdict> {
  const invitationId = seedLateRows(quoteId);
  const read = await readRecipients(quoteId);
  if (!read.list) return read.reason ?? "no recipients";
  const list = read.list;
  if (!hasEntry(list, "invitation", invitationId, ORG.name)) {
    return `invitation ${invitationId} not listed among ${list.length} recipient(s)`;
  }
  if (list.some((e) => e.id === ORG.id)) return `a recipient carries the org id ${ORG.id}`;
  if (list.some((e) => e.id === String(VENDOR_C.id))) return `vendor ${VENDOR_C.id}, seeded after submit, is listed`;
  const control = await createQuote(CONTROL_TITLE);
  if (!control.id) return `control: ${control.reason ?? "no id"}`;
  const r = await call("POST", `${QUOTES_PATH}/${encodeURIComponent(control.id)}/match`);
  if (r.status !== HTTP_OK) return `control match status ${r.status}, error.code ${codeOf(r)}`;
  const matches: Json[] = Array.isArray(r.json?.result?.matches) ? r.json.result.matches : [];
  return matches.some((m) => m.manufacturerId === VENDOR_C.id)
    ? null
    : `control: vendor ${VENDOR_C.id} not in ${matches.length} match(es), so the leg cannot tell a re-run apart`;
}

async function legs(seedError: string | null): Promise<void> {
  await probe.leg("785a", () => fixturesLeg(seedError));

  let quoteId = "";
  await probe.leg("785b", async (): Promise<LegVerdict> => {
    const draft = await draftLeg();
    quoteId = draft.id;
    return draft.verdict;
  });
  const noQuote = "prerequisite RA-785b (quote id) failed";

  await probe.leg("785c", async (): Promise<LegVerdict> => (quoteId ? submitLeg(quoteId) : noQuote));
  await probe.leg("785d", async (): Promise<LegVerdict> => (quoteId ? storedRecipientsLeg(quoteId) : noQuote));
  await probe.leg("785e", async (): Promise<LegVerdict> => (quoteId ? noRematchLeg(quoteId) : noQuote));
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-785 RFQ sent-to recipients against ${BASE_URL}`);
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
      console.error(`[EBATT-785] cleanup failed: ${errorText(err)}`);
    }
  }
}

if (process.argv[1] && /verify-ebatt-785-rfq-sent-to(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("785-main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
