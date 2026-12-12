/**
 * Seed for the EBATT-454 §8.A construction-class conditionality runtime probe.
 *
 * CI's local D1 has ZERO rows in `batteries`. Sprints 5-6 need two catalogue
 * rows whose `model_name` exercises the two `resolveConstructionClass`
 * outcomes: one infers a real class, one degrades.
 * `inferConstructionClass` (construction-class.ts:31-38), in order:
 *   /OPzV/ -> /^MR2-.*-MAX$/ -> /^MR2-/ -> /^ST-/ -> /^T12V/ else throw (DP-37).
 * `ST-454-PROBE` matches `/^ST-/` -> "ST" (drives RA-1/RA-2). `ZZZ-454-UNCATALOGUED`
 * matches nothing -> throws -> resolveConstructionClass (class-resolution.ts:52-66)
 * catches -> `{cls:"unknown", basis:"degraded-no-match"}` (drives RA-4).
 *
 * SCHEMA (live table = migrations/0003 + 4 additive ALTERs; 0043's own comment
 * records a full rebuild was ATTEMPTED AND ABANDONED — remote D1 enforces the
 * manufacturer FK even under `PRAGMA foreign_keys=OFF`): tenant_id (0043, NOT
 * NULL DEFAULT 'ebatt') set EXPLICITLY to 'ebatt'; deactivated_at (0066)
 * omitted -> NULL, MUST stay NULL (catalogue queries filter it out);
 * manufacturers.vendor_type (0069) omitted -> defaults to 'battery';
 * manufacturers has NO tenant_id (global reference data) and a globally
 * UNIQUE name. `chemistry` CHECK is `('VRLA','LiFePO4','NiCd','VLA')`; 'VRLA'
 * exactly is also semantically required — the engine only consults the
 * class-degrade envelope for FLOORED_CHEMISTRIES = ['vrla'].
 *
 * Deliberately NO `discharge_rates` rows: class inference reads model_name
 * only; the datasheet-rate path is P23c's and rate rows are most of what
 * would push this seed past the sprint's line cap. Both tables are STRICT;
 * REAL columns accept integer literals losslessly, written `12.0`/`100.0` to
 * read as REAL. IDs are explicit, in the 454xxxx band, so the fixture is
 * deletable by id and cannot collide with an imported catalogue row.
 *
 * CLEANUP is child-first: `quote_responses.battery_id` has no ON DELETE
 * action (0009:123) -> RESTRICT, so it is deleted first, scoped to the
 * fixture ids. `discharge_rates` cascades but is listed anyway in case a
 * prior script revision left a row. `batteries` also carries UNIQUE
 * (manufacturer_id, model_name) (0003:32) — deleting by id alone misses a
 * row left under a DIFFERENT id, so cleanup also deletes by the dedicated
 * manufacturer_id. `manufacturers` is deleted by id OR name (globally UNIQUE).
 *
 * LOCAL/CI ONLY — never point this at production catalogue data.
 *
 * Usage (tester / CI):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-ebatt-454-class-e2e.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Local D1 target: the stable `DB` *binding*, not the drifting database_name
 *  (EBATT-344 — same rationale as scripts/seed-ebatt-443-eodv-e2e.ts:92-94). */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

export const FIXTURE = {
  tenantId: "ebatt",
  manufacturerId: 4540000,
  manufacturerName: "EBATT-454 Fixture Co",
  /** /^ST-/ -> "ST". Drives RA-1 (30 min, exact grid cell) and RA-2 (200 min,
   *  off-grid, resolves class-independently). */
  stProbe: { id: 4540001, modelName: "ST-454-PROBE" },
  /** Matches no rule -> inferConstructionClass throws (DP-37) ->
   *  resolveConstructionClass degrades. Drives RA-4. */
  uncatalogued: { id: 4540002, modelName: "ZZZ-454-UNCATALOGUED" },
} as const;

/** Every fixture battery id, child-first deletion order friendly. */
const BATTERY_IDS = [FIXTURE.stProbe.id, FIXTURE.uncatalogued.id] as const;

function buildCleanupSql(): string {
  const ids = BATTERY_IDS.join(", ");
  return `
DELETE FROM quote_responses WHERE battery_id IN (${ids});
DELETE FROM discharge_rates WHERE battery_id IN (${ids});
DELETE FROM batteries       WHERE id IN (${ids})
                               OR manufacturer_id = ${FIXTURE.manufacturerId};
DELETE FROM manufacturers   WHERE id = ${FIXTURE.manufacturerId}
                               OR name = '${FIXTURE.manufacturerName}';
`.trim();
}

/** The deterministic seed batch. Runs AFTER cleanup, so it only inserts. */
function buildSeedSql(): string {
  const f = FIXTURE;
  return `
INSERT INTO manufacturers (id, name, country)
VALUES (${f.manufacturerId}, '${f.manufacturerName}', 'XX');

INSERT INTO batteries
  (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
   cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm,
   design_life_years, tenant_id)
VALUES
  (${f.stProbe.id}, ${f.manufacturerId}, '${f.stProbe.modelName}',
   'EBATT-454 §8.A', 'VRLA', 12.0, 6, 100.0, 30.0, 330, 173, 220, 10,
   '${f.tenantId}'),
  (${f.uncatalogued.id}, ${f.manufacturerId}, '${f.uncatalogued.modelName}',
   'EBATT-454 §8.A', 'VRLA', 12.0, 6, 100.0, 30.0, 330, 173, 220, 10,
   '${f.tenantId}');
`.trim();
}

/** Readback asserting the seed's own effect — RA-0's no-vacuous-green guarantee without an HTTP call. */
function buildReadbackSql(): string {
  const ids = BATTERY_IDS.join(", ");
  return `SELECT id, model_name, chemistry, tenant_id, deactivated_at FROM batteries WHERE id IN (${ids}) ORDER BY id;`;
}

interface ReadbackRow {
  id: number;
  model_name: string;
  chemistry: string;
  tenant_id: string;
  deactivated_at: number | null;
}

/** Runs one SQL batch. Throws on failure after echoing wrangler's stderr — a
 *  swallowed failure would leave later legs asserting against an absent seed. */
function runD1(sql: string, label: string, extraArgs: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-454-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  try {
    return execFileSync(
      "npx",
      ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--file", file, ...extraArgs],
      { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" },
    );
  } catch (err: unknown) {
    const stderr =
      err && typeof err === "object" && "stderr" in err ? String((err as { stderr: unknown }).stderr ?? "") : "";
    process.stderr.write(stderr);
    throw err;
  }
}

/** Throws unless exactly the two expected fixture rows come back correctly. */
function verifyReadback(jsonOutput: string): void {
  let rows: ReadbackRow[];
  try {
    const parsed = JSON.parse(jsonOutput);
    rows = Array.isArray(parsed) ? (parsed[0]?.results ?? []) : (parsed.results ?? []);
  } catch (err) {
    throw new Error(`[seed] readback JSON unparseable: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (rows.length !== 2) {
    throw new Error(`[seed] readback expected exactly 2 rows, got ${rows.length}: ${JSON.stringify(rows)}`);
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const expected of [FIXTURE.stProbe, FIXTURE.uncatalogued]) {
    const row = byId.get(expected.id);
    if (!row) throw new Error(`[seed] readback missing expected id=${expected.id}`);
    if (row.model_name !== expected.modelName) {
      throw new Error(`[seed] id=${expected.id} model_name mismatch: got "${row.model_name}"`);
    }
    if (row.chemistry !== "VRLA") throw new Error(`[seed] id=${expected.id} chemistry expected 'VRLA', got "${row.chemistry}"`);
    if (row.tenant_id !== FIXTURE.tenantId) {
      throw new Error(`[seed] id=${expected.id} tenant_id expected '${FIXTURE.tenantId}', got "${row.tenant_id}"`);
    }
    if (row.deactivated_at !== null) {
      throw new Error(`[seed] id=${expected.id} deactivated_at expected NULL, got ${row.deactivated_at}`);
    }
  }
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-454 §8.A e2e…`);
  runD1(buildCleanupSql(), "cleanup");
  runD1(buildSeedSql(), "fixture");
  verifyReadback(runD1(buildReadbackSql(), "readback", ["--json"]));
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   ${FIXTURE.stProbe.modelName} (id=${FIXTURE.stProbe.id}) — infers "ST"`);
  console.log(`[seed]   ${FIXTURE.uncatalogued.modelName} (id=${FIXTURE.uncatalogued.id}) — degrades to "unknown"`);
}

// Run the seed only when invoked directly (tsx), NOT when a later probe or a
// unit test imports FIXTURE — importing must never shell out to wrangler.
if (process.argv[1] && /seed-ebatt-454-class-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
