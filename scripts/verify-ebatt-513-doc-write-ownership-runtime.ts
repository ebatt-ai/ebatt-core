/**
 * EBATT-513 §8.A runtime acceptance (Sprints 1–2 of 3) — browser-free.
 *
 * WHAT THIS PROVES.
 *   - `transitionDocStatus` (src/lib/doc-register/queries.ts) emits an ownership
 *     SELECT that REAL SQLite accepts, composed from the exported
 *     `DOC_REGISTER_OWNER_JOIN` / `DOC_REGISTER_OWNER_PREDICATE` fragments with 6
 *     binds (checked before any leg runs).
 *   - RA-513a (D1): that statement returns exactly 1 row for the fixture owner and
 *     0 rows for a same-tenant non-owner. Only the COALESCE bind differs.
 *   - RA-513b (HTTP): `PUT /api/v1/doc-register/{docId}` with the non-owner's
 *     cookie returns 403, and neither the doc's status nor the non-owner's ledger
 *     row count changes.
 *   - RA-513c (HTTP): the owner's PUT to a reversible neighbour status returns 200
 *     on the live Worker, D1 shows the new status, and the owner's STATUS_CHANGED
 *     count for the doc rises by exactly 1. A broken predicate shows here as
 *     422 "Document not found (tenant/project mismatch)"; the body is printed.
 *   - RA-513d (HTTP): the owner PUTs it back to the original status (200) and D1
 *     shows the original status.
 *   - `verifyEventChainForUser` (src/lib/doc-register/event-ledger.ts) emits a ledger
 *     SELECT that REAL SQLite accepts, composed from the exported
 *     `REVISION_EVENTS_OWNER_JOIN` / `REVISION_EVENTS_OWNER_PREDICATE` fragments with
 *     4 binds (checked before any leg runs).
 *   - RA-513e (D1): for the fixture owner that statement returns the SAME id set as
 *     the unscoped `revision_events` read for the fixture project (at least 1 id),
 *     and 0 rows for a same-tenant non-owner. Sets, not sequences.
 *   - RA-513f (D1): the owner's statement with a wrong tenant returns 0 rows while
 *     the unscoped ledger has at least 1. The statement has no re.tenant_id filter,
 *     so only the JOIN tenant predicates can zero it.
 *   - RA-513g (D1): no revision_events row points at a project_id missing from
 *     project_contexts (the namespace claim, SPEC §2.3), with at least 1 row total.
 *
 * MUTATES FIXTURE STATE. RA-513c moves FIXTURE.docId to a neighbour status and
 * RA-513d moves it back, adding two STATUS_CHANGED rows to revision_events for
 * the fixture project. A leg that runs after this one and depends on the doc's
 * status or on the ledger row count must account for that.
 *
 * RA-513e/f DEPEND ON LEDGER ROWS. The seed deletes the fixture project's
 * revision_events and inserts none, so their anti-vacuity rows come from RA-513c/d
 * (earlier in this process) or from earlier CI legs. In a D1-only local run with no
 * preview they FAIL as vacuous; they are never skipped.
 *
 * WHAT THIS DOES NOT PROVE, stated so a green tick cannot be read as more.
 *   - The AI tool path (`manageDocumentRegister` transition). `POST
 *     /api/v1/ai/chat` returns 503 without `ANTHROPIC_API_KEY`
 *     (src/lib/ai/provider.ts:52-58); the tool gate is pinned by unit tests in
 *     Sprint 3.
 *   - The closeout runtime path: its 2xx is not attributable to the ledger read
 *     (SPEC §8.A fact 3). The scoped ledger read is proved by D1 legs RA-513e/f, and
 *     the closeout call site by unit pin T11 only.
 *   - RA-513a's cross-tenant case. `dr.tenant_id = ?` alone would zero it, so the
 *     JOIN-level tenant predicates are pinned by text and bind order only (T1/T2).
 *   - RA-513b's 403 comes from the route's private ownership gate
 *     ([docId]/route.ts:162-172) BEFORE `transitionDocStatus` runs. The leg proves
 *     the OUTCOME (no cross-user write on the live Worker), not the P05 predicate,
 *     which RA-513a proves.
 *   - RA-513g measures the CI job's local D1, not production.
 *
 * HOW THE PRODUCTION STATEMENT IS EXECUTED. Same mechanism as
 * verify-ebatt-504-list-register-ownership-runtime.ts: invoke the REAL function
 * against a capturing D1 stub whose `first()` resolves null and whose `all()`
 * resolves no rows (so each function prepares exactly one statement and returns),
 * take the exact `sql` and `params`, and substitute the params into the `?`s left
 * to right. The `?`-count vs params-length assertion in `inline()` is load-bearing.
 * The SQL is never re-typed here.
 *
 * Importing `FIXTURE` from the seed module never shells out to wrangler — the seed
 * guards its own entrypoint on `process.argv[1]`.
 *
 * NEVER SELF-SKIPS (SPEC §8.A). A missing fixture, an unreachable local D1 or an
 * unreachable preview means the harness broke: the affected legs are emitted as
 * FAIL and the process exits non-zero.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   a preview on BASE_URL (RA-513b–d, and through them RA-513e/f), default http://localhost:8788
 * Run:
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-513-doc-write-ownership-runtime
 */
import { runProbeCommand } from "./lib/probe-command";

import {
  transitionDocStatus,
  DOC_REGISTER_OWNER_JOIN,
  DOC_REGISTER_OWNER_PREDICATE,
} from "../src/lib/doc-register/queries";
// Direct, not the barrel: Sprint 3's barrel edit must leave this import unchanged.
import {
  verifyEventChainForUser,
  REVISION_EVENTS_OWNER_JOIN,
  REVISION_EVENTS_OWNER_PREDICATE,
} from "../src/lib/doc-register/event-ledger";
import { VALID_TRANSITIONS, type DocStatus } from "../src/lib/doc-register/types";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";

/** Local D1 target: the stable `DB` binding, not the drifting database_name. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/** transitionDocStatus's ownership SELECT binds (tenantId ×3, docId, projectId, userId). */
const EXPECTED_PARAM_COUNT = 6;
/** The owner's scoped SELECT must find the fixture doc exactly once. */
const EXPECTED_OWNER_ROWS = 1;
const EXPECTED_NON_OWNER_ROWS = 0;
/** RA-513c must add exactly one STATUS_CHANGED row for the owner. */
const EXPECTED_OWNER_EVENT_DELTA = 1;

/** verifyEventChainForUser binds (tenantId ×2, projectId, userId). */
const EXPECTED_LEDGER_PARAM_COUNT = 4;
const LEDGER_ORDER_SUFFIX = " ORDER BY re.created_at ASC";
/** RA-513f: a tenant that owns nothing, so only the JOIN tenant predicates decide. */
const WRONG_TENANT = "not-ebatt-513";
/** RA-513e/f/g anti-vacuity: 0 rows everywhere proves nothing. */
const MIN_LEDGER_ROWS = 1;
const EXPECTED_ORPHAN_ROWS = 0;
/** Orphan ids quoted in a RA-513g failure detail. */
const ORPHAN_SAMPLE_SIZE = 5;
const VACUOUS_LEDGER = "vacuous: no revision_events for the fixture project (RA-513c/d did not write)";

const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;

/** First chars of an HTTP body quoted in a failure detail. */
const BODY_SLICE_CHARS = 300;

/** Status used for the non-owner PUT if the fixture has no reversible neighbour. */
const FALLBACK_TARGET: DocStatus = "S1";

const RESEED =
  "Run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` then " +
  "`npx tsx scripts/seed-runtime-acceptance-e2e.ts`. This probe never skips (SPEC §8.A).";

const failures: string[] = [];
const emitted = new Set<string>();

/** verify-ebatt-504-…ts, plus emitted-leg tracking for the crash handler. The TWO
 *  SPACES are load-bearing: scripts/ra-floor-guard.sh counts `PASS  RA-` lines. */
function check(name: string, ok: boolean, detail: string): void {
  emitted.add(name);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

const LEG_A = "RA-513a transition ownership SELECT: owner 1 row, same-tenant non-owner 0 rows";
const LEG_B = "RA-513b non-owner PUT /api/v1/doc-register/{docId} is 403 and writes nothing";
const LEG_C = "RA-513c owner PUT transitions the doc through the scoped SELECT (200 + ledger row)";
const LEG_D = "RA-513d owner PUT restores the fixture doc's original status";
const LEG_E = "RA-513e ledger SELECT: owner sees the unscoped id set, same-tenant non-owner 0 rows";
const LEG_F = "RA-513f ledger SELECT: owner with a wrong tenant 0 rows (JOIN tenant predicates)";
const LEG_G = "RA-513g every revision_events.project_id resolves in project_contexts";
const ALL_LEGS = [LEG_A, LEG_B, LEG_C, LEG_D, LEG_E, LEG_F, LEG_G];

function failAll(legs: string[], detail: string): void {
  for (const leg of legs) check(leg, false, detail);
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message.split("\n")[0] : String(err);
}

// --- Executing the production statement -------------------------------------

type Db = Parameters<typeof transitionDocStatus>[0];

interface Captured {
  sql: string;
  params: unknown[];
}

/** `first()` resolves null, so transitionDocStatus prepares ONE statement and returns;
 *  `all()` resolves no rows, so verifyEventChainForUser prepares ONE as well. */
function capturingDb(into: Captured[]): Db {
  const db = {
    prepare(sql: string) {
      const record: Captured = { sql, params: [] };
      into.push(record);
      const statement = {
        bind(...params: unknown[]) {
          record.params = params;
          return statement;
        },
        first: async () => null,
        all: async () => ({ results: [] }),
        run: async () => ({ meta: { changes: 0 } }),
      };
      return statement;
    },
    batch: async () => [],
  };
  return db as unknown as Db;
}

/** Capture what the real function prepares and binds for this principal. */
async function captureTransition(userId: string, tenantId: string): Promise<Captured> {
  const into: Captured[] = [];
  await transitionDocStatus(
    capturingDb(into),
    tenantId,
    FIXTURE.docId,
    FIXTURE.projectId,
    "S1",
    userId,
  );
  if (into.length !== 1) {
    throw new Error(`expected transitionDocStatus to prepare exactly 1 statement, saw ${into.length}`);
  }
  return into[0];
}

/** Capture what the real scoped ledger read prepares and binds for this principal. */
async function captureLedger(userId: string, tenantId: string): Promise<Captured> {
  const into: Captured[] = [];
  await verifyEventChainForUser(capturingDb(into), tenantId, FIXTURE.projectId, userId);
  if (into.length !== 1) {
    throw new Error(`expected verifyEventChainForUser to prepare exactly 1 statement, saw ${into.length}`);
  }
  return into[0];
}

/** A SQL literal. Every value here is a fixture constant, never user input. */
function literal(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** Substitute the captured params into the captured `?`s, left to right. */
function inline({ sql, params }: Captured): string {
  const placeholders = (sql.match(/\?/g) ?? []).length;
  if (placeholders !== params.length) {
    // Loud on purpose: a silent off-by-one still produces runnable SQL with the
    // wrong values in the wrong columns.
    throw new Error(
      `placeholder/param mismatch: statement has ${placeholders} '?' but ${params.length} bound value(s). ` +
        `sql=${sql}`,
    );
  }
  let i = 0;
  return sql.replace(/\?/g, () => literal(params[i++]));
}

/** One statement per call: `--json` returns one result object PER statement. */
function runSql(command: string): Array<Record<string, unknown>> {
  const out = runProbeCommand({
    label: "wrangler d1 execute DB",
    file: "npx",
    args: ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--json", "--command", command],
    redact: [command],
  }).toString("utf8");
  const parsed: unknown = JSON.parse(out);
  if (Array.isArray(parsed)) {
    return (parsed[0] as { results?: Array<Record<string, unknown>> })?.results ?? [];
  }
  return (parsed as { results?: Array<Record<string, unknown>> }).results ?? [];
}

// --- Fixture reads (UNSCOPED on purpose: they observe, they do not assert P05) ---

function currentStatus(): DocStatus | null {
  const rows = runSql(`SELECT current_status FROM doc_register WHERE id = ${literal(FIXTURE.docId)}`);
  return rows.length === 1 ? (String(rows[0].current_status) as DocStatus) : null;
}

/** The fixture project's ledger ids, read without the ownership join. */
function fixtureLedgerIds(): Set<string> {
  const rows = runSql(`SELECT id FROM revision_events WHERE project_id = ${literal(FIXTURE.projectId)}`);
  return new Set(rows.map((r) => String(r.id)));
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((id) => b.has(id));
}

function eventCount(actorId: string, statusChangedOnly: boolean): number {
  const typeFilter = statusChangedOnly ? " AND event_type = 'STATUS_CHANGED'" : "";
  const rows = runSql(
    `SELECT COUNT(*) AS n FROM revision_events WHERE doc_id = ${literal(FIXTURE.docId)} ` +
      `AND actor_id = ${literal(actorId)}${typeFilter}`,
  );
  return Number(rows[0]?.n ?? -1);
}

/** A neighbour we can move to AND back from, so the probe leaves the fixture as found. */
function reversibleTarget(from: DocStatus): DocStatus | null {
  return VALID_TRANSITIONS[from].find((to) => VALID_TRANSITIONS[to].includes(from)) ?? null;
}

/** `retries: 0`: a retried PUT could apply a transition twice. Throws on transport failure. */
async function putTransition(sessionId: string, targetStatus: DocStatus, label: string) {
  return probeFetch(
    `${BASE_URL}/api/v1/doc-register/${encodeURIComponent(FIXTURE.docId)}`,
    {
      method: "PUT",
      headers: {
        cookie: `${SESSION_CONFIG.COOKIE_NAME}=${sessionId}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ projectId: FIXTURE.projectId, targetStatus }),
    },
    { label: `§8.A EBATT-513 ${label}`, retries: 0 },
  );
}

// --- Pre-check --------------------------------------------------------------

/** Anti-drift: both statements must be built from the exported fragments. */
async function fragmentDrift(): Promise<string | null> {
  const c = await captureTransition(FIXTURE.userId, FIXTURE.tenantId);
  const composed =
    c.sql.includes(DOC_REGISTER_OWNER_JOIN) &&
    c.sql.endsWith(DOC_REGISTER_OWNER_PREDICATE) &&
    c.params.length === EXPECTED_PARAM_COUNT;
  if (!composed) {
    return (
      `production statement no longer composed from the exported fragments ` +
      `(params=${c.params.length}, sql=${c.sql})`
    );
  }
  return ledgerFragmentDrift();
}

/** Anti-drift for the Sprint 2 ledger read (SPEC §8.A). */
async function ledgerFragmentDrift(): Promise<string | null> {
  const c = await captureLedger(FIXTURE.userId, FIXTURE.tenantId);
  const composed =
    c.sql.includes(REVISION_EVENTS_OWNER_JOIN) &&
    c.sql.endsWith(REVISION_EVENTS_OWNER_PREDICATE + LEDGER_ORDER_SUFFIX) &&
    c.params.length === EXPECTED_LEDGER_PARAM_COUNT;
  return composed
    ? null
    : `ledger statement no longer composed from the exported fragments ` +
        `(params=${c.params.length}, sql=${c.sql})`;
}

// --- Legs -------------------------------------------------------------------

async function runLegA(): Promise<void> {
  try {
    const owner = runSql(inline(await captureTransition(FIXTURE.userId, FIXTURE.tenantId))).length;
    const nonOwner = runSql(
      inline(await captureTransition(FIXTURE.nonOwnerUserId, FIXTURE.tenantId)),
    ).length;
    check(
      LEG_A,
      owner === EXPECTED_OWNER_ROWS && nonOwner === EXPECTED_NON_OWNER_ROWS,
      `owner rows=${owner} (want ${EXPECTED_OWNER_ROWS}), non-owner rows=${nonOwner} ` +
        `(want ${EXPECTED_NON_OWNER_ROWS}). Owner 0 means the fixture is missing or the predicate is broken. ${RESEED}`,
    );
  } catch (err) {
    check(LEG_A, false, `local D1 is unreachable (${errMsg(err)}). ${RESEED}`);
  }
}

async function runLegB(original: DocStatus): Promise<void> {
  const beforeNonOwner = eventCount(FIXTURE.nonOwnerUserId, false);
  let status = 0;
  let text = "";
  try {
    const res = await putTransition(
      FIXTURE.nonOwnerSessionId,
      reversibleTarget(original) ?? FALLBACK_TARGET,
      "RA-513b non-owner",
    );
    status = res.status;
    text = res.text;
  } catch (err) {
    check(LEG_B, false, `preview unreachable at ${BASE_URL}: ${errMsg(err)}`);
    return;
  }
  const after = currentStatus();
  const afterNonOwner = eventCount(FIXTURE.nonOwnerUserId, false);
  check(
    LEG_B,
    status === HTTP_FORBIDDEN && after === original && afterNonOwner === beforeNonOwner,
    `got ${status} (want ${HTTP_FORBIDDEN}); status ${original} -> ${after}; ` +
      `non-owner events ${beforeNonOwner} -> ${afterNonOwner} — ${text.slice(0, BODY_SLICE_CHARS)}`,
  );
}

/** Returns true iff the fixture doc actually moved, so RA-513d knows to restore it. */
async function runLegC(original: DocStatus, target: DocStatus): Promise<boolean> {
  const beforeOwner = eventCount(FIXTURE.userId, true);
  let status = 0;
  let text = "";
  try {
    const res = await putTransition(FIXTURE.sessionId, target, "RA-513c owner");
    status = res.status;
    text = res.text;
  } catch (err) {
    check(LEG_C, false, `preview unreachable at ${BASE_URL}: ${errMsg(err)}`);
    return false;
  }
  const after = currentStatus();
  const afterOwner = eventCount(FIXTURE.userId, true);
  check(
    LEG_C,
    status === HTTP_OK && after === target && afterOwner === beforeOwner + EXPECTED_OWNER_EVENT_DELTA,
    `got ${status} (want ${HTTP_OK}); status ${original} -> ${after} (want ${target}); ` +
      `owner STATUS_CHANGED ${beforeOwner} -> ${afterOwner} — ${text.slice(0, BODY_SLICE_CHARS)}`,
  );
  return after === target;
}

async function runLegD(original: DocStatus): Promise<void> {
  let status = 0;
  let text = "";
  try {
    const res = await putTransition(FIXTURE.sessionId, original, "RA-513d owner restore");
    status = res.status;
    text = res.text;
  } catch (err) {
    check(LEG_D, false, `preview unreachable at ${BASE_URL}: ${errMsg(err)}`);
    return;
  }
  const after = currentStatus();
  check(
    LEG_D,
    status === HTTP_OK && after === original,
    `got ${status} (want ${HTTP_OK}); status now ${after} (want ${original}) — ${text.slice(0, BODY_SLICE_CHARS)}`,
  );
}

async function runHttpLegs(): Promise<void> {
  const httpLegs = [LEG_B, LEG_C, LEG_D];
  let original: DocStatus | null;
  try {
    original = currentStatus();
  } catch (err) {
    failAll(httpLegs, `local D1 is unreachable (${errMsg(err)}). ${RESEED}`);
    return;
  }
  if (original === null) {
    failAll(httpLegs, `fixture doc ${FIXTURE.docId} missing — run the seed. ${RESEED}`);
    return;
  }

  await runLegB(original);

  const target = reversibleTarget(original);
  if (target === null) {
    failAll(
      [LEG_C, LEG_D],
      `fixture doc in immutable status ${original}; reseed with \`npx tsx scripts/seed-runtime-acceptance-e2e.ts\``,
    );
    return;
  }
  const moved = await runLegC(original, target);
  if (!moved) {
    check(LEG_D, false, "not attempted: RA-513c did not transition");
    return;
  }
  await runLegD(original);
}

/** Returns the unscoped id set U so RA-513f can reuse it; null if it could not be read. */
async function runLegE(): Promise<Set<string> | null> {
  try {
    const unscoped = fixtureLedgerIds();
    const ownerRows = runSql(inline(await captureLedger(FIXTURE.userId, FIXTURE.tenantId)));
    const owner = new Set(ownerRows.map((r) => String(r.id)));
    const nonOwner = runSql(inline(await captureLedger(FIXTURE.nonOwnerUserId, FIXTURE.tenantId))).length;
    const sizes =
      `unscoped=${unscoped.size}, owner=${owner.size} (same set: ${sameSet(owner, unscoped)}), ` +
      `non-owner rows=${nonOwner} (want ${EXPECTED_NON_OWNER_ROWS})`;
    check(
      LEG_E,
      unscoped.size >= MIN_LEDGER_ROWS && sameSet(owner, unscoped) && nonOwner === EXPECTED_NON_OWNER_ROWS,
      unscoped.size < MIN_LEDGER_ROWS ? `${VACUOUS_LEDGER}; ${sizes}` : sizes,
    );
    return unscoped;
  } catch (err) {
    check(LEG_E, false, `local D1 is unreachable (${errMsg(err)}). ${RESEED}`);
    return null;
  }
}

async function runLegF(unscopedFromE: Set<string> | null): Promise<void> {
  try {
    const unscoped = unscopedFromE ?? fixtureLedgerIds();
    const wrongTenant = runSql(inline(await captureLedger(FIXTURE.userId, WRONG_TENANT))).length;
    const sizes = `wrong-tenant rows=${wrongTenant} (want 0), unscoped=${unscoped.size}`;
    check(
      LEG_F,
      wrongTenant === 0 && unscoped.size >= MIN_LEDGER_ROWS,
      unscoped.size < MIN_LEDGER_ROWS ? `${VACUOUS_LEDGER}; ${sizes}` : sizes,
    );
  } catch (err) {
    check(LEG_F, false, `local D1 is unreachable (${errMsg(err)}). ${RESEED}`);
  }
}

function runLegG(): void {
  try {
    const orphans = runSql(
      "SELECT re.id FROM revision_events re LEFT JOIN project_contexts pc ON pc.id = re.project_id " +
        "WHERE pc.id IS NULL",
    );
    const total = Number(runSql("SELECT COUNT(*) AS n FROM revision_events")[0]?.n ?? -1);
    const sample = orphans.slice(0, ORPHAN_SAMPLE_SIZE).map((r) => String(r.id));
    check(
      LEG_G,
      orphans.length === EXPECTED_ORPHAN_ROWS && total >= MIN_LEDGER_ROWS,
      `orphan rows=${orphans.length} (want ${EXPECTED_ORPHAN_ROWS}) [${sample.join(", ")}], ` +
        `total revision_events=${total} (want >= ${MIN_LEDGER_ROWS}). ` +
        `Orphans mean SPEC §2.3 is wrong for this table.`,
    );
  } catch (err) {
    check(LEG_G, false, `local D1 is unreachable (${errMsg(err)}). ${RESEED}`);
  }
}

// --- Main -------------------------------------------------------------------

async function main(): Promise<void> {
  console.log(
    "[§8.A] EBATT-513 transitionDocStatus + verifyEventChainForUser ownership scoping " +
      "against local D1 + preview route",
  );

  const drift = await fragmentDrift();
  if (drift) {
    failAll(ALL_LEGS, drift);
    report();
    return;
  }

  await runLegA();
  await runHttpLegs();
  const unscoped = await runLegE();
  await runLegF(unscoped);
  runLegG();
  report();
}

function report(): void {
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`\nAll ${ALL_LEGS.length} §8.A legs passed (real local D1 + preview route).`);
}

void main().catch((err) => {
  // A crash must still emit every leg not yet emitted: ra-floor-guard reads `FAIL  RA-` lines.
  const detail = `probe crashed: ${err instanceof Error ? err.message : String(err)}`;
  failAll(
    ALL_LEGS.filter((leg) => !emitted.has(leg)),
    detail,
  );
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
