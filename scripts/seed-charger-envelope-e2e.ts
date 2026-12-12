/**
 * EBATT-406 §8.A — seed a DCSC-accepted project so the charger-envelope browser
 * spec can prove the envelope-PRESENT render.
 *
 * WHY A SEPARATE ROW (do not "simplify" this into the shared seed):
 * `scripts/seed-design-studio-e2e.ts` is under a HARD SCOPE FENCE — six
 * blocking gates in `.github/workflows/e2e-runtime-acceptance.yml` re-run it
 * (design-studio optimize, candidate-cards, placement-overrides, measure-tool,
 * walk-through, dc-send). Mutating its project row, or adding a sibling row
 * inside its transaction, changes the starting state those gates observe. So
 * this script owns a SECOND `project_contexts` row for the SAME fixture
 * user/session, distinguished only by carrying `dc_system_result_json`.
 * `FIXTURE` is imported read-only; its `main()` is argv-guarded (:173), so the
 * import never shells out to wrangler.
 *
 * The snapshot values mirror `scripts/verify-charger-envelope-runtime.ts:39-56`
 * verbatim, so the browser assertion and the browser-free probe describe the
 * same system — drift between them would make one of the two silently vacuous.
 *
 * SELF-VERIFYING BY DESIGN. Spec §8.A#2 claims a 200 on
 * `/design-studio?projectId=…` proves the seeded blob is valid; it does not.
 * `parseJson` (`src/lib/project-context/hydrate.ts:159-166`) try/catches and
 * returns the fallback, so a corrupt blob degrades silently to
 * `dcSystemResult: null` and still renders 200 — down the FALLBACK path. The
 * real gate is therefore here: after the insert this script reads the column
 * back out of D1 and runs it through the real `resolveChargerEnvelope`.
 *
 * Usage (tester / CI):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts     # identity + the shared project
 *   npx tsx scripts/seed-charger-envelope-e2e.ts  # this script
 *
 * Exit 0 = seeded and every self-check passed; exit 1 = a failure (prints detail).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FIXTURE } from "./seed-design-studio-e2e";
// Relative (not "@/") import at the entry point, mirroring the probes —
// charger-envelope.ts pulls in only `zod`, so it is safe under tsx.
import { resolveChargerEnvelope } from "../src/app/room-layout-3d/charger-envelope";

/** Local D1 target: the stable `DB` *binding*, NOT the drifting
 *  `ebatt-users-vN` database_name (EBATT-344). */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/**
 * A SECOND project owned by the SAME fixture user/session, distinguished only
 * by having an accepted DC system. `userId` is load-bearing: any other owner
 * 401/404s every assertion in the browser spec.
 */
export const DC_FIXTURE = {
  userId: FIXTURE.userId,
  tenantId: FIXTURE.tenantId,
  sessionId: FIXTURE.sessionId,
  /** Distinct from FIXTURE.projectId (296e0000-…) and the EBATT-269 fixtures
   *  (269e0000-…) — no collision in the shared local D1. */
  projectId: "406e0000-0000-4000-8000-000000000001",
} as const;

/** The envelope the seeded snapshot MUST resolve to. Single source for the
 *  snapshot literals below and for both self-verify passes. */
const EXPECTED_ENVELOPE = {
  systemId: 12956,
  widthMm: 800,
  depthMm: 600,
  heightMm: 2000,
} as const;

/**
 * Minimal but SHAPE-VALID `DcSystemResultSnapshot`
 * (`src/lib/dc-systems/dc-persistence.ts:31-46`). Values mirror
 * `scripts/verify-charger-envelope-runtime.ts:39-56`. No extra fields: the
 * resolver reads only `cheapest`/`smallest` (`charger-envelope.ts:80-83`), and
 * inventing fields would break the "probe and browser describe the same
 * system" property this fixture exists to hold.
 */
export const DC_SNAPSHOT_JSON: string = JSON.stringify({
  cheapest: {
    genericSystemId: "GEN-108V-750AH",
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    estimatedLandedCost: 40425,
    landedCostCurrency: "AUD",
    system: {
      id: EXPECTED_ENVELOPE.systemId,
      chargerEnclosureHeightMm: EXPECTED_ENVELOPE.heightMm,
      chargerEnclosureWidthMm: EXPECTED_ENVELOPE.widthMm,
      chargerEnclosureDepthMm: EXPECTED_ENVELOPE.depthMm,
      chargerEnclosureDescription: "Floor-standing - IP 42-44",
      vendorDescription: "Eaton",
    },
  },
  smallest: null,
});

/** Idempotent delete-then-insert, matching the shared seed's cleanup-first
 *  pattern: CI may run this alongside a previous local D1 state. */
function buildSeedSql(f: typeof DC_FIXTURE, snapshotJson: string): string {
  // Single-quote escaping for SQLite string literals: '' escapes a quote.
  const safe = snapshotJson.replace(/'/g, "''");
  return `
DELETE FROM project_contexts WHERE id = '${f.projectId}';

-- Same column list as scripts/seed-design-studio-e2e.ts:118-123 (which mirrors
-- createProjectContext's no-location INSERT at queries.ts:48), PLUS
-- dc_system_result_json (migration 0070). owner = FIXTURE.userId is
-- load-bearing: any other value 401/404s every assertion.
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code,
   dc_system_result_json, created_at, updated_at)
VALUES
  ('${f.projectId}', '${f.tenantId}', '${f.userId}', 'E2E Charger Envelope',
   'battery', NULL, 'E2E-406', '${safe}', datetime('now'), datetime('now'));
`.trim();
}

/** Copy of `scripts/seed-design-studio-e2e.ts:127-155` — deliberately copied
 *  rather than imported, so nothing here tempts an edit to the fenced file. */
function runD1(sql: string, label: string): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-406-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  try {
    execFileSync(
      "npx",
      [
        "wrangler",
        "d1",
        "execute",
        D1_NAME,
        "--local",
        "--config",
        WRANGLER_CONFIG,
        "--file",
        file,
      ],
      { stdio: ["ignore", "inherit", "pipe"] },
    );
  } catch (err: unknown) {
    const stderr =
      err && typeof err === "object" && "stderr" in err
        ? String((err as { stderr: unknown }).stderr ?? "")
        : "";
    process.stderr.write(stderr);
    throw err;
  }
}

/**
 * Read a single scalar back out of local D1. Mirrors the CI-proven `--json`
 * pattern at `scripts/seed-expert-reply-e2e.ts:353-381`: wrangler prints a
 * banner before the JSON, so slice from the first '[' to the last ']' rather
 * than parsing the whole stdout.
 */
function queryD1Scalar(sql: string): string | null {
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
      sql,
    ],
    { encoding: "utf8" },
  );
  const start = out.indexOf("[");
  const end = out.lastIndexOf("]");
  if (start < 0 || end < start) return null;
  const parsed = JSON.parse(out.slice(start, end + 1)) as Array<{
    results: Array<Record<string, unknown>>;
  }>;
  const row = parsed[0]?.results?.[0];
  if (!row) return null;
  const value = Object.values(row)[0];
  // wrangler 4.x serializes SQL NULL as the string "null".
  return value == null || value === "null" ? null : String(value);
}

const failures: string[] = [];

function check(label: string, ok: boolean, detail?: unknown): void {
  if (ok) {
    console.log(`  PASS  ${label}`);
    return;
  }
  console.error(
    `  FAIL  ${label}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`,
  );
  failures.push(label);
}

/** The five assertions that make a snapshot "usable by the render path". */
function checkResolvesToEnvelope(snapshot: unknown, context: string): void {
  const env = resolveChargerEnvelope(snapshot);
  check(`${context}: resolves a non-null envelope`, env !== null);
  if (!env) return;
  check(`${context}: widthMm === ${EXPECTED_ENVELOPE.widthMm}`, env.widthMm === EXPECTED_ENVELOPE.widthMm, env.widthMm);
  check(`${context}: depthMm === ${EXPECTED_ENVELOPE.depthMm}`, env.depthMm === EXPECTED_ENVELOPE.depthMm, env.depthMm);
  check(`${context}: heightMm === ${EXPECTED_ENVELOPE.heightMm}`, env.heightMm === EXPECTED_ENVELOPE.heightMm, env.heightMm);
  check(`${context}: systemId === ${EXPECTED_ENVELOPE.systemId}`, env.systemId === EXPECTED_ENVELOPE.systemId, env.systemId);
}

/** Post-insert self-verify — the real §8.A gate (see the header). */
function verifySeed(): void {
  // (a) presence + idempotency in one assertion.
  const count = queryD1Scalar(
    `SELECT COUNT(*) AS n FROM project_contexts WHERE id = '${DC_FIXTURE.projectId}'`,
  );
  check(`exactly one row for DC_FIXTURE.projectId (got ${String(count)})`, count === "1", count);

  // (b) the blob survived SQL escaping and D1 TEXT storage, and the REAL
  //     resolver still accepts it. This is what a 200 cannot prove.
  const stored = queryD1Scalar(
    `SELECT dc_system_result_json FROM project_contexts WHERE id = '${DC_FIXTURE.projectId}'`,
  );
  check("stored dc_system_result_json is non-null", stored !== null);
  if (stored !== null) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(stored);
    } catch (err: unknown) {
      check("stored dc_system_result_json re-parses as JSON", false, String(err));
    }
    if (parsed !== null) checkResolvesToEnvelope(parsed, "stored snapshot");
  }

  // (c) scope-fence proof: the shared fixture the six blocking gates depend on
  //     was not contaminated — its row still exists and still has NO DC system.
  const sharedCount = queryD1Scalar(
    `SELECT COUNT(*) AS n FROM project_contexts WHERE id = '${FIXTURE.projectId}'`,
  );
  check(`shared FIXTURE.projectId row still present (got ${String(sharedCount)})`, sharedCount === "1", sharedCount);
  const sharedDc = queryD1Scalar(
    `SELECT dc_system_result_json FROM project_contexts WHERE id = '${FIXTURE.projectId}'`,
  );
  check("shared FIXTURE.projectId dc_system_result_json still NULL", sharedDc === null, sharedDc);
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-406 §8.A…`);

  // Pre-insert guard — fails fast and OFFLINE, before anything is written.
  console.log("[seed] pre-insert: the in-memory snapshot resolves");
  checkResolvesToEnvelope(JSON.parse(DC_SNAPSHOT_JSON), "in-memory snapshot");
  if (failures.length > 0) {
    console.error(
      `\nFAILED before touching D1 — ${failures.length} assertion(s): ${failures.join("; ")}`,
    );
    process.exit(1);
  }

  runD1(buildSeedSql(DC_FIXTURE, DC_SNAPSHOT_JSON), "dc-fixture");

  console.log("[seed] post-insert self-verify (read-back from D1)");
  verifySeed();

  if (failures.length > 0) {
    console.error(`\nFAILED — ${failures.length} assertion(s): ${failures.join("; ")}`);
    process.exit(1);
  }

  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   userId    = ${DC_FIXTURE.userId} (shared with seed-design-studio-e2e)`);
  console.log(`[seed]   sessionId = ${DC_FIXTURE.sessionId}`);
  console.log(`[seed]   projectId = ${DC_FIXTURE.projectId} (owner=userId, HAS a DC system)`);
  console.log(
    `[seed] open /design-studio?projectId=${DC_FIXTURE.projectId} with cookie ` +
      `ebatt_session=${DC_FIXTURE.sessionId} to drive the envelope-present render.`,
  );
  console.log("\nPASS — all seed self-checks hold.");
}

// Run the seed only when invoked directly (tsx), NOT when the browser spec
// imports DC_FIXTURE — importing must never shell out to wrangler.
if (
  process.argv[1] &&
  /seed-charger-envelope-e2e(\.ts)?$/.test(process.argv[1])
) {
  main();
}
