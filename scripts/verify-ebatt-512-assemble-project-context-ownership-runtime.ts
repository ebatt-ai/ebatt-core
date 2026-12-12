/**
 * EBATT-512 §8.A runtime acceptance (Sprint 2) — browser-free, HTTP-free.
 *
 * WHAT THIS PROVES. That the ownership gate in `assembleProjectContext`
 * (src/lib/ai/project-context.ts) and the owner predicates on every statement
 * written in that file are SQL that REAL SQLite accepts, and that over REAL rows:
 *   - `verifyProjectWorkflowOwnership` resolves owner, same-tenant non-owner and
 *     foreign tenant correctly (RA-512a..c);
 *   - the owner's project summary flows end to end, including the knowledge leg
 *     keyed by the project_workflows id (RA-512d);
 *   - every denial prepares exactly ONE statement — the gate — so no fan-out leg
 *     runs for a project the caller cannot read (RA-512e, RA-512f, RA-512h);
 *   - `getProjectSummary` returns the identical shared not-found value for an
 *     unowned id and a nonexistent id, from identical work (RA-512g, PRD AC#2).
 * The real primitive, function and tool run here; nothing is re-typed.
 *
 * WHAT THIS DOES NOT PROVE, stated so a green tick cannot be read as more.
 * It does NOT prove the Worker reaches these functions through the chat route or a
 * model-chosen tool call. No CI path can: `POST /api/v1/ai/chat` returns 503 without
 * `ANTHROPIC_API_KEY`, and which tool the model selects is non-deterministic. The
 * tool's `execute` is called directly below; that is a function call, not a request.
 * Legs 4 (design packages) and 7 (expert advice) are gate-covered only (SPEC §9.3).
 *
 * RA-512h pins today's behaviour: a project_contexts id yields no summary (SPEC
 * §2.3). It is expected to change in whichever future item makes project_contexts
 * ids produce a summary — and that item must replace the gate, not relax it.
 *
 * HOW STATEMENTS EXECUTE. `runSqlite` (like the wrangler CLI before it) accepts no bind
 * parameters, so the adapter below records the exact `sql` each production call
 * prepared and the exact `params` it bound, then substitutes the params into the
 * `?`s left to right (helpers copied from
 * scripts/verify-ebatt-503-project-knowledge-ownership-runtime.ts). The `?`-count
 * vs params-length throw in `inline()` is load-bearing.
 *
 * NEVER SELF-SKIPS (SPEC §8.A). A missing fixture or an unreachable local D1 means
 * the harness broke, not that there is nothing to assert: every leg is emitted as
 * FAIL and the process exits non-zero.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   npm run verify -- ebatt-512-assemble-project-context-ownership-runtime
 */
import { verifyProjectWorkflowOwnership } from "../src/lib/doc-register/ownership";
import { assembleProjectContext } from "../src/lib/ai/project-context";
import { createProjectContextTools } from "../src/lib/ai/tools/project-context-tools";
import { buildProjectNotFoundResult } from "../src/lib/ai/tools/auth-required";
import type { AIEnv } from "../src/lib/ai/provider";
import { runSqlite } from "./lib/local-d1-sqlite";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";

/** Length of SQL quoted in a failed-query error. */
const SQL_EXCERPT_CHARS = 500;

/** A tenant neither fixture user belongs to. */
const WRONG_TENANT = "not-ebatt-512";
/** Well-formed id in the fixture namespace that the seed never inserts. */
const MISSING_PROJECT_ID = "339e0000-0000-4000-8000-000000000512";

type Db = Parameters<typeof assembleProjectContext>[0];

const failures: string[] = [];

/** The TWO SPACES are load-bearing: scripts/ra-floor-guard.sh counts `PASS  RA-`. */
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

const LEG_A = "RA-512a verifyProjectWorkflowOwnership authorises the owner on real D1";
const LEG_B = "RA-512b verifyProjectWorkflowOwnership denies a same-tenant non-owner";
const LEG_C = "RA-512c verifyProjectWorkflowOwnership denies the owner under a foreign tenant";
const LEG_D = "RA-512d assembleProjectContext returns the owner's summary with the knowledge leg";
const LEG_E = "RA-512e assembleProjectContext denies a non-owner after exactly 1 statement";
const LEG_F = "RA-512f assembleProjectContext denies a foreign tenant after exactly 1 statement";
const LEG_G = "RA-512g getProjectSummary returns one not-found value for unowned and nonexistent ids";
const LEG_H = "RA-512h a project_contexts id yields no summary after exactly 1 statement";
const ALL_LEGS = [LEG_A, LEG_B, LEG_C, LEG_D, LEG_E, LEG_F, LEG_G, LEG_H];

// --- Executing production statements against local D1 ------------------------

interface Captured {
  sql: string;
  params: unknown[];
  /** Set when local D1 rejected the statement. Recorded because several fan-out
   *  legs `.catch` their own errors, which would otherwise hide invalid SQL. */
  error?: string;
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
    // Loud on purpose: a silent off-by-one still runs, with values in the wrong columns.
    throw new Error(
      `placeholder/param mismatch: statement has ${placeholders} '?' but ${params.length} bound value(s). ` +
        `sql=${sql}`,
    );
  }
  let i = 0;
  return sql.replace(/\?/g, () => literal(params[i++]));
}

/** One statement per call, through `node:sqlite` on the local D1 file (scripts/lib/local-d1-sqlite.ts;
 *  EBATT-BUGFIX-1247 replaced a `wrangler d1 execute --local` process per call). A failure carries
 *  SQLite's own message on line 1 (`errorText` reads only that line). */
function runSql(command: string): Array<Record<string, unknown>> {
  try {
    return runSqlite(command);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    // Object.assign, not the `{ cause }` option: tsconfig's lib predates ES2022.
    throw Object.assign(new Error(`local D1 query failed: ${msg}; sql=${command.slice(0, SQL_EXCERPT_CHARS)}`), { cause: err });
  }
}

/** Execute a captured statement, recording (then rethrowing) any D1 error on it. */
function execute(rec: Captured): Array<Record<string, unknown>> {
  try {
    return runSql(inline(rec));
  } catch (err) {
    rec.error = errorText(err);
    throw err;
  }
}

/** D1 adapter over local D1: logs every prepared statement, executes on first()/all(). */
function localD1(log: Captured[]): Db {
  const db = {
    prepare(sql: string) {
      const rec: Captured = { sql, params: [] };
      log.push(rec);
      const statement = {
        bind(...params: unknown[]) {
          rec.params = params;
          return statement;
        },
        first: async (): Promise<Record<string, unknown> | null> => execute(rec)[0] ?? null,
        all: async (): Promise<{ results: Array<Record<string, unknown>> }> => ({
          results: execute(rec),
        }),
      };
      return statement;
    },
  };
  return db as unknown as Db;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message.split("\n")[0] : String(err);
}

/** Run one leg; a thrown adapter/production error becomes a FAIL, never an abort. */
async function leg(name: string, body: () => Promise<{ ok: boolean; detail: string }>): Promise<void> {
  try {
    const { ok, detail } = await body();
    check(name, ok, detail);
  } catch (err) {
    check(name, false, `threw: ${errorText(err)}`);
  }
}

// --- Pre-flight: fixture presence, read WITHOUT production predicates ---------

/** Returns null when the fixture is intact, else the reason every leg fails. */
function preflight(): string | null {
  const wf = runSql(`SELECT user_id FROM project_workflows WHERE id = ${literal(FIXTURE.workflowProjectId)}`);
  if (wf.length !== 1 || wf[0].user_id !== FIXTURE.userId) {
    return `project_workflows fixture ${FIXTURE.workflowProjectId} missing or not owned by ${FIXTURE.userId}`;
  }
  const principals = runSql(
    `SELECT id, tenant_id FROM users WHERE id IN (${literal(FIXTURE.userId)}, ${literal(FIXTURE.nonOwnerUserId)})`,
  );
  for (const id of [FIXTURE.userId, FIXTURE.nonOwnerUserId]) {
    const row = principals.find((r) => r.id === id);
    if (!row || row.tenant_id !== FIXTURE.tenantId) {
      return `users fixture ${id} missing or not in tenant ${FIXTURE.tenantId}`;
    }
  }
  const pk = runSql(`SELECT id FROM project_knowledge WHERE id = ${literal(FIXTURE.pkLegacyId)}`);
  if (pk.length !== 1) return `project_knowledge fixture ${FIXTURE.pkLegacyId} missing`;
  return null;
}

// --- Legs ----------------------------------------------------------------------

async function gateLegs(): Promise<void> {
  const cases: Array<[string, string, string, boolean]> = [
    [LEG_A, FIXTURE.tenantId, FIXTURE.userId, true],
    [LEG_B, FIXTURE.tenantId, FIXTURE.nonOwnerUserId, false],
    [LEG_C, WRONG_TENANT, FIXTURE.userId, false],
  ];
  for (const [name, tenantId, userId, expected] of cases) {
    await leg(name, async () => {
      const got = await verifyProjectWorkflowOwnership(localD1([]), tenantId, FIXTURE.workflowProjectId, userId);
      return { ok: got === expected, detail: `expected ${expected}, got ${got}` };
    });
  }
}

/** A denial leg: null result from exactly one prepared statement (the gate). */
async function deniedLeg(name: string, tenantId: string, projectId: string, userId: string): Promise<void> {
  await leg(name, async () => {
    const log: Captured[] = [];
    const result = await assembleProjectContext(localD1(log), tenantId, projectId, userId);
    return {
      ok: result === null && log.length === 1,
      detail: `expected null from 1 statement, got ${result === null ? "null" : "a summary"} from ${log.length}`,
    };
  });
}

async function ownerLeg(): Promise<void> {
  await leg(LEG_D, async () => {
    const log: Captured[] = [];
    const r = await assembleProjectContext(localD1(log), FIXTURE.tenantId, FIXTURE.workflowProjectId, FIXTURE.userId);
    const hasFact = r?.knowledge.some((k) => k.key === FIXTURE.pkKey && k.valueNum === 2400) ?? false;
    // Swallowed per-leg errors still fail this leg: every statement must be valid SQL.
    const errored = log.filter((c) => c.error !== undefined);
    const ok =
      r !== null && r.projectId === FIXTURE.workflowProjectId && r.phase === "requirements" && hasFact &&
      errored.length === 0;
    return {
      ok,
      detail:
        `summary=${r === null ? "null" : `projectId=${r.projectId} phase=${r.phase} knowledge=${r.knowledge.length}`}, ` +
        `fact ${FIXTURE.pkKey}=2400 present=${hasFact}, statements=${log.length}, ` +
        `errored=[${errored.map((c) => `${c.sql.slice(0, 60)}: ${c.error}`).join(" | ")}]`,
    };
  });
}

/** Stable serialisation with sorted keys, so key order cannot fake a mismatch. */
function canonical(value: unknown): string {
  const obj = value as Record<string, unknown>;
  return JSON.stringify(Object.keys(obj).sort().map((k) => [k, obj[k]]));
}

async function toolLeg(): Promise<void> {
  await leg(LEG_G, async () => {
    const details: string[] = [];
    const keySets: string[] = [];
    let ok = true;
    for (const projectId of [FIXTURE.workflowProjectId, MISSING_PROJECT_ID]) {
      const log: Captured[] = [];
      const env = { DB: localD1(log) } as unknown as AIEnv;
      const tools = createProjectContextTools(env, {
        userId: FIXTURE.nonOwnerUserId,
        tenantId: FIXTURE.tenantId,
        actor: null,
      });
      const result = await tools.getProjectSummary.execute!({ projectId }, { toolCallId: "ra-512g", messages: [] });
      const same = canonical(result) === canonical(buildProjectNotFoundResult(projectId));
      keySets.push(Object.keys(result as object).sort().join(","));
      ok = ok && same && log.length === 1;
      details.push(`${projectId}: shared=${same} statements=${log.length}`);
    }
    ok = ok && keySets[0] === keySets[1];
    return { ok, detail: `${details.join("; ")}; keys=[${keySets.join(" | ")}]` };
  });
}

// --- Main ------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log("[§8.A] EBATT-512 assembleProjectContext ownership gate against local D1");

  let broken: string | null;
  try {
    broken = preflight();
  } catch (err) {
    broken = `local D1 is unreachable (${errorText(err)})`;
  }
  if (broken !== null) {
    const detail =
      `${broken}. Run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` then ` +
      "`npx tsx scripts/seed-runtime-acceptance-e2e.ts`. This probe never skips (SPEC §8.A).";
    for (const name of ALL_LEGS) check(name, false, detail);
    report();
    return;
  }

  await gateLegs();
  await ownerLeg();
  await deniedLeg(LEG_E, FIXTURE.tenantId, FIXTURE.workflowProjectId, FIXTURE.nonOwnerUserId);
  await deniedLeg(LEG_F, WRONG_TENANT, FIXTURE.workflowProjectId, FIXTURE.userId);
  await toolLeg();
  await deniedLeg(LEG_H, FIXTURE.tenantId, FIXTURE.projectId, FIXTURE.userId);
  report();
}

function report(): void {
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`\nAll ${ALL_LEGS.length} §8.A legs passed against real local D1.`);
}

void main().catch((err) => {
  // A crash must still emit legs: ra-floor-guard reads `FAIL  RA-` lines.
  const detail = `probe crashed: ${errorText(err)}`;
  for (const name of ALL_LEGS) check(name, false, detail);
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
