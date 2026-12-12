/**
 * EBATT-642 §8.A runtime acceptance — browser-free.
 *
 * WHAT THIS PROVES.
 *   RA-642a  `assembleProjectContext` returns the NZ EWRB/CoC professional note
 *            from a REAL local D1 row whose `sizing_result_json` names NZ.
 *   RA-642b  Control: the same call on an AU row returns the CEC note, proving
 *            the country is read from the row and that RA-642a's `/CEC/` absence
 *            can fail.
 *   RA-642c  The Workers preview over HTTP serves the corrected NZ text in every
 *            client chunk that bundles `regional-compliance.ts` (found by the AU
 *            DIY marker literal), status 200 + `NZ_SERVED_MARKER`.
 *
 * WHAT THIS DOES NOT PROVE, stated so a green tick cannot be read as more.
 *   - The rendered DIY banner is covered by the jsdom component test
 *     `src/__tests__/components/hybrid/nz-diy-compliance-banner.test.tsx` and the
 *     Playwright spec `e2e/ebatt-642-nz-compliance.runtime.spec.ts`, not here.
 *   - The professional note reaches no rendered surface today (spec §2: the
 *     `getProjectSummary` tool omits `regionalCompliance`). RA-642a/b assert the
 *     `assembleProjectContext` output on real D1 only; there is no HTTP or
 *     browser surface to assert for it.
 *   - `regional-compliance.ts` and its consumers are the same code on a preview
 *     and in production; the legs need no API key, session or third-party call.
 *
 * NEVER SELF-SKIPS (SPEC §8.A): a missing fixture user, a missing build dir, zero
 * marker chunks or an unreachable preview emits every leg as FAIL and exits 1.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   npm run preview            # builds .open-next then serves :8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-642-nz-compliance
 *
 * Writes: two scratch `project_workflows` rows owned by FIXTURE.userId, deleted
 * before the legs (idempotent re-run) and in a `finally` after them. No other
 * table or row is touched.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { assembleProjectContext } from "../src/lib/ai/project-context";
import { runSqlite } from "./lib/local-d1-sqlite";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { probeFetch } from "./lib/probe-fetch";

/** Length of SQL quoted in a failed-query error. */
const SQL_EXCERPT_CHARS = 500;

const NZ_ROW = "339e0000-0000-4000-8000-000000006421";
const AU_ROW = "339e0000-0000-4000-8000-000000006422";

const BUILD_DIRS = [".open-next/assets/_next/static/chunks", ".next/static/chunks"];
/** The AU DIY literal; every client chunk bundling regional-compliance.ts contains it. */
const AU_DIY_MARKER = "you are responsible for compliance with AS/NZS 4777 and CEC accreditation";
const NZ_SERVED_MARKER =
  "EWRB-registered electrical worker and certified with a Certificate of Compliance (CoC)";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");

type Db = Parameters<typeof assembleProjectContext>[0];

const failures: string[] = [];

const LEG_A = "RA-642a assembleProjectContext returns the NZ EWRB/CoC note on real D1";
const LEG_B = "RA-642b assembleProjectContext returns the AU CEC note on real D1 (control)";
const LEG_C = "RA-642c the preview serves the corrected NZ text in every client chunk that bundles regional-compliance";
const ALL_LEGS = [LEG_A, LEG_B, LEG_C];

/** The TWO SPACES are load-bearing: scripts/ra-floor-guard.sh counts `PASS  RA-`. */
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

// --- Executing production statements against local D1 ------------------------

interface Captured {
  sql: string;
  params: unknown[];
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
      `placeholder/param mismatch: statement has ${placeholders} '?' but ${params.length} bound value(s). sql=${sql}`,
    );
  }
  let i = 0;
  return sql.replace(/\?/g, () => literal(params[i++]));
}

/** One statement per call, through `node:sqlite` on the local D1 file. */
function runSql(command: string): Array<Record<string, unknown>> {
  try {
    return runSqlite(command);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw Object.assign(
      new Error(`local D1 query failed: ${msg}; sql=${command.slice(0, SQL_EXCERPT_CHARS)}`),
      { cause: err },
    );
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
  const users = runSql(
    `SELECT id, tenant_id FROM users WHERE id = ${literal(FIXTURE.userId)}`,
  );
  const row = users[0];
  if (!row || row.tenant_id !== FIXTURE.tenantId) {
    return `users fixture ${FIXTURE.userId} missing or not in tenant ${FIXTURE.tenantId}`;
  }
  return null;
}

// --- Scratch rows -------------------------------------------------------------

function seedScratch(): void {
  runSql(`DELETE FROM project_workflows WHERE id IN (${literal(NZ_ROW)}, ${literal(AU_ROW)});
INSERT INTO project_workflows (id, user_id, sizing_result_json) VALUES
  (${literal(NZ_ROW)}, ${literal(FIXTURE.userId)}, ${literal(JSON.stringify({ location: { country: "NZ" } }))}),
  (${literal(AU_ROW)}, ${literal(FIXTURE.userId)}, ${literal(JSON.stringify({ location: { country: "AU" } }))});`);
}

function cleanupScratch(): void {
  runSql(`DELETE FROM project_workflows WHERE id IN (${literal(NZ_ROW)}, ${literal(AU_ROW)});`);
}

async function noteFor(projectId: string): Promise<string | null> {
  const ctx = await assembleProjectContext(localD1([]), FIXTURE.tenantId, projectId, FIXTURE.userId);
  if (ctx === null) throw new Error(`assembleProjectContext returned null for ${projectId}`);
  return ctx.regionalCompliance ?? null;
}

// --- RA-642c: the served client chunks ---------------------------------------

/** Every `.js` file under `dir` (recursive), or null when the dir does not exist. */
function jsFiles(dir: string): string[] | null {
  if (!fs.existsSync(dir)) return null;
  return fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".js"))
    .map((f) => path.join(dir, f));
}

interface MarkerChunk {
  dir: string;
  file: string;
  rel: string;
}

/** Walk the first existing build dir for every chunk carrying the AU DIY marker. */
function findMarkerChunks(): { dir: string | null; chunks: MarkerChunk[] } {
  for (const dir of BUILD_DIRS) {
    const files = jsFiles(dir);
    if (!files) continue;
    const chunks = files
      .filter((file) => fs.readFileSync(file, "utf8").includes(AU_DIY_MARKER))
      .map((file) => ({
        dir,
        file,
        rel: path.relative(dir, file).split(path.sep).join("/"),
      }));
    return { dir, chunks };
  }
  return { dir: null, chunks: [] };
}

async function fetchAndCheck(chunks: MarkerChunk[]): Promise<{ ok: boolean; detail: string }> {
  const bad: string[] = [];
  for (const chunk of chunks) {
    const url = `${BASE_URL}/_next/static/chunks/${chunk.rel}`;
    const res = await probeFetch(url, {}, { retries: 1, label: `ebatt-642 GET ${chunk.rel}` });
    if (res.status !== 200) bad.push(`${chunk.rel} → ${res.status}`);
    else if (!res.text.includes(NZ_SERVED_MARKER)) bad.push(`${chunk.rel} lacks the NZ marker`);
  }
  return {
    ok: chunks.length > 0 && bad.length === 0,
    detail: `${chunks.length} marker chunk(s): ${chunks.map((c) => c.rel).join(", ")}${
      bad.length ? `; failures: ${bad.join("; ")}` : ""
    }`,
  };
}

// --- Main ---------------------------------------------------------------------

/** FAIL every leg with one reason (preflight failure or a crash). */
function failAllLegs(reason: string): void {
  for (const name of ALL_LEGS) check(name, false, reason);
}

/** Record a failure that is not an RA leg, so it cannot print as a second RA line. */
function failNonLeg(detail: string): void {
  console.error(`FAIL  ${detail}`);
  failures.push(detail);
}

/** RA-642a/RA-642b against local D1; scratch rows are cleaned up even on failure. */
async function runD1Legs(): Promise<void> {
  let cleanupFailure: string | null = null;
  try {
    seedScratch();
    await leg(LEG_A, async () => {
      const note = await noteFor(NZ_ROW);
      const ok =
        note !== null &&
        /EWRB/.test(note) &&
        /Certificate of Compliance \(CoC\)/.test(note) &&
        /AS\/NZS 4777/.test(note) &&
        !/CEC/.test(note);
      return { ok, detail: `note=${note === null ? "null" : note.slice(0, 160)}` };
    });
    await leg(LEG_B, async () => {
      const note = await noteFor(AU_ROW);
      return { ok: note !== null && /CEC/.test(note), detail: `note=${note === null ? "null" : note.slice(0, 160)}` };
    });
  } finally {
    try {
      cleanupScratch();
    } catch (err) {
      cleanupFailure = errorText(err);
    }
  }
  if (cleanupFailure !== null) failNonLeg(`scratch-row cleanup failed: ${cleanupFailure}`);
}

/** RA-642c: the preview must serve the corrected NZ text in every marker chunk. */
async function runChunkLeg(): Promise<void> {
  await leg(LEG_C, async () => {
    const { dir, chunks } = findMarkerChunks();
    if (dir === null) {
      return {
        ok: false,
        detail: `no build dir among ${BUILD_DIRS.join(", ")}; run \`npm run preview\` (it builds) before this probe`,
      };
    }
    if (chunks.length === 0) {
      return {
        ok: false,
        detail: `zero marker chunks in ${dir}: build dir stale or the module is not client-bundled`,
      };
    }
    return fetchAndCheck(chunks);
  });
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-642 NZ compliance text against local D1 and ${BASE_URL}`);

  let broken: string | null;
  try {
    broken = preflight();
  } catch (err) {
    broken = `local D1 is unreachable (${errorText(err)})`;
  }
  if (broken !== null) {
    failAllLegs(
      `${broken}. Run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` then ` +
        "`npx tsx scripts/seed-runtime-acceptance-e2e.ts`. This probe never skips (SPEC §8.A).",
    );
    report();
    return;
  }

  await runD1Legs();
  await runChunkLeg();
  report();
}

function report(): void {
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`\nAll ${ALL_LEGS.length} §8.A legs passed.`);
}

void main().catch((err) => {
  // A crash must still emit legs: ra-floor-guard reads `FAIL  RA-` lines.
  const detail = `probe crashed: ${errorText(err)}`;
  failAllLegs(detail);
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
