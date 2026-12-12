/**
 * EBATT-503 §8.A runtime acceptance (Sprint 3, FINAL) — browser-free, HTTP-free.
 *
 * WHAT THIS PROVES. That `getProjectKnowledgeForUser` / `listProjectKnowledgeForUser`
 * (src/lib/design-package/package-queries.ts) emit a statement REAL SQLite accepts,
 * and that over REAL rows the `COALESCE(pc.user_id, pwu.id)` predicate resolves
 * ownership across BOTH project id namespaces — `project_contexts` and
 * `project_workflows`. The mocked vitest layers structurally cannot reach any of
 * that: a column typo such as `pwu.id = pw.user_id` written the wrong way round
 * passes every stub assertion in Sprints 2 and 3 and returns zero rows here.
 *
 * The `project_workflows` leg (RA-503b) is the total-outage guard. Every
 * project_knowledge row in production today is keyed by a project_workflows id
 * (SPEC §2.3), so a join covering only the project_contexts arm would deny every
 * real owner their own facts — green in CI, a total read outage on the edge.
 *
 * WHAT THIS DOES NOT PROVE, stated so a green tick cannot be read as more.
 * No Worker code path is exercised. There is no CI-reachable route that reaches
 * these functions: `POST /api/v1/ai/chat` returns 503 before auth without
 * `ANTHROPIC_API_KEY` (src/lib/ai/provider.ts:52), and which tool the model selects
 * is non-deterministic. That the AI tools CALL these functions, with these
 * arguments in this order, is pinned one layer down by
 * src/__tests__/ai/project-context-tools-ownership.test.ts (T8–T12).
 *
 * HOW THE PRODUCTION STATEMENT IS EXECUTED. `wrangler d1 execute --command` accepts
 * no bind parameters (which is why every in-repo D1 probe concatenates literals —
 * verify-ebatt-471-feedback-schema-runtime.ts:120-128). Rather than re-typing or
 * re-composing the SQL — a probe-side copy is free to drift from production and
 * still go green — this probe INVOKES THE REAL FUNCTIONS against a capturing D1
 * stub, takes the exact `sql` they prepared and the exact `params` they bound, and
 * substitutes the params into the `?`s left to right. The `?`-count vs params-length
 * assertion in `inline()` is load-bearing: a silent mismatch is precisely the bug
 * that would let this probe pass while production is broken.
 *
 * Importing `FIXTURE` from the seed module never shells out to wrangler — the seed
 * guards its own entrypoint on `process.argv[1]` matching its own filename
 * (scripts/seed-runtime-acceptance-e2e.ts:519-524 at authoring time; the guard is at
 * the file foot). Under this probe `process.argv[1]` is this file, so `main()` there
 * does not run and the fixture cannot be re-seeded or wiped by reading it.
 *
 * NEVER SELF-SKIPS (SPEC §8.A). A missing fixture or an unreachable local D1 means
 * the harness broke, not that there is nothing to assert: every leg is emitted as
 * FAIL and the process exits non-zero (the verify-ebatt-499-…ts:193-209 policy).
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   npm run verify:runtime:project-knowledge-ownership
 */
import { execFileSync } from "node:child_process";

import {
  getProjectKnowledgeForUser,
  listProjectKnowledgeForUser,
} from "../src/lib/design-package/package-queries";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";

/** Local D1 target: the stable `DB` binding, not the drifting database_name
 *  (EBATT-344) — same pair the seed and verify-ebatt-471 use. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/** A tenant the fixture user does not belong to, for the cross-tenant leg. */
const WRONG_TENANT = "not-ebatt-503";

const failures: string[] = [];

/** verify-ebatt-499-…ts:104-107, verbatim. The TWO SPACES are load-bearing:
 *  scripts/ra-floor-guard.sh:51 counts `PASS  RA-` lines as §8.A legs, and any
 *  other spacing makes the leg invisible to the floor. */
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

const LEG_A = "RA-503a canonical project_contexts-keyed fact is returned to its owner";
const LEG_B = "RA-503b legacy project_workflows-keyed fact is returned to its owner";
const LEG_C = "RA-503c both namespaces return zero rows for a same-tenant non-owner";
const LEG_D = "RA-503d both namespaces return zero rows for the owner under a foreign tenant";
const LEG_E = "RA-503e single-key read authorises the owner and denies the non-owner";
const ALL_LEGS = [LEG_A, LEG_B, LEG_C, LEG_D, LEG_E];

// --- Executing the production statement -------------------------------------

interface Captured {
  sql: string;
  params: unknown[];
}

/**
 * The narrowest D1 surface the two functions touch: `prepare().bind().first()/all()`.
 * Cast structurally at the call site so no `@/`-aliased type import is needed — tsx
 * resolves no path aliases.
 */
function capturingDb(into: Captured[]): Parameters<typeof getProjectKnowledgeForUser>[0] {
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
  return db as unknown as Parameters<typeof getProjectKnowledgeForUser>[0];
}

/** Capture what the real function prepares and binds. The return value is
 *  discarded — the statement, not the rows, is the artefact. */
async function capture(run: (db: Parameters<typeof getProjectKnowledgeForUser>[0]) => Promise<unknown>): Promise<Captured> {
  const into: Captured[] = [];
  await run(capturingDb(into));
  if (into.length !== 1) {
    throw new Error(
      `expected the production function to prepare exactly 1 statement, saw ${into.length}`,
    );
  }
  return into[0];
}

/** A SQL literal. Numbers pass through; everything else is single-quoted with
 *  `'` doubled. Every value here is a fixture constant, never user input. */
function literal(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** Substitute the captured params into the captured `?`s, left to right. */
function inline({ sql, params }: Captured): string {
  const placeholders = (sql.match(/\?/g) ?? []).length;
  if (placeholders !== params.length) {
    // Loud on purpose. A silent off-by-one here still produces runnable SQL with
    // the wrong values in the wrong columns — a probe that passes while the
    // production bind order is broken is worse than no probe.
    throw new Error(
      `placeholder/param mismatch: statement has ${placeholders} '?' but ${params.length} bound value(s). ` +
        `sql=${sql}`,
    );
  }
  let i = 0;
  return sql.replace(/\?/g, () => literal(params[i++]));
}

/** One statement per call: `--json` returns one result object PER statement, so
 *  taking [0] of a batch would silently read the wrong one
 *  (verify-ebatt-471-feedback-schema-runtime.ts:120-128). */
function runSql(command: string): Array<Record<string, unknown>> {
  const out = execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      D1_NAME,
      "--local",
      "--config",
      WRANGLER_CONFIG,
      "--json",
      "--command",
      command,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const parsed: unknown = JSON.parse(out);
  if (Array.isArray(parsed)) {
    return (parsed[0] as { results?: Array<Record<string, unknown>> })?.results ?? [];
  }
  return (parsed as { results?: Array<Record<string, unknown>> }).results ?? [];
}

// --- The four production statements, resolved once --------------------------

interface ListArgs {
  tenantId: string;
  projectId: string;
  userId: string;
}

async function listRows(args: ListArgs): Promise<Array<Record<string, unknown>>> {
  const captured = await capture((db) =>
    listProjectKnowledgeForUser(db, args.tenantId, args.projectId, args.userId, {
      keyPrefix: "sizing.",
    }),
  );
  return runSql(inline(captured));
}

async function getRows(args: ListArgs): Promise<Array<Record<string, unknown>>> {
  const captured = await capture((db) =>
    getProjectKnowledgeForUser(
      db,
      args.tenantId,
      args.projectId,
      args.userId,
      FIXTURE.pkKey,
      FIXTURE.pkScope,
    ),
  );
  return runSql(inline(captured));
}

function ids(rows: Array<Record<string, unknown>>): string[] {
  return rows.map((r) => String(r.id));
}

// --- Main -------------------------------------------------------------------

async function main(): Promise<void> {
  console.log("[§8.A] EBATT-503 project_knowledge dual-namespace ownership against local D1");

  // Fixture presence, read WITHOUT the production predicate: this must tell a
  // broken harness apart from a genuinely denied read. If the rows are absent,
  // every ownership leg below would return zero rows and RA-503c/RA-503d would
  // pass vacuously.
  let seeded: string[];
  try {
    seeded = ids(
      runSql(
        `SELECT id FROM project_knowledge WHERE id IN (${literal(FIXTURE.pkCanonicalId)}, ${literal(FIXTURE.pkLegacyId)}) ORDER BY id`,
      ),
    );
  } catch (err) {
    const detail =
      `local D1 is unreachable (${err instanceof Error ? err.message.split("\n")[0] : String(err)}). ` +
      "Run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` then " +
      "`npx tsx scripts/seed-runtime-acceptance-e2e.ts`. This probe never skips (SPEC §8.A).";
    for (const leg of ALL_LEGS) check(leg, false, detail);
    report();
    return;
  }

  if (seeded.length !== 2) {
    const detail =
      `expected both project_knowledge fixtures, found ${seeded.length} (${seeded.join(", ") || "none"}). ` +
      "Run `npx tsx scripts/seed-runtime-acceptance-e2e.ts`. A missing fixture is a broken " +
      "harness, not an absent requirement — this probe never skips (SPEC §8.A).";
    for (const leg of ALL_LEGS) check(leg, false, detail);
    report();
    return;
  }

  const owner = { tenantId: FIXTURE.tenantId, userId: FIXTURE.userId };
  const canonical = { ...owner, projectId: FIXTURE.projectId };
  const legacy = { ...owner, projectId: FIXTURE.workflowProjectId };

  // RA-503a — the ALLOW path over the project_contexts arm.
  const aRows = await listRows(canonical);
  check(
    LEG_A,
    aRows.length === 1 && ids(aRows)[0] === FIXTURE.pkCanonicalId,
    `expected exactly [${FIXTURE.pkCanonicalId}], got [${ids(aRows).join(", ")}]`,
  );

  // RA-503b — the ALLOW path over the project_workflows arm. This is the leg a
  // project_contexts-only join fails, and the one that stands between this change
  // and a total read outage in production.
  const bRows = await listRows(legacy);
  check(
    LEG_B,
    bRows.length === 1 && ids(bRows)[0] === FIXTURE.pkLegacyId,
    `expected exactly [${FIXTURE.pkLegacyId}], got [${ids(bRows).join(", ")}] — a ` +
      "project_workflows-keyed row was not resolved to its owner",
  );

  // RA-503c — fail-closed, both namespaces, same tenant. Ownership (not tenancy)
  // is what must deny here.
  const cCanonical = await listRows({ ...canonical, userId: FIXTURE.nonOwnerUserId });
  const cLegacy = await listRows({ ...legacy, userId: FIXTURE.nonOwnerUserId });
  check(
    LEG_C,
    cCanonical.length === 0 && cLegacy.length === 0,
    `non-owner saw ${cCanonical.length} canonical and ${cLegacy.length} legacy row(s) — cross-user disclosure`,
  );

  // RA-503d — the tenant binds are reached through the JOINs, so a foreign tenant
  // must NULL both arms and COALESCE to NULL, which never equals a user id.
  const dCanonical = await listRows({ ...canonical, tenantId: WRONG_TENANT });
  const dLegacy = await listRows({ ...legacy, tenantId: WRONG_TENANT });
  check(
    LEG_D,
    dCanonical.length === 0 && dLegacy.length === 0,
    `foreign tenant saw ${dCanonical.length} canonical and ${dLegacy.length} legacy row(s)`,
  );

  // RA-503e — the single-key read. Its bind order differs from the list read's
  // (the scope/key placeholders sit between the tenant and user binds), so it is
  // a distinct statement and needs its own leg.
  const eOwner = await getRows(legacy);
  const eNonOwner = await getRows({ ...legacy, userId: FIXTURE.nonOwnerUserId });
  check(
    LEG_E,
    eOwner.length === 1 && ids(eOwner)[0] === FIXTURE.pkLegacyId && eNonOwner.length === 0,
    `owner got [${ids(eOwner).join(", ")}] (expected [${FIXTURE.pkLegacyId}]), ` +
      `non-owner got ${eNonOwner.length} row(s) (expected 0)`,
  );

  report();
}

function report(): void {
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("\nAll 5 §8.A legs passed against real local D1 (both id namespaces).");
}

void main().catch((err) => {
  // A crash must still emit legs: ra-floor-guard reads `FAIL  RA-` lines, and a
  // silent stack trace would read as "the probe was never registered".
  const detail = `probe crashed: ${err instanceof Error ? err.message : String(err)}`;
  for (const leg of ALL_LEGS) check(leg, false, detail);
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
