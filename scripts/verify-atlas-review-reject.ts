/**
 * EBATT-770 §8.A Runtime Acceptance — the Atlas review REJECT path and its RBAC (#287, ruling O),
 * proven on a REAL Workers preview (`npm run preview:local`), not a vitest mock.
 *
 * Route: POST /api/v1/admin/atlas/review/[manufacturerId]/decision (reject branch route.ts:89-104).
 *   RA-770a  no session, reject with a reason → 401; no decision row.
 *   RA-770b  role user → 403 authorization_error; no row.
 *   RA-770c  role admin with an org_ebatt membership (operator staff, below the floor) → 403; no row.
 *   RA-770d  super_admin, reject without a reason → 400 validation_error; no row.
 *   RA-770e  super_admin, reject an id never seeded → 404 validation_error.
 *   RA-770f  queue baseline: GET /api/v1/admin/atlas/review?q=… lists target AND bystander.
 *   RA-770g  super_admin reject with a reason → 200 {decision:"reject", manufacturerId}; exactly one
 *            atlas_review_decisions row with that reason, reviewer, source balance and NULL composite.
 *   RA-770h  the target's atlas_stage and updated_at are unchanged in local D1.
 *   RA-770i  queue after: target absent, bystander still listed.
 *   RA-770j  GET detail → 200, atlas_stage under_review, latest_decision.decision reject.
 *   RA-770k  (local, no HTTP) the queue/row/stage predicates reject wrong outcomes, so f–j cannot
 *            pass vacuously.
 * Approve is NOT exercised: #287 defers it, and it calls the external Atlas promote core.
 *
 * WRITES (local D1 only; a non-local BASE_URL is refused): 3 users, 3 sessions, 2 org_ebatt
 * memberships, 2 atlas_manufacturers, and the decision row RA-770g writes. All are probe-prefixed
 * and deleted in `finally` once seed() has run. FAIL details carry status, error type and row
 * counts only, never a response body.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- atlas-review-reject
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const REVIEW_PATH = "/api/v1/admin/atlas/review";
const OPERATOR_ORG = "org_ebatt";
const STAGE = "under_review";
const ISO = "2026-11-23T00:00:00.000Z";
const RUN = "ebatt770-ra";
const NAME_PREFIX = "EBATT-770 RA";
const TARGET = { id: `${RUN}-mfr-target`, name: `${NAME_PREFIX} target` };
const BYSTANDER = { id: `${RUN}-mfr-bystander`, name: `${NAME_PREFIX} bystander` };
const UNKNOWN_ID = `${RUN}-mfr-never-seeded`;
const REASON = "EBATT-770 probe: throwaway manufacturer, reject path";
/** Seeded on both manufacturers; a reject snapshots it whatever its value (route.ts:96). */
const SOURCE_BALANCE = 0;

interface Fixture {
  id: string;
  role: "user" | "admin" | "super_admin";
  session: string;
  /** Seed an org_ebatt membership (operator staff). */
  operator: boolean;
}
interface Reply {
  status: number;
  json: Record<string, unknown> | null;
}
/** The atlas_review_decisions columns the probe asserts (migration 0052 :23-33). */
interface DecisionRow {
  decision: string;
  reason: string | null;
  reviewer_user_id: string;
  reviewer_email: string;
  source_balance_at_decision: number;
  composite_at_decision: number | null;
}

const SUPER: Fixture = { id: `${RUN}-super`, role: "super_admin", session: `${RUN}-super-session`, operator: true };
const ADMIN: Fixture = { id: `${RUN}-admin`, role: "admin", session: `${RUN}-admin-session`, operator: true };
const USER: Fixture = { id: `${RUN}-user`, role: "user", session: `${RUN}-user-session`, operator: false };
const FIXTURES = [SUPER, ADMIN, USER];
const emailOf = (f: Fixture): string => `${f.id}@e2e.invalid`;

function cleanupSql(): string {
  const mfrs = [TARGET.id, BYSTANDER.id].map(sqlLit).join(", ");
  const users = FIXTURES.map((f) => sqlLit(f.id)).join(", ");
  return `DELETE FROM atlas_review_decisions WHERE manufacturer_id IN (${mfrs});
DELETE FROM atlas_manufacturers WHERE manufacturer_id IN (${mfrs});
DELETE FROM user_sessions WHERE user_id IN (${users});
DELETE FROM memberships WHERE user_id IN (${users});
DELETE FROM users WHERE id IN (${users});`;
}

function seed(): void {
  const users = FIXTURES.map((f) => `INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES (${sqlLit(f.id)}, ${sqlLit(emailOf(f))}, 1, 'e2e.invalid', 'business', 'RA', '770', 'active', 'ebatt', ${sqlLit(f.role)});
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(f.session)}, ${sqlLit(f.id)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);`);
  const memberships = FIXTURES.filter((f) => f.operator).map((f) => `INSERT INTO memberships (user_id, org_id, role, source)
VALUES (${sqlLit(f.id)}, ${sqlLit(OPERATOR_ORG)}, 'owner', 'operator');`);
  const mfrs = [TARGET, BYSTANDER].map((m) => `INSERT INTO atlas_manufacturers (manufacturer_id, name, crm_stage, atlas_stage, source_balance_satisfied, created_at, updated_at)
VALUES (${sqlLit(m.id)}, ${sqlLit(m.name)}, 'lead', ${sqlLit(STAGE)}, ${sqlInt(SOURCE_BALANCE)}, ${sqlLit(ISO)}, ${sqlLit(ISO)});`);
  runSqlite(["PRAGMA defer_foreign_keys = TRUE;", cleanupSql(), ...users, ...memberships, ...mfrs].join("\n"));
}

/** Refuses a non-local base, a local D1 without org_ebatt, and a preview that is not answering. */
async function preflight(): Promise<void> {
  if (!LOCAL_HOSTS.has(new URL(BASE_URL).hostname)) {
    throw new Error(`refusing BASE_URL ${BASE_URL}: this probe seeds local D1 and runs only against a local preview`);
  }
  const org = runSqlite(`SELECT id FROM organisations WHERE id = ${sqlLit(OPERATOR_ORG)} AND kind = 'operator'`);
  if (org.length !== 1) throw new Error("local D1 has no operator organisation org_ebatt — apply the migrations first");
  const res = await probeFetch(`${BASE_URL}${REVIEW_PATH}`, {}, { label: "RA-770 preview reachability", retries: 0 });
  if (res.status !== 401) throw new Error(`unauthenticated GET ${REVIEW_PATH} answered ${res.status}, expected 401 — is the preview running?`);
}

async function call(method: string, path: string, session?: string, body?: unknown): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (session) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${session}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { label: `RA-770 ${method} ${path}`, retries: 0 },
  );
  let json: Record<string, unknown> | null;
  try {
    json = JSON.parse(res.text) as Record<string, unknown>;
  } catch {
    json = null; // not JSON (a Worker crash page): the leg fails on status/shape
  }
  return { status: res.status, json };
}

const decide = (id: string, session: string | undefined, body: unknown): Promise<Reply> =>
  call("POST", `${REVIEW_PATH}/${encodeURIComponent(id)}/decision`, session, body);
const errorType = (r: Reply): string => String((r.json?.error as { type?: unknown } | undefined)?.type ?? "none");
const decisionRows = (id: string): DecisionRow[] =>
  runSqlite(`SELECT decision, reason, reviewer_user_id, reviewer_email, source_balance_at_decision, composite_at_decision
FROM atlas_review_decisions WHERE manufacturer_id = ${sqlLit(id)}`) as unknown as DecisionRow[];

/** null when `items` lists every id in `present` and none in `absent`. */
function queueProblem(items: unknown, present: string[], absent: string[]): LegVerdict {
  if (!Array.isArray(items)) return "queue items missing";
  const ids = new Set(items.map((i) => (i as { manufacturer_id?: unknown }).manufacturer_id));
  const missing = present.filter((id) => !ids.has(id));
  const listed = absent.filter((id) => ids.has(id));
  return missing.length + listed.length === 0 ? null : `missing=[${missing.join(",")}] still-listed=[${listed.join(",")}]`;
}

/** null when `rows` is exactly the one reject row RA-770g must write. */
function rowProblem(rows: DecisionRow[]): LegVerdict {
  if (rows.length !== 1) return `decision rows=${rows.length}, expected 1`;
  const r = rows[0];
  const ok = r.decision === "reject" && r.reason === REASON && r.reviewer_user_id === SUPER.id
    && r.reviewer_email === emailOf(SUPER) && r.source_balance_at_decision === SOURCE_BALANCE
    && r.composite_at_decision === null;
  return ok ? null : `decision=${r.decision} reviewer=${r.reviewer_user_id} balance=${r.source_balance_at_decision} composite=${String(r.composite_at_decision)} reasonMatches=${r.reason === REASON}`;
}

function stageProblem(row: Record<string, unknown> | undefined): LegVerdict {
  return row?.atlas_stage === STAGE && row?.updated_at === ISO
    ? null : `atlas_stage=${String(row?.atlas_stage)} updated_at=${String(row?.updated_at)}`;
}

async function refusedWithoutWrite(id: string, session: string | undefined, body: unknown, status: number, type: string): Promise<LegVerdict> {
  const r = await decide(id, session, body);
  const rows = decisionRows(id).length;
  return r.status === status && errorType(r) === type && rows === 0 ? null : `status=${r.status} type=${errorType(r)} rows=${rows}`;
}

async function queueLeg(present: string[], absent: string[]): Promise<LegVerdict> {
  const r = await call("GET", `${REVIEW_PATH}?stage=${STAGE}&q=${encodeURIComponent(NAME_PREFIX)}`, SUPER.session);
  if (r.status !== 200) return `queue status=${r.status} type=${errorType(r)}`;
  return queueProblem((r.json?.result as { items?: unknown } | undefined)?.items, present, absent);
}

async function rejectLeg(): Promise<LegVerdict> {
  const r = await decide(TARGET.id, SUPER.session, { decision: "reject", reason: REASON });
  const result = r.json?.result as { decision?: unknown; manufacturerId?: unknown } | undefined;
  if (r.status !== 200 || result?.decision !== "reject" || result?.manufacturerId !== TARGET.id) {
    return `status=${r.status} type=${errorType(r)}`;
  }
  return rowProblem(decisionRows(TARGET.id));
}

async function detailLeg(): Promise<LegVerdict> {
  const r = await call("GET", `${REVIEW_PATH}/${encodeURIComponent(TARGET.id)}`, SUPER.session);
  const d = r.json?.result as { atlas_stage?: unknown; latest_decision?: { decision?: unknown } | null } | undefined;
  return r.status === 200 && d?.atlas_stage === STAGE && d?.latest_decision?.decision === "reject"
    ? null : `status=${r.status} stage=${String(d?.atlas_stage)} latest=${String(d?.latest_decision?.decision)}`;
}

/** RA-770k: each predicate rejects the outcome a broken reject path would produce. */
function predicatesCanFail(): boolean {
  const good: DecisionRow = {
    decision: "reject", reason: REASON, reviewer_user_id: SUPER.id, reviewer_email: emailOf(SUPER),
    source_balance_at_decision: SOURCE_BALANCE, composite_at_decision: null,
  };
  const t = { manufacturer_id: TARGET.id };
  const b = { manufacturer_id: BYSTANDER.id };
  return queueProblem([t, b], [BYSTANDER.id], [TARGET.id]) !== null
    && queueProblem([], [BYSTANDER.id], [TARGET.id]) !== null
    && queueProblem([b], [BYSTANDER.id], [TARGET.id]) === null
    && rowProblem([]) !== null && rowProblem([good, good]) !== null
    && rowProblem([{ ...good, decision: "approve" }]) !== null && rowProblem([good]) === null
    && stageProblem({ atlas_stage: "rejected", updated_at: ISO }) !== null
    && stageProblem({ atlas_stage: STAGE, updated_at: ISO }) === null;
}

async function main(): Promise<void> {
  const probe = createProbe("EBATT-770 §8.A");
  await preflight();
  let seeded = false;
  try {
    seed();
    seeded = true;
    const reject = { decision: "reject", reason: REASON };
    await probe.leg("770a", () => refusedWithoutWrite(TARGET.id, undefined, reject, 401, "authentication_error"));
    await probe.leg("770b", () => refusedWithoutWrite(TARGET.id, USER.session, reject, 403, "authorization_error"));
    await probe.leg("770c", () => refusedWithoutWrite(TARGET.id, ADMIN.session, reject, 403, "authorization_error"));
    await probe.leg("770d", () => refusedWithoutWrite(TARGET.id, SUPER.session, { decision: "reject" }, 400, "validation_error"));
    await probe.leg("770e", () => refusedWithoutWrite(UNKNOWN_ID, SUPER.session, reject, 404, "validation_error"));
    await probe.leg("770f", () => queueLeg([TARGET.id, BYSTANDER.id], []));
    await probe.leg("770g", rejectLeg);
    await probe.leg("770h", async () => stageProblem(
      runSqlite(`SELECT atlas_stage, updated_at FROM atlas_manufacturers WHERE manufacturer_id = ${sqlLit(TARGET.id)}`)[0],
    ));
    await probe.leg("770i", () => queueLeg([BYSTANDER.id], [TARGET.id]));
    await probe.leg("770j", detailLeg);
    probe.check("770k", predicatesCanFail(), "predicates must reject a still-listed target, 0 or 2 rows, an approve row, a moved stage");
  } finally {
    if (seeded) runSqlite(`PRAGMA defer_foreign_keys = TRUE;\n${cleanupSql()}`);
  }
  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-770-run — ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
