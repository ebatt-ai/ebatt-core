/**
 * EBATT-798 §8.A Runtime Acceptance — submit emails the RFQ's recipients and the notified count is
 * the number of manufacturers with at least one successful send.
 *
 * Why: before this spec `POST /api/v1/quotes/:id/submit` wrote the recipient rows and sent nothing,
 * and its `manufacturersNotified` was the match count. The route now emails after the stored write,
 * never fails the submit on a send failure, and reports successful sends; `manufacturersMatched`
 * keeps the DB match count for the RA-646/RA-679 probes (A1).
 *
 * Modes (PROBE_MODE is required; unset/unknown records one FAIL `RA-798mode` and exits 1):
 *   ci         RA-798a–e — no send can succeed on CI (its only Resend key is `test-dummy`), so the
 *              legs assert the submit stays 200, the junction rows are written, and both counts.
 *   sink       RA-798f–i — a capture server on 127.0.0.1:4010 records every message.
 *   sink-down  RA-798j — the sink is stopped; the submit still succeeds and shows `submitted`.
 *
 * Legs (each prints `PASS  RA-798x` / `FAIL  RA-798x`):
 *   RA-798a  E2E_SESSION_COOKIE is set; manufacturer 978701, its three logins and org_ebatt798's four
 *            memberships read back from local D1.
 *   RA-798b  POST /api/v1/quotes (manual, VRLA, 48 V, 100 Ah, NZ) → 201; POST …/match → 200 lists
 *            978701.
 *   RA-798c  POST …/submit → 200; ≥1 match; a junction row (quote, 978701); manufacturersNotified
 *            0 and manufacturersMatched = the junction-row count (A1).
 *   RA-798d  Resubmit → 409; the junction-row count is unchanged.
 *   RA-798e  The buyer's own email appears nowhere in the submit response body.
 *   RA-798f  GET http://127.0.0.1:4010/__health → 200; the fixtures read back.
 *   RA-798g  An invited RFQ submits → 200; manufacturersNotified = the distinct matched
 *            manufacturers with an active login; manufacturersMatched = the junction-row count; one
 *            capture to each active 978701 login, none to its suspended one, one to the org's owner
 *            and admin, none to member/viewer; every vendor body carries the title, NZ and the vendor
 *            portal link, every owner/admin body the seller link, and no body the buyer's email.
 *   RA-798h  Resubmit → 409; the capture count is unchanged.
 *   RA-798i  Every matched manufacturer's active login is suspended (and restored in a `finally`):
 *            submit → 200, manufacturersNotified 0, one "not emailed" alert to the admin recipient,
 *            and no capture to any vendor address.
 *   RA-798j  With the sink stopped: a fresh matched draft submits → 200, junction rows are written,
 *            manufacturersNotified 0, and GET …/quotes/<id> shows `submitted`.
 *
 * Falsifiability: removing the route's send block leaves RA-798g/798i with no capture; a buyer field
 * in the template fails RA-798g; a match-count `manufacturersNotified` fails RA-798c (≥1 with no
 * possible send) and RA-798g (two logins must count once); an alert keyed only to an empty list
 * fails RA-798i.
 *
 * Never self-skips: a missing `E2E_SESSION_COOKIE` fails every leg of the selected mode. Fixtures are
 * seeded by `seed()` (also runnable on its own, see the plan) and deleted by `cleanup(fixtures)`;
 * every seeded address ends `@ebatt798.invalid` (A4). FAIL details are scalars only — statuses, ids,
 * counts — never a response body or an address.
 *
 * Usage, local D1 migrated and seeded with scripts/seed-runtime-acceptance-e2e.ts and a preview on
 * 8788: PROBE_MODE=ci BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-798-vendor-notify.ts
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  CAPTURE_URL,
  captureMark,
  capturedTo,
  readCaptured,
  type CapturedRequest,
} from "../e2e/interviews/support/capture";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = (process.env.E2E_SESSION_COOKIE ?? "").trim();
const ADMIN_RECIPIENT = process.env.CONTACT_ADMIN_RECIPIENT || "hello@ebatt.ai";
const MODE = (process.env.PROBE_MODE ?? "").trim();

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_CONFLICT = 409;
const QUOTES_PATH = "/api/v1/quotes";

const MANUFACTURER = { id: 978701, name: "EBATT-798 vendor" };
const ACTIVE_LOGINS = ["798a@ebatt798.invalid", "798b@ebatt798.invalid"];
const SUSPENDED_LOGIN = "798c@ebatt798.invalid";
const ORG = { id: "org_ebatt798", slug: "ebatt-798-vendor-org", name: "EBATT-798 buyer org" };
const ORG_USERS = [
  { id: "u_ebatt798_owner", email: "owner@ebatt798.invalid", role: "owner" },
  { id: "u_ebatt798_admin", email: "admin@ebatt798.invalid", role: "admin" },
  { id: "u_ebatt798_member", email: "member@ebatt798.invalid", role: "member" },
  { id: "u_ebatt798_viewer", email: "viewer@ebatt798.invalid", role: "viewer" },
];
const ORG_OWNER = ORG_USERS[0].email;
const ORG_ADMIN = ORG_USERS[1].email;
const ORG_MEMBER = ORG_USERS[2].email;
const ORG_VIEWER = ORG_USERS[3].email;
const TITLE = "EBATT-798 notified RFQ";

const MODE_LEGS: Record<string, string[]> = {
  ci: ["798a", "798b", "798c", "798d", "798e"],
  sink: ["798f", "798g", "798h", "798i"],
  "sink-down": ["798j"],
};

const probe = createProbe("EBATT-798");

/** Quote ids this run created; cleanup deletes exactly these. */
const createdQuoteIds: string[] = [];

/** Untyped response JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;
interface Resp {
  status: number;
  json: Json | null;
  text: string;
}

async function call(method: string, path: string, body?: unknown): Promise<Resp> {
  const headers: Record<string, string> = { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-798 ${method} ${path}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // An HTML error page: legs assert on the status instead.
    json = null;
  }
  return { status: res.status, json, text: res.text };
}

function codeOf(r: Resp): string {
  return String(r.json?.error?.code ?? "none");
}

// --- Fixtures ---

function manufacturerUsersSql(): string {
  const rows = [
    ["ebatt798-mu-a", ACTIVE_LOGINS[0], "active"],
    ["ebatt798-mu-b", ACTIVE_LOGINS[1], "active"],
    ["ebatt798-mu-c", SUSPENDED_LOGIN, "suspended"],
  ].map(
    ([id, email, status]) =>
      `INSERT INTO manufacturer_users (id, manufacturer_id, email, role, account_status)
  VALUES (${sqlLit(String(id))}, ${sqlInt(MANUFACTURER.id)}, ${sqlLit(String(email))}, 'sales_rep', ${sqlLit(String(status))});`,
  );
  return rows.join("\n");
}

function deleteFixtures(): void {
  const orgIds = [ORG.id].map(sqlLit).join(", ");
  const userIds = ORG_USERS.map((u) => sqlLit(u.id)).join(", ");
  runSqlite(`DELETE FROM quote_request_manufacturers WHERE manufacturer_id = ${sqlInt(MANUFACTURER.id)};
DELETE FROM rfq_invitations WHERE invitee_org_id IN (${orgIds});
DELETE FROM memberships WHERE org_id IN (${orgIds}) OR user_id IN (${userIds});
DELETE FROM users WHERE id IN (${userIds});
DELETE FROM organisations WHERE id IN (${orgIds});
DELETE FROM manufacturer_users WHERE manufacturer_id = ${sqlInt(MANUFACTURER.id)};
DELETE FROM manufacturer_profiles WHERE manufacturer_id = ${sqlInt(MANUFACTURER.id)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER.id)} OR name = ${sqlLit(MANUFACTURER.name)};`);
}

/** Seeds manufacturer 978701, its three logins and org_ebatt798's four members. */
export function seed(): void {
  deleteFixtures();
  const memberships = ORG_USERS.map(
    (u) =>
      `INSERT INTO memberships (user_id, org_id, role, project_access, source)
  VALUES (${sqlLit(u.id)}, ${sqlLit(ORG.id)}, ${sqlLit(u.role)}, 'all', 'operator');`,
  ).join("\n");
  const users = ORG_USERS.map(
    (u) =>
      `INSERT INTO users (id, email, email_domain, domain_type)
  VALUES (${sqlLit(u.id)}, ${sqlLit(u.email)}, ${sqlLit("ebatt798.invalid")}, 'business');`,
  ).join("\n");
  runSqlite(`INSERT INTO manufacturers (id, name, country, vendor_type)
  VALUES (${sqlInt(MANUFACTURER.id)}, ${sqlLit(MANUFACTURER.name)}, 'NZ', 'battery');
INSERT INTO manufacturer_profiles (manufacturer_id, accepts_rfq, profile_status, chemistries_offered,
  voltage_ranges, min_capacity_ah, max_capacity_ah)
  VALUES (${sqlInt(MANUFACTURER.id)}, 1, 'active', ${sqlLit('["VRLA"]')}, ${sqlLit("[48]")}, 50, 500);
${manufacturerUsersSql()}
INSERT INTO organisations (id, slug, kind, name)
  VALUES (${sqlLit(ORG.id)}, ${sqlLit(ORG.slug)}, 'business', ${sqlLit(ORG.name)});
${users}
${memberships}`);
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

// --- Local-D1 reads ---

function countOf(sql: string): number {
  return Number(runSqlite(sql)[0]?.n);
}

function junctionCount(quoteId: string): number {
  return countOf(
    `SELECT COUNT(*) AS n FROM quote_request_manufacturers WHERE quote_request_id = ${sqlLit(quoteId)}`,
  );
}

function buyerEmail(quoteId: string): string | null {
  const rows = runSqlite(
    `SELECT u.email AS email FROM quote_requests qr JOIN users u ON u.id = qr.user_id
     WHERE qr.id = ${sqlLit(quoteId)}`,
  );
  const email = rows[0]?.email;
  return typeof email === "string" ? email : null;
}

function fixturesReadBack(): LegVerdict {
  const manufacturer = runSqlite(
    `SELECT m.name AS name, p.profile_status AS status, p.accepts_rfq AS accepts
       FROM manufacturers m JOIN manufacturer_profiles p ON p.manufacturer_id = m.id
      WHERE m.id = ${sqlInt(MANUFACTURER.id)}`,
  );
  if (manufacturer.length !== 1) return `manufacturer ${MANUFACTURER.id} read back ${manufacturer.length} row(s)`;
  if (manufacturer[0]?.status !== "active" || Number(manufacturer[0]?.accepts) !== 1) {
    return `manufacturer ${MANUFACTURER.id} profile not active/accepting`;
  }
  const logins = runSqlite(
    `SELECT email AS email, account_status AS status FROM manufacturer_users
      WHERE manufacturer_id = ${sqlInt(MANUFACTURER.id)} ORDER BY email`,
  );
  if (logins.length !== 3) return `${logins.length} manufacturer login(s), expected 3`;
  const org = runSqlite(`SELECT kind AS kind FROM organisations WHERE id = ${sqlLit(ORG.id)}`);
  if (org.length !== 1 || org[0]?.kind !== "business") return `organisation ${ORG.id} does not read back`;
  const roles = runSqlite(
    `SELECT role AS role FROM memberships WHERE org_id = ${sqlLit(ORG.id)} ORDER BY role`,
  ).map((r) => String(r.role));
  const expected = ORG_USERS.map((u) => u.role).sort();
  if (roles.join(",") !== expected.join(",")) return `organisation roles ${roles.join("/")}, expected ${expected.join("/")}`;
  return null;
}

// --- Request helpers ---

const DRAFT_BODY = {
  title: TITLE,
  sourceType: "manual",
  chemistry: "VRLA",
  systemVoltage: 48,
  minCapacityAh: 100,
  deliveryCountry: "NZ",
  quantity: 1,
};

interface DraftResult {
  id?: string;
  matches?: number[];
  reason?: string;
}

/** POST a manual draft, then POST its match preview; records the id for cleanup. */
async function createAndMatch(title: string): Promise<DraftResult> {
  const created = await call("POST", QUOTES_PATH, { ...DRAFT_BODY, title });
  const id = created.json?.result?.id;
  if (created.status !== HTTP_CREATED || typeof id !== "string") {
    return { reason: `POST ${QUOTES_PATH} → ${created.status}, error.code ${codeOf(created)}` };
  }
  createdQuoteIds.push(id);
  const match = await call("POST", `${QUOTES_PATH}/${encodeURIComponent(id)}/match`);
  if (match.status !== HTTP_OK) {
    return { id, reason: `POST …/match → ${match.status}, error.code ${codeOf(match)}` };
  }
  const list: unknown = match.json?.result?.matches;
  if (!Array.isArray(list)) return { id, reason: "match result.matches is not an array" };
  return { id, matches: (list as Json[]).map((m) => Number(m.manufacturerId)) };
}

interface SubmitOutcome {
  result?: Json;
  text: string;
  reason?: string;
}

async function submit(quoteId: string): Promise<SubmitOutcome> {
  const r = await call("POST", `${QUOTES_PATH}/${encodeURIComponent(quoteId)}/submit`);
  if (r.status !== HTTP_OK) {
    return { text: r.text, reason: `submit status ${r.status}, error.code ${codeOf(r)}` };
  }
  return { result: r.json?.result as Json | undefined, text: r.text };
}

async function resubmit(quoteId: string): Promise<Resp> {
  return call("POST", `${QUOTES_PATH}/${encodeURIComponent(quoteId)}/submit`);
}

// --- Capture helpers ---

function bodyText(request: CapturedRequest): string {
  const body = request.body;
  if (!body) return "";
  return [body.subject, body.text ?? "", body.html ?? ""].join("\n");
}

function capturesTo(address: string, mark: number): CapturedRequest[] {
  return capturedTo(address, mark);
}

function hasCaptureIssue(request: CapturedRequest, title: string, url: string): string | null {
  const body = bodyText(request);
  if (!body.includes(title)) return "missing title";
  if (!body.includes("NZ")) return "missing delivery country";
  if (!body.includes(url)) return "missing portal link";
  return null;
}

// --- CI legs ---

let ciQuoteId = "";
let ciSubmitText = "";
let ciJunctionBeforeResubmit = -1;

function ciFixturesLeg(seedError: string | null): LegVerdict {
  if (seedError) return `seed() failed: ${seedError}`;
  return fixturesReadBack();
}

async function ciDraftLeg(seedError: string | null): Promise<LegVerdict> {
  if (seedError) return `seed() failed: ${seedError}`;
  const draft = await createAndMatch(`${TITLE} draft`);
  if (!draft.id) return draft.reason ?? "no quote id";
  ciQuoteId = draft.id;
  if (!draft.matches || !draft.matches.includes(MANUFACTURER.id)) {
    return `match lists ${draft.matches?.length ?? 0} vendor(s) without ${MANUFACTURER.id}`;
  }
  return null;
}

async function ciSubmitLeg(seedError: string | null): Promise<LegVerdict> {
  if (seedError) return `seed() failed: ${seedError}`;
  if (!ciQuoteId) return "prerequisite RA-798b (quote id) failed";
  const submitted = await submit(ciQuoteId);
  if (!submitted.result) return submitted.reason ?? "no result";
  ciSubmitText = submitted.text;
  const matches: unknown = submitted.result.matchResults?.matches;
  const matchCount = Array.isArray(matches) ? matches.length : 0;
  if (matchCount < 1) return `matchResults.matches ${matchCount}, expected >= 1`;
  const junction = junctionCount(ciQuoteId);
  ciJunctionBeforeResubmit = junction;
  if (junction < 1) return `junction rows ${junction} for (quote, ${MANUFACTURER.id}), expected >= 1`;
  const notified = submitted.result.manufacturersNotified;
  const matched = submitted.result.manufacturersMatched;
  if (notified !== 0) return `manufacturersNotified ${String(notified)}, expected 0 under the dummy key`;
  if (matched !== junction) return `manufacturersMatched ${String(matched)}, junction rows ${junction}`;
  return null;
}

async function ciResubmitLeg(seedError: string | null): Promise<LegVerdict> {
  if (seedError) return `seed() failed: ${seedError}`;
  if (!ciQuoteId) return "prerequisite RA-798b (quote id) failed";
  const res = await resubmit(ciQuoteId);
  if (res.status !== HTTP_CONFLICT) return `resubmit status ${res.status}, expected ${HTTP_CONFLICT}`;
  const after = junctionCount(ciQuoteId);
  return after === ciJunctionBeforeResubmit
    ? null
    : `junction rows changed ${ciJunctionBeforeResubmit} → ${after}`;
}

function ciBuyerEmailLeg(seedError: string | null): LegVerdict {
  if (seedError) return `seed() failed: ${seedError}`;
  if (!ciQuoteId) return "prerequisite RA-798b (quote id) failed";
  const email = buyerEmail(ciQuoteId);
  if (email === null) return `no buyer email for quote ${ciQuoteId}`;
  return ciSubmitText.includes(email) ? "submit response body carries the buyer's email" : null;
}

async function ciLegs(seedError: string | null): Promise<void> {
  await probe.leg("798a", async () => ciFixturesLeg(seedError));
  await probe.leg("798b", () => ciDraftLeg(seedError));
  await probe.leg("798c", () => ciSubmitLeg(seedError));
  await probe.leg("798d", () => ciResubmitLeg(seedError));
  await probe.leg("798e", async () => ciBuyerEmailLeg(seedError));
}

// --- Sink legs ---

let sinkQuoteId = "";
let sinkMark = -1;

async function sinkHealthLeg(seedError: string | null): Promise<LegVerdict> {
  if (seedError) return `seed() failed: ${seedError}`;
  const res = await probeFetch(`${CAPTURE_URL}/__health`, {}, { retries: 0, label: "ebatt-798 capture health" });
  if (res.status !== HTTP_OK) return `capture health ${res.status}, expected ${HTTP_OK}`;
  return fixturesReadBack();
}

async function sinkInvitedLeg(seedError: string | null): Promise<LegVerdict> {
  if (seedError) return `seed() failed: ${seedError}`;
  const draft = await createAndMatch(`${TITLE} invited`);
  if (!draft.id) return draft.reason ?? "no quote id";
  sinkQuoteId = draft.id;
  const invitationId = `inv-ebatt798-${Date.now()}`;
  runSqlite(`INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, role, reason, status)
    VALUES (${sqlLit(invitationId)}, ${sqlLit(draft.id)}, ${sqlLit(ORG.id)}, 'prime', 'site_owner', 'pending')`);

  sinkMark = captureMark();
  const submitted = await submit(draft.id);
  if (!submitted.result) return submitted.reason ?? "no result";

  const activeManufacturers = runSqlite(
    `SELECT DISTINCT qrm.manufacturer_id AS id FROM quote_request_manufacturers qrm
       JOIN manufacturer_users mu ON mu.manufacturer_id = qrm.manufacturer_id
      WHERE qrm.quote_request_id = ${sqlLit(draft.id)} AND mu.account_status = 'active'`,
  ).map((r) => Number(r.id));
  const expected = activeManufacturers.length;
  const junction = junctionCount(draft.id);
  const notified = submitted.result.manufacturersNotified;
  const matched = submitted.result.manufacturersMatched;
  if (notified !== expected) return `manufacturersNotified ${String(notified)}, active manufacturers ${expected}`;
  if (matched !== junction) return `manufacturersMatched ${String(matched)}, junction rows ${junction}`;
  if (!activeManufacturers.includes(MANUFACTURER.id)) return `${MANUFACTURER.id} not among the active matched manufacturers`;

  for (const address of ACTIVE_LOGINS) {
    const count = capturesTo(address, sinkMark).length;
    if (count !== 1) return `${count} capture(s) to an active login, expected 1`;
  }
  if (capturesTo(SUSPENDED_LOGIN, sinkMark).length !== 0) return "a capture reached the suspended login";
  if (capturesTo(ORG_OWNER, sinkMark).length !== 1) return "the org owner did not get exactly one capture";
  if (capturesTo(ORG_ADMIN, sinkMark).length !== 1) return "the org admin did not get exactly one capture";
  if (capturesTo(ORG_MEMBER, sinkMark).length !== 0) return "a capture reached the org member";
  if (capturesTo(ORG_VIEWER, sinkMark).length !== 0) return "a capture reached the org viewer";
  if (capturesTo(ADMIN_RECIPIENT, sinkMark).length !== 0) return "an operator alert fired although sends succeeded";

  const vendorUrl = `https://ebatt.ai/manufacturer/portal/rfq/${draft.id}`;
  const sellerUrl = `https://ebatt.ai/seller/rfqs/${draft.id}/quote`;
  for (const address of ACTIVE_LOGINS) {
    for (const request of capturesTo(address, sinkMark)) {
      const issue = hasCaptureIssue(request, TITLE, vendorUrl);
      if (issue) return `vendor body ${issue}`;
    }
  }
  for (const address of [ORG_OWNER, ORG_ADMIN]) {
    for (const request of capturesTo(address, sinkMark)) {
      const issue = hasCaptureIssue(request, TITLE, sellerUrl);
      if (issue) return `invited-org body ${issue}`;
    }
  }
  const buyer = buyerEmail(draft.id);
  if (buyer !== null) {
    const leaks = [...ACTIVE_LOGINS, ORG_OWNER, ORG_ADMIN]
      .flatMap((address) => capturesTo(address, sinkMark))
      .filter((r) => bodyText(r).includes(buyer));
    if (leaks.length > 0) return `${leaks.length} captured body/bodies carry the buyer's email`;
  }
  return null;
}

async function sinkResubmitLeg(seedError: string | null): Promise<LegVerdict> {
  if (seedError) return `seed() failed: ${seedError}`;
  if (!sinkQuoteId) return "prerequisite RA-798g (quote id) failed";
  const before = readCaptured().length;
  const res = await resubmit(sinkQuoteId);
  if (res.status !== HTTP_CONFLICT) return `resubmit status ${res.status}, expected ${HTTP_CONFLICT}`;
  const after = readCaptured().length;
  return after === before ? null : `capture count changed ${before} → ${after}`;
}

async function sinkAlertLeg(seedError: string | null): Promise<LegVerdict> {
  if (seedError) return `seed() failed: ${seedError}`;
  const draft = await createAndMatch(`${TITLE} suspended`);
  if (!draft.id) return draft.reason ?? "no quote id";
  const manufacturerIds = draft.matches ?? [];
  if (!manufacturerIds.includes(MANUFACTURER.id)) return `${MANUFACTURER.id} was not matched, so the leg proves nothing`;
  const idList = manufacturerIds.map(sqlInt).join(", ");
  const loginRows = runSqlite(
    `SELECT id AS id, email AS email, account_status AS status FROM manufacturer_users
      WHERE manufacturer_id IN (${idList}) AND account_status = 'active'`,
  );
  const loginIds = loginRows.map((r) => String(r.id));
  const loginEmails = loginRows.map((r) => String(r.email));
  if (loginIds.length === 0) return "no active login to suspend, so the leg proves nothing";

  const mark = captureMark();
  try {
    runSqlite(`UPDATE manufacturer_users SET account_status = 'suspended'
      WHERE id IN (${loginIds.map(sqlLit).join(", ")})`);
    const submitted = await submit(draft.id);
    if (!submitted.result) return submitted.reason ?? "no result";
    const notified = submitted.result.manufacturersNotified;
    if (notified !== 0) return `manufacturersNotified ${String(notified)}, expected 0 with every login suspended`;
    const alerts = capturesTo(ADMIN_RECIPIENT, mark);
    if (alerts.length !== 1) return `${alerts.length} capture(s) to the admin recipient, expected 1`;
    const alertBody = bodyText(alerts[0]).toLowerCase();
    if (!alertBody.includes("not emailed")) return "the operator alert subject does not say not emailed";
    const vendorCaptures = loginEmails.flatMap((email) => capturesTo(email, mark));
    if (vendorCaptures.length !== 0) return `${vendorCaptures.length} capture(s) reached a suspended vendor`;
    return null;
  } finally {
    runSqlite(`UPDATE manufacturer_users SET account_status = 'active'
      WHERE id IN (${loginIds.map(sqlLit).join(", ")})`);
  }
}

async function sinkLegs(seedError: string | null): Promise<void> {
  await probe.leg("798f", () => sinkHealthLeg(seedError));
  await probe.leg("798g", () => sinkInvitedLeg(seedError));
  await probe.leg("798h", () => sinkResubmitLeg(seedError));
  await probe.leg("798i", () => sinkAlertLeg(seedError));
}

// --- Sink-down leg ---

async function sinkDownLeg(seedError: string | null): Promise<LegVerdict> {
  if (seedError) return `seed() failed: ${seedError}`;
  let health: number | null = null;
  try {
    const res = await probeFetch(`${CAPTURE_URL}/__health`, {}, { retries: 0, label: "ebatt-798 capture health" });
    health = res.status;
  } catch {
    // Connection refused is the expected state: no sink to answer.
    health = null;
  }
  if (health === HTTP_OK) return "the capture sink is still answering 200 — stop it before this mode";

  const draft = await createAndMatch(`${TITLE} sink down`);
  if (!draft.id) return draft.reason ?? "no quote id";
  const submitted = await submit(draft.id);
  if (!submitted.result) return submitted.reason ?? "no result";
  const matches = (submitted.result.matchResults?.matches ?? []) as Json[];
  const matchedIds = matches.map((m) => Number(m.manufacturerId));
  const written = runSqlite(
    `SELECT manufacturer_id AS id FROM quote_request_manufacturers WHERE quote_request_id = ${sqlLit(draft.id)}`,
  ).map((r) => Number(r.id));
  if (matchedIds.length === 0) return "no matched vendor, so the junction assertion proves nothing";
  if (!matchedIds.every((id) => written.includes(id))) return `junction rows ${written.length} do not cover the ${matchedIds.length} matched vendor(s)`;
  const notified = submitted.result.manufacturersNotified;
  if (notified !== 0) return `manufacturersNotified ${String(notified)}, expected 0 with the sink stopped`;
  const read = await call("GET", `${QUOTES_PATH}/${encodeURIComponent(draft.id)}`);
  if (read.status !== HTTP_OK) return `GET quote status ${read.status}`;
  const status = read.json?.result?.quote?.status;
  return status === "submitted" ? null : `quote status ${String(status)}, expected submitted`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-798 vendor notification against ${BASE_URL} (mode ${MODE || "unset"})`);
  const legs = MODE_LEGS[MODE];
  if (!legs) {
    probe.fail("798mode", `PROBE_MODE must be ci | sink | sink-down, got ${JSON.stringify(MODE)}`);
    return;
  }
  if (!SESSION) {
    for (const id of legs) {
      probe.fail(id, "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips");
    }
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
    if (MODE === "ci") await ciLegs(seedError);
    else if (MODE === "sink") await sinkLegs(seedError);
    else await probe.leg("798j", () => sinkDownLeg(seedError));
  } finally {
    try {
      cleanup(seeded);
    } catch (err) {
      // Logged, never thrown past finish(): a cleanup error must not hide the leg verdicts.
      console.error(`[EBATT-798] cleanup failed: ${errorText(err)}`);
    }
  }
}

if (process.argv[1] && /verify-ebatt-798-vendor-notify(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("798-main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
