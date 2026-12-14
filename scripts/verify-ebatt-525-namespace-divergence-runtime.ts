/**
 * EBATT-525 §8.A runtime acceptance: browser-free. Makes the runtime claims of
 * adr/ADR-029-project-id-namespace-divergence.md falsifiable.
 *
 * WHAT THIS PROVES.
 *   - RA-525a (HTTP, `403` shape): GET /api/v1/design-package/{id}/complete refuses
 *     the owner of a design_packages row keyed to a project_contexts id with 403
 *     `authorization_error`, the ownership branch of the route's private
 *     project_workflows check, not its 404 or a 401.
 *   - RA-525b (HTTP, `RESILIENT` shape): /design-packages/{id}, gated by
 *     getPackageOwnerUserId, renders that same package for the owner and
 *     notFound() for a same-tenant non-owner (the NOT_FOUND_DIGEST, not the
 *     visible not-found text, which every page's RSC payload carries).
 *   - RA-525c (HTTP): the same /complete check admits the owner of a package keyed
 *     to a project_workflows id (200, result.packageId) and refuses the non-owner
 *     (403). Together with RA-525a: the check asserts the legacy namespace.
 *   - RA-525d (D1, `UNSATISFIABLE` write half): doc_register rejects a row keyed to
 *     a project_workflows id with `FOREIGN KEY constraint failed`, and accepts the
 *     identical row keyed to a project_contexts id (so the failure is the FK).
 *   - RA-525e (D1, `WRONG-ANSWER` query half): the REAL getActiveWorkflow binds only
 *     userId, and its statement returns a project_workflows row for a caller who
 *     also owns a project_contexts project.
 *
 * RA-525a, RA-525c AND RA-525e PIN RECORDED DEFECTS. A fix to one of those sites
 * turns its leg red on purpose. The fixing PR updates the ADR-029 Decision 2 row
 * and inverts the leg (ADR-029 Consequences). Do not delete them.
 *
 * WHAT THIS DOES NOT PROVE, stated so a green tick cannot be read as more.
 *   - It does not drive POST /api/v1/design-package/{id}/file: no upload, no R2
 *     write, and no 500 is asserted. The route's check half is RA-525a/c (the
 *     /complete check is the same SQL) and its write half is RA-525d.
 *   - It does not prove compileDesignPackage calls getActiveWorkflow. That is static
 *     (src/lib/ai/tools/package-tools.ts:148). No CI path reaches the tool: getAIEnv
 *     returns null without ANTHROPIC_API_KEY (src/lib/ai/provider.ts:52-58), and the
 *     chat route then answers 503.
 *   - It measures the CI job's local D1, not production.
 *
 * FIXTURE. Probe-owned rows only; the shared seed is not edited. Two design_packages
 * rows (project_id has no FK, migrations/0023_design-packages.sql:8) are written
 * delete-first so a rerun is idempotent, and one doc_register row is written and
 * removed inside RA-525d. A `finally` block deletes all four probe ids.
 *
 * HOW THE PRODUCTION STATEMENT IS EXECUTED (RA-525e). Same mechanism as
 * verify-ebatt-513-doc-write-ownership-runtime.ts: call the REAL function against a
 * capturing D1 stub whose `first()` resolves null, take the exact `sql` and `params`,
 * and substitute the params into the `?`s left to right. The SQL is never re-typed.
 *
 * Importing `FIXTURE` from the seed module never shells out to wrangler: the seed
 * guards its own entrypoint on `process.argv[1]`.
 *
 * NEVER SELF-SKIPS. An unreachable preview emits RA-525a–c as FAIL; an unreachable
 * local D1 emits all five as FAIL. The process exits non-zero on any FAIL.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   a preview on BASE_URL (RA-525a–c), default http://localhost:8788
 * Run:
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-525-namespace-divergence-runtime
 */
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";

import { getActiveWorkflow } from "../src/lib/project-workflow/queries";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { probeFetch } from "./lib/probe-fetch";
import { runProbeCommand } from "./lib/probe-command";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";

/** Local D1 target: the stable `DB` binding, not the drifting database_name. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/** Probe-owned ids. The 525e prefix collides with no seed id (seed uses 339e…). */
const PKG_CANONICAL_ID = "525e0000-0000-4000-8000-000000000001"; // project_id = FIXTURE.projectId
const PKG_LEGACY_ID = "525e0000-0000-4000-8000-000000000002"; // project_id = FIXTURE.workflowProjectId
const DOC_CONTROL_ID = "525e0000-0000-4000-8000-000000000003"; // RA-525d, project_contexts key
const DOC_LEGACY_ID = "525e0000-0000-4000-8000-000000000004"; // RA-525d, project_workflows key
/** Rendered by DesignPackageDetailClient from design_packages.error_message. */
const CANONICAL_MARKER = "E2E-525 canonical-key package";
const LEGACY_MARKER = "E2E-525 legacy-key package";
/**
 * The digest Next 15 streams when a server component throws notFound(). NOT the
 * visible "This page could not be found." text: every App Router page on this
 * runtime carries that text in the root layout's RSC `notFound` slot, so it is in
 * the owner's body too (measured 2026-09-28, EBATT-525 builder). The digest
 * appears only when notFound() actually ran. notFound() is served with HTTP 200
 * here (verify-ebatt-498…:62-80), so status is printed, not asserted.
 */
const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";
const FK_FAILURE = "FOREIGN KEY constraint failed";
const ADR = "adr/ADR-029-project-id-namespace-divergence.md";

const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const HTTP_REDIRECT_MIN = 300;
const HTTP_REDIRECT_MAX = 399;
const AUTHZ_ERROR = "authorization_error";
const PENDING = "PENDING";
/** First chars of an HTTP body quoted in a failure detail. */
const BODY_SLICE_CHARS = 300;

const RESEED =
  "Run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` then " +
  "`npx tsx scripts/seed-runtime-acceptance-e2e.ts`. This probe never skips.";

const LEG_A = "RA-525a 403 shape: owner of a project_contexts-keyed package is refused by GET /api/v1/design-package/{id}/complete";
const LEG_B = "RA-525b RESILIENT shape: /design-packages/{id} admits that same owner and refuses a same-tenant non-owner";
const LEG_C = "RA-525c the /complete check is the legacy namespace: owner of a project_workflows-keyed package is admitted (200), non-owner 403";
const LEG_D = "RA-525d UNSATISFIABLE write half: doc_register rejects a project_workflows id (FK) and accepts the same row keyed to project_contexts";
const LEG_E = "RA-525e WRONG-ANSWER query half: getActiveWorkflow binds only userId and returns a project_workflows row while the caller owns a project_contexts project";
const ALL_LEGS = [LEG_A, LEG_B, LEG_C, LEG_D, LEG_E];
const HTTP_LEGS = [LEG_A, LEG_B, LEG_C];

/** Failure suffix for a leg that pins a recorded defect (RA-525a/c/e). */
function recorded(shape: string): string {
  return (
    ` — ${ADR} Decision 2 row "${shape}" records this; if a fix changed it, ` +
    "update that row and invert this leg in the same PR"
  );
}

/** Failure suffix for a leg that pins a non-defect fact (RA-525b/d). */
function registerWrong(leg: string): string {
  return ` — ${ADR} evidence register (${leg}) is now wrong; correct the ADR before changing this leg`;
}

const failures: string[] = [];
const emitted = new Set<string>();

/** Copied from verify-ebatt-513-…ts. The TWO SPACES are load-bearing:
 *  scripts/ra-floor-guard.sh counts `PASS  RA-` lines. */
function check(name: string, ok: boolean, detail: string): void {
  emitted.add(name);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

function failAll(legs: string[], detail: string): void {
  for (const leg of legs) check(leg, false, detail);
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message.split("\n")[0] : String(err);
}

// --- Local D1 ---------------------------------------------------------------

type Db = Parameters<typeof getActiveWorkflow>[0];

interface Captured {
  sql: string;
  params: unknown[];
}

/** `first()` resolves null, so getActiveWorkflow prepares ONE statement and returns. */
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

/** A SQL literal. Every value here is a probe constant or a FIXTURE literal, never user input. */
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

function wranglerArgs(sql: string): string[] {
  return ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--json", "--command", sql];
}

/** One statement per call: `--json` returns one result object PER statement. Throws on non-zero exit. */
function runSql(command: string): Array<Record<string, unknown>> {
  const out = runProbeCommand({
    label: "wrangler d1 execute DB",
    file: "npx",
    args: wranglerArgs(command),
    redact: [command],
  }).toString("utf8");
  const parsed: unknown = JSON.parse(out);
  if (Array.isArray(parsed)) {
    return (parsed[0] as { results?: Array<Record<string, unknown>> })?.results ?? [];
  }
  return (parsed as { results?: Array<Record<string, unknown>> }).results ?? [];
}

/** Runs one statement on local D1; returns combined output, or the error text if wrangler exits non-zero. */
function d1Try(sql: string): { ok: boolean; out: string } {
  try {
    const out = execFileSync("npx", wranglerArgs(sql), {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, out };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, out: `${e.stdout ?? ""}\n${e.stderr ?? ""}\n${e.message ?? ""}` };
  }
}

// --- Fixture ----------------------------------------------------------------

const PROBE_PACKAGE_IDS = [PKG_CANONICAL_ID, PKG_LEGACY_ID].map(literal).join(", ");
const PROBE_DOC_IDS = [DOC_CONTROL_ID, DOC_LEGACY_ID].map(literal).join(", ");

function packageRow(id: string, projectId: string, workflowId: string | null, marker: string): string {
  return `(${[id, projectId, workflowId, "TECHNICAL_DOCS", PENDING, FIXTURE.userId, marker].map(literal).join(", ")})`;
}

function cleanupFixture(): void {
  runSql(`DELETE FROM design_packages WHERE id IN (${PROBE_PACKAGE_IDS})`);
  runSql(`DELETE FROM doc_register WHERE id IN (${PROBE_DOC_IDS})`);
}

/** Delete-first, then insert both packages. The legacy row mirrors design-package/data/route.ts. */
function seedFixture(): void {
  cleanupFixture();
  runSql(
    "INSERT INTO design_packages (id, project_id, workflow_id, package_type, status, created_by, error_message) VALUES " +
      packageRow(PKG_CANONICAL_ID, FIXTURE.projectId, null, CANONICAL_MARKER) +
      ", " +
      packageRow(PKG_LEGACY_ID, FIXTURE.workflowProjectId, FIXTURE.workflowProjectId, LEGACY_MARKER),
  );
}

// --- HTTP -------------------------------------------------------------------

interface Got {
  status: number;
  text: string;
  location: string | null;
}

/** `retries: 0` so a flake shows as a FAIL, not a slow pass. Throws on transport failure. */
async function get(path: string, sessionId: string, label: string): Promise<Got> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${sessionId}` }, redirect: "manual" },
    { label: `§8.A EBATT-525 ${label}`, retries: 0 },
  );
  return { status: res.status, text: res.text, location: res.headers.get("location") };
}

function isRedirect(got: Got): boolean {
  return got.status >= HTTP_REDIRECT_MIN && got.status <= HTTP_REDIRECT_MAX;
}

function summarise(got: Got): string {
  const where = isRedirect(got) ? ` location=${got.location ?? "(none)"}` : "";
  return `${got.status}${where} ${got.text.slice(0, BODY_SLICE_CHARS)}`;
}

interface Envelope {
  error?: { type?: string };
  result?: { packageId?: string; status?: string };
}

function envelope(got: Got): Envelope {
  try {
    return JSON.parse(got.text) as Envelope;
  } catch {
    // Not JSON (an HTML error page, a redirect body): the leg reports the raw body.
    return {};
  }
}

function isAuthzDenial(got: Got): boolean {
  return got.status === HTTP_FORBIDDEN && envelope(got).error?.type === AUTHZ_ERROR;
}

const completePath = (id: string): string => `/api/v1/design-package/${encodeURIComponent(id)}/complete`;

async function legA(): Promise<void> {
  const owner = await get(completePath(PKG_CANONICAL_ID), FIXTURE.sessionId, "RA-525a owner");
  check(
    LEG_A,
    isAuthzDenial(owner),
    `owner got ${summarise(owner)} (want ${HTTP_FORBIDDEN} ${AUTHZ_ERROR})${recorded("403")}`,
  );
}

async function legB(): Promise<void> {
  const path = `/design-packages/${encodeURIComponent(PKG_CANONICAL_ID)}`;
  const owner = await get(path, FIXTURE.sessionId, "RA-525b owner");
  const nonOwner = await get(path, FIXTURE.nonOwnerSessionId, "RA-525b non-owner");
  console.log(`      RA-525b status (printed, not asserted): owner=${owner.status} non-owner=${nonOwner.status}`);
  const ownerOk =
    !isRedirect(owner) && owner.text.includes(CANONICAL_MARKER) && !owner.text.includes(NOT_FOUND_DIGEST);
  const nonOwnerOk =
    !isRedirect(nonOwner) && nonOwner.text.includes(NOT_FOUND_DIGEST) && !nonOwner.text.includes(CANONICAL_MARKER);
  check(
    LEG_B,
    ownerOk && nonOwnerOk,
    `owner ok=${ownerOk} (${summarise(owner)}); non-owner ok=${nonOwnerOk} (${summarise(nonOwner)})${registerWrong("RA-525b")}`,
  );
}

async function legC(): Promise<void> {
  const owner = await get(completePath(PKG_LEGACY_ID), FIXTURE.sessionId, "RA-525c owner");
  const nonOwner = await get(completePath(PKG_LEGACY_ID), FIXTURE.nonOwnerSessionId, "RA-525c non-owner");
  const result = envelope(owner).result;
  const ownerOk = owner.status === HTTP_OK && result?.packageId === PKG_LEGACY_ID && result?.status === PENDING;
  check(
    LEG_C,
    ownerOk && isAuthzDenial(nonOwner),
    `owner got ${summarise(owner)} (want ${HTTP_OK}, packageId ${PKG_LEGACY_ID}, ${PENDING}); ` +
      `non-owner got ${summarise(nonOwner)} (want ${HTTP_FORBIDDEN} ${AUTHZ_ERROR})${recorded("UNSATISFIABLE")}`,
  );
}

/** Runs RA-525a–c in order. The first transport failure marks every remaining HTTP leg FAIL. */
async function runHttpLegs(): Promise<void> {
  for (const [leg, run] of [
    [LEG_A, legA],
    [LEG_B, legB],
    [LEG_C, legC],
  ] as const) {
    try {
      await run();
    } catch (err) {
      failAll(
        HTTP_LEGS.filter((l) => !emitted.has(l)),
        `preview unreachable at ${BASE_URL} during ${leg.slice(0, 7)} (${errMsg(err)})`,
      );
      return;
    }
  }
}

// --- D1 legs ----------------------------------------------------------------

function docRegisterInsert(id: string, projectId: string, docNumber: string): string {
  // Column list copied from src/lib/doc-register/queries.ts:165 (createDocInRegister).
  return (
    "INSERT INTO doc_register (id, tenant_id, project_id, doc_number, title, doc_type, " +
    "originator, current_rev, current_status, user_id) VALUES (" +
    [id, FIXTURE.tenantId, projectId, docNumber, "E2E-525 FK probe", "OTHER", "SYSTEM"].map(literal).join(", ") +
    `, 1, 'S0', ${literal(FIXTURE.userId)})`
  );
}

function legD(): void {
  const legacy = d1Try(docRegisterInsert(DOC_LEGACY_ID, FIXTURE.workflowProjectId, "E2E-525-FK-LEGACY"));
  const control = d1Try(docRegisterInsert(DOC_CONTROL_ID, FIXTURE.projectId, "E2E-525-FK-CONTROL"));
  const cleanup = d1Try(`DELETE FROM doc_register WHERE id IN (${PROBE_DOC_IDS})`);
  const survivors = runSql(`SELECT COUNT(*) AS n FROM doc_register WHERE id IN (${PROBE_DOC_IDS})`);
  const fk = legacy.out.includes(FK_FAILURE);
  check(
    LEG_D,
    !legacy.ok && fk && control.ok && cleanup.ok && Number(survivors[0]?.n) === 0,
    `legacy ok=${legacy.ok} fk=${fk}; control ok=${control.ok}` +
      `${control.ok ? "" : ` (${control.out.trim().slice(0, BODY_SLICE_CHARS)})`}; ` +
      `cleanup ok=${cleanup.ok}; survivors=${survivors[0]?.n}${registerWrong("RA-525d")}`,
  );
}

async function legE(): Promise<void> {
  const into: Captured[] = [];
  await getActiveWorkflow(capturingDb(into), FIXTURE.userId);
  const bindsUserOnly = into.length === 1 && isDeepStrictEqual(into[0].params, [FIXTURE.userId]);
  const rows = into.length === 1 ? runSql(inline(into[0])) : [];
  const other = rows.find((r) => r.user_id === FIXTURE.userId && r.id !== FIXTURE.projectId);
  const canonical = runSql(
    `SELECT id FROM project_contexts WHERE id = ${literal(FIXTURE.projectId)} AND user_id = ${literal(FIXTURE.userId)}`,
  );
  check(
    LEG_E,
    bindsUserOnly && other !== undefined && canonical.length === 1,
    `statements=${into.length} params=${JSON.stringify(into[0]?.params)} (want [userId] only); ` +
      `rows=${rows.length} other-project row=${other ? String(other.id) : "none"}; ` +
      `caller's project_contexts rows=${canonical.length} (want 1). ${RESEED}${recorded("WRONG-ANSWER")}`,
  );
}

// --- Main -------------------------------------------------------------------

async function main(): Promise<void> {
  console.log("[§8.A] EBATT-525 ADR-029 namespace-divergence shapes against local D1 + preview");
  try {
    seedFixture();
  } catch (err) {
    failAll(ALL_LEGS, `local D1 is unreachable or the fixture insert failed (${errMsg(err)}). ${RESEED}`);
    report();
    return;
  }

  try {
    await runHttpLegs();
    for (const [leg, run] of [
      [LEG_D, legD],
      [LEG_E, legE],
    ] as const) {
      try {
        await run();
      } catch (err) {
        check(leg, false, `local D1 is unreachable (${errMsg(err)}). ${RESEED}`);
      }
    }
  } finally {
    try {
      cleanupFixture();
    } catch (err) {
      console.error(`[§8.A] EBATT-525 cleanup failed: ${errMsg(err)}`);
    }
  }
  report();
}

function report(): void {
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\nAll ${ALL_LEGS.length} §8.A legs passed (real local D1 + preview route).`);
}

void main().catch((err) => {
  // A crash must still emit every leg not yet emitted: ra-floor-guard reads `FAIL  RA-` lines.
  failAll(
    ALL_LEGS.filter((leg) => !emitted.has(leg)),
    `probe crashed: ${errMsg(err)}`,
  );
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
