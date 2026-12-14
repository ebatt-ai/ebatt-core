/**
 * EBATT-987 (#2456): compare production D1's schema with the schema built from the migrations
 * production records as applied, then fail only on an unaccepted difference or a stale accepted
 * entry. Every production read is a single SELECT through `wrangler d1 execute DB --remote`;
 * nothing here writes, and `readOnly` refuses anything that is not one SELECT statement.
 *
 * The live `--remote` path is run by `.github/workflows/schema-drift-nightly.yml` and by the
 * operator's `workflow_dispatch` only (SPEC A4). Builders, reviewers and testers exercise
 * `runCheck`/`runWranglerRead` through `schema-drift-snapshot.test.ts` and the local probe.
 */
import { execFileSync } from "node:child_process";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkAcceptances, compareSchemas, type Acceptance, type SchemaDifference } from "./lib/schema-drift";
import { ACCEPTED_DIFFERENCES } from "./lib/schema-drift-accepted";
import { buildLocalSchema, readSnapshot } from "./lib/schema-drift-snapshot";

type Row = Record<string, unknown>;

export type CheckResult = {
  localObjects: number;
  productionObjects: number;
  pending: string[];
  unknown: string[];
  differences: SchemaDifference[];
  unaccepted: SchemaDifference[];
  stale: readonly Acceptance[];
};

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
const WRANGLER = ["wrangler", "d1", "execute", "DB", "--remote", "--config", "wrangler.jsonc",
  "--json", "--command"];

/** A single read-only SELECT. A write or a second statement is refused before wrangler runs. */
function readOnly(statement: string): string {
  if (!/^\s*SELECT\b/i.test(statement) || statement.includes(";")) {
    throw new Error(`refusing to send a non-read-only statement: ${statement.slice(0, 80)}`);
  }
  return statement;
}

export function runWranglerRead(sql: string): Row[] {
  // Before the try: a refused statement must throw its own message, not wrangler's wrapper.
  const statement = readOnly(sql);
  let out: string;
  try {
    out = execFileSync("npx", [...WRANGLER, statement], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 120_000,
    });
  } catch (error) {
    const failure = error as { status?: number | null; code?: string; stdout?: string; stderr?: string };
    const why = failure.code === "ETIMEDOUT" ? "timed out after 120000 ms" : `exit ${String(failure.status ?? "unknown")}`;
    const detail = (failure.stderr || failure.stdout || "").trim().slice(-800);
    throw new Error(`wrangler d1 execute DB --remote failed (${why}): ${detail}`);
  }
  const start = out.indexOf("[");
  const end = out.lastIndexOf("]");
  if (start < 0 || end < start) throw new Error(`wrangler printed no JSON: ${out.slice(0, 400)}`);
  return (JSON.parse(out.slice(start, end + 1)) as Array<{ results?: Row[] }>)[0]?.results ?? [];
}

/**
 * Builds the local schema (unless `localQuery` supplies one), reads both snapshots, compares them,
 * appends one `migration:<name>:only-in-production` difference per applied migration absent from
 * the checkout (SPEC A2), and applies the accepted list (`ACCEPTED_DIFFERENCES` by default).
 */
export function runCheck(input: {
  migrationsDir: string;
  applied: readonly string[];
  productionQuery: (sql: string) => Row[];
  localQuery?: (sql: string) => Row[];
  accepted?: readonly Acceptance[];
}): CheckResult {
  const built = input.localQuery ? null : buildLocalSchema(input.migrationsDir, new Set(input.applied));
  const localQuery = input.localQuery ?? ((sql: string) => built!.db.prepare(sql).all());
  const local = readSnapshot(localQuery);
  const production = readSnapshot(input.productionQuery);
  const differences = compareSchemas(local, production);
  for (const name of built?.unknown ?? []) {
    differences.push({ key: `migration:${name}:only-in-production`, detail: name });
  }
  const { unaccepted, stale } = checkAcceptances(differences, input.accepted ?? ACCEPTED_DIFFERENCES);
  return {
    localObjects: local.objects.length,
    productionObjects: production.objects.length,
    pending: built?.pending ?? [],
    unknown: built?.unknown ?? [],
    differences,
    unaccepted,
    stale,
  };
}

/** Prints the counts and named lists, then exits 1 only on an unaccepted difference or a stale entry. */
function main(): void {
  const applied = runWranglerRead("SELECT name FROM d1_migrations ORDER BY name").map((row) => {
    const name = basename(String(row.name));
    return name.toLowerCase().endsWith(".sql") ? name : `${name}.sql`;
  });
  const result = runCheck({ migrationsDir: MIGRATIONS_DIR, applied, productionQuery: runWranglerRead });
  const accepted = result.differences.length - result.unaccepted.length;
  console.log(`local objects: ${result.localObjects}`);
  console.log(`production objects: ${result.productionObjects}`);
  console.log(`differences: ${result.differences.length} (accepted ${accepted}, unaccepted ${result.unaccepted.length})`);
  if (result.pending.length > 0) {
    console.log(`pending migrations (not compared): ${result.pending.length} ${result.pending.join(", ")}`);
  }
  if (result.unknown.length > 0) {
    console.log(`applied migrations absent from the checkout: ${result.unknown.length} ${result.unknown.join(", ")}`);
  }
  for (const difference of result.unaccepted) console.log(`UNACCEPTED ${difference.key} — ${difference.detail}`);
  for (const entry of result.stale) console.log(`STALE accepted entry ${entry.key}`);
  if (result.unaccepted.length === 0 && result.stale.length === 0) {
    console.log("PASS: the schema matches the migrations within the accepted differences.");
    return;
  }
  const noun = result.stale.length === 1 ? "entry" : "entries";
  console.log(`FAIL: ${result.unaccepted.length} unaccepted difference(s), ${result.stale.length} stale accepted ${noun}.`);
  process.exitCode = 1;
}

// Run only when invoked directly (SPEC A3): importing `runCheck` in the unit test must not read
// production.
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
