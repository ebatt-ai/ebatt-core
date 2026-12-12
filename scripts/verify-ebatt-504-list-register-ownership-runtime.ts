/**
 * EBATT-504 §8.A runtime acceptance (Sprint 2, FINAL) — browser-free.
 *
 * WHAT THIS PROVES.
 *   - `listRegisterForUser` (src/lib/doc-register/queries.ts) emits a statement
 *     REAL SQLite accepts, composed from the exported `DOC_REGISTER_OWNER_JOIN` /
 *     `DOC_REGISTER_OWNER_PREDICATE` fragments (checked before any leg runs).
 *   - RA-504a: for the owner, the scoped read returns exactly the rows the
 *     unscoped read does (SPEC §3 journey 1 at D1 level), including FIXTURE.docId.
 *   - RA-504b: a same-tenant non-owner gets zero rows. Only the COALESCE owner
 *     predicate distinguishes this from RA-504a.
 *   - RA-504c: the owner under a foreign tenant gets zero rows.
 *   - RA-504d: the CI job's local D1 holds no `doc_register` row whose project_id
 *     is outside `project_contexts` (the "workflow arm is unreachable" claim).
 *   - RA-504e: the live `GET /api/v1/doc-register` route still answers 200 with
 *     the owner's register after the shared queries.ts / barrel edit.
 *
 * WHAT THIS DOES NOT PROVE, stated so a green tick cannot be read as more.
 *   - That the Worker reaches `listRegisterForUser` through either AI tool.
 *     `POST /api/v1/ai/chat` returns 503 without `ANTHROPIC_API_KEY`
 *     (src/lib/ai/provider.ts:52-58), and tool selection is model-driven. That
 *     `searchProjectDocuments` and `manageDocumentRegister` (list) call it with
 *     `(db, tenantId, projectId, userId)` is pinned by
 *     src/__tests__/ai/tools/list-register-ownership-binding.test.ts (T6–T10).
 *   - RA-504c does NOT isolate the JOIN-level `pc.tenant_id` / `pwu.tenant_id`
 *     predicates, and does NOT pin the `pwu.id` tightening. All three tenant binds
 *     carry the same value, so `dr.tenant_id = ?` in the WHERE clause alone zeroes
 *     the result. Isolating the JOIN predicates would need a doc_register row whose
 *     tenant differs from its project's, which the seed does not create. Those
 *     predicates are pinned by text and bind order only (Sprint 1 T2/T3).
 *   - RA-504d measures the CI job's LOCAL D1, after every earlier seed and gate
 *     has written to it. It is not a measurement of production data; the
 *     production-side claim rests on the enforced FK (migrations/0068…:51).
 *
 * HOW THE PRODUCTION STATEMENT IS EXECUTED. Same mechanism as
 * verify-ebatt-503-project-knowledge-ownership-runtime.ts: invoke the REAL
 * function against a capturing D1 stub, take the exact `sql` and `params`, and
 * substitute the params into the `?`s left to right. The `?`-count vs
 * params-length assertion in `inline()` is load-bearing. The SQL is never
 * re-typed here (SPEC §8.A anti-drift).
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
 *   (RA-504e only) a preview on BASE_URL, default http://localhost:8788
 *   npm run verify:runtime:list-register-ownership
 */
import { execFileSync } from "node:child_process";

import {
  listRegisterForUser,
  DOC_REGISTER_OWNER_JOIN,
  DOC_REGISTER_OWNER_PREDICATE,
} from "../src/lib/doc-register/queries";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";

/** Local D1 target: the stable `DB` binding, not the drifting database_name. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/** A tenant the fixture user does not belong to, for the cross-tenant leg. */
const WRONG_TENANT = "not-ebatt-504";

/** listRegisterForUser binds (tenantId ×3, projectId, userId). */
const EXPECTED_PARAM_COUNT = 5;

/** Cap on orphan ids named in an RA-504d failure detail. */
const MAX_ORPHANS_SHOWN = 10;

/** First chars of an HTTP body quoted in a failure detail. */
const BODY_SLICE_CHARS = 300;

const failures: string[] = [];

/** verify-ebatt-503-…ts, verbatim (499's variant records the name only). The TWO SPACES are load-bearing:
 *  scripts/ra-floor-guard.sh:51 counts `PASS  RA-` lines as §8.A legs. */
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

const LEG_A = "RA-504a owner's scoped register equals the unscoped register";
const LEG_B = "RA-504b same-tenant non-owner gets zero register rows";
const LEG_C = "RA-504c owner under a foreign tenant gets zero register rows";
const LEG_D = "RA-504d no doc_register row lies outside project_contexts (CI local D1)";
const LEG_E = "RA-504e GET /api/v1/doc-register still returns the owner's register";
const D1_LEGS = [LEG_A, LEG_B, LEG_C, LEG_D];
const ALL_LEGS = [...D1_LEGS, LEG_E];

// --- Executing the production statement -------------------------------------

type Db = Parameters<typeof listRegisterForUser>[0];

interface Captured {
  sql: string;
  params: unknown[];
}

/** The narrowest D1 surface listRegisterForUser touches: `prepare().bind().all()`. */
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
  };
  return db as unknown as Db;
}

interface ListArgs {
  tenantId: string;
  projectId: string;
  userId: string;
}

/** Capture what the real function prepares and binds. */
async function capture(args: ListArgs): Promise<Captured> {
  const into: Captured[] = [];
  await listRegisterForUser(capturingDb(into), args.tenantId, args.projectId, args.userId);
  if (into.length !== 1) {
    throw new Error(
      `expected listRegisterForUser to prepare exactly 1 statement, saw ${into.length}`,
    );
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
  const out = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--json", "--command", command],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const parsed: unknown = JSON.parse(out);
  if (Array.isArray(parsed)) {
    return (parsed[0] as { results?: Array<Record<string, unknown>> })?.results ?? [];
  }
  return (parsed as { results?: Array<Record<string, unknown>> }).results ?? [];
}

async function scopedIds(args: ListArgs): Promise<string[]> {
  return ids(runSql(inline(await capture(args))));
}

function ids(rows: Array<Record<string, unknown>>): string[] {
  return rows.map((r) => String(r.id)).sort();
}

function failAll(legs: string[], detail: string): void {
  for (const leg of legs) check(leg, false, detail);
}

// --- Pre-checks -------------------------------------------------------------

/** Anti-drift: the statement must be built from the exported fragments. Returns
 *  a failure detail, or null when the composition holds. */
async function fragmentDrift(): Promise<string | null> {
  const c = await capture({ tenantId: FIXTURE.tenantId, projectId: FIXTURE.projectId, userId: FIXTURE.userId });
  const composed =
    c.sql.includes(DOC_REGISTER_OWNER_JOIN) &&
    c.sql.endsWith(`${DOC_REGISTER_OWNER_PREDICATE} ORDER BY dr.doc_number ASC`) &&
    c.params.length === EXPECTED_PARAM_COUNT;
  return composed
    ? null
    : `production statement no longer composed from the exported fragments ` +
        `(params=${c.params.length}, sql=${c.sql})`;
}

/** Anti-vacuity: fixture rows read WITHOUT the production predicate. Without
 *  this, RA-504b/c would pass on an empty DB. Returns a failure detail or null. */
function fixtureMissing(): string | null {
  const reseed =
    "Run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` then " +
    "`npx tsx scripts/seed-runtime-acceptance-e2e.ts`. This probe never skips (SPEC §8.A).";
  try {
    const doc = runSql(`SELECT id, project_id, tenant_id FROM doc_register WHERE id = ${literal(FIXTURE.docId)}`);
    const users = runSql(
      `SELECT id FROM users WHERE id IN (${literal(FIXTURE.userId)}, ${literal(FIXTURE.nonOwnerUserId)})`,
    );
    if (doc.length !== 1 || doc[0].project_id !== FIXTURE.projectId || users.length !== 2) {
      return `fixture missing: doc rows=${doc.length}, users=${users.length}/2. ${reseed}`;
    }
    return null;
  } catch (err) {
    return `local D1 is unreachable (${err instanceof Error ? err.message.split("\n")[0] : String(err)}). ${reseed}`;
  }
}

// --- Legs -------------------------------------------------------------------

async function runD1Legs(): Promise<void> {
  const owner = { tenantId: FIXTURE.tenantId, projectId: FIXTURE.projectId, userId: FIXTURE.userId };

  // RA-504a — ALLOW path. Set equality, not "exactly 1 row": other gates in the
  // same CI job write extra doc_register rows into this fixture project.
  const aScoped = await scopedIds(owner);
  const aUnscoped = ids(
    runSql(
      `SELECT id FROM doc_register WHERE tenant_id = ${literal(owner.tenantId)} AND project_id = ${literal(owner.projectId)}`,
    ),
  );
  check(
    LEG_A,
    aScoped.includes(FIXTURE.docId) && aScoped.join(",") === aUnscoped.join(","),
    `scoped [${aScoped.join(", ")}] vs unscoped [${aUnscoped.join(", ")}] (must include ${FIXTURE.docId})`,
  );

  // RA-504b — fail-closed on ownership, same tenant.
  const bRows = await scopedIds({ ...owner, userId: FIXTURE.nonOwnerUserId });
  check(LEG_B, bRows.length === 0, `non-owner saw [${bRows.join(", ")}] — cross-user disclosure`);

  // RA-504c — cross-tenant OUTCOME only. `dr.tenant_id = ?` alone zeroes this;
  // it does NOT isolate the pc/pwu JOIN tenant predicates (see header).
  const cRows = await scopedIds({ ...owner, tenantId: WRONG_TENANT });
  check(LEG_C, cRows.length === 0, `foreign tenant saw [${cRows.join(", ")}]`);

  // RA-504d — CI local D1 only (see header). Ids, not COUNT(*), so a failure
  // names the orphans. Per SPEC §2.3 a red here is a finding, not a probe bug.
  const orphans = ids(
    runSql(
      "SELECT dr.id FROM doc_register dr LEFT JOIN project_contexts pc ON pc.id = dr.project_id WHERE pc.id IS NULL",
    ),
  );
  check(
    LEG_D,
    orphans.length === 0,
    `${orphans.length} orphan row(s): [${orphans.slice(0, MAX_ORPHANS_SHOWN).join(", ")}]`,
  );
}

async function runHttpLeg(): Promise<void> {
  let status = 0;
  let text = "";
  try {
    const res = await probeFetch(
      `${BASE_URL}/api/v1/doc-register?projectId=${encodeURIComponent(FIXTURE.projectId)}`,
      { headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}` } },
      { label: "§8.A EBATT-504 RA-504e owner", retries: 0 },
    );
    status = res.status;
    text = res.text;
  } catch (err) {
    check(LEG_E, false, `preview unreachable at ${BASE_URL}: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  let documents: unknown;
  try {
    documents = (JSON.parse(text) as { result?: { documents?: unknown } })?.result?.documents;
  } catch {
    // Not JSON (a Worker crash page). `documents` stays undefined; the leg fails
    // below with the body slice in its detail.
  }
  const found =
    Array.isArray(documents) &&
    documents.some((d) => (d as { id?: unknown })?.id === FIXTURE.docId);
  check(
    LEG_E,
    status === 200 && found,
    `got ${status}, contains ${FIXTURE.docId}: ${found} — ${text.slice(0, BODY_SLICE_CHARS)}`,
  );
}

// --- Main -------------------------------------------------------------------

async function main(): Promise<void> {
  console.log("[§8.A] EBATT-504 listRegister ownership scoping against local D1 + preview route");

  const drift = await fragmentDrift();
  if (drift) {
    failAll(ALL_LEGS, drift);
    report();
    return;
  }

  const missing = fixtureMissing();
  if (missing) failAll(D1_LEGS, missing);
  else await runD1Legs();

  await runHttpLeg();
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
  // A crash must still emit legs: ra-floor-guard reads `FAIL  RA-` lines.
  const detail = `probe crashed: ${err instanceof Error ? err.message : String(err)}`;
  failAll(ALL_LEGS, detail);
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
