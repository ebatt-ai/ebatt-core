/**
 * Seed for the EBATT-455 §8.A datasheet-Kt runtime probe (Sprints 5-6).
 * CI's local D1 has ZERO `discharge_rates` rows (`seed-ebatt-454-class-e2e.ts:24`
 * carries none). Two batteries at `end_voltage_vpc = 1.85` (`DEFAULT_EODV_VPC.vrla`):
 * MEASURED's delivered Ah rises with duration -> `classifyRateSeries` "measured"
 * -> reaches the datasheet Kt path; SYNTHETIC's is constant (exact C/t fill-in)
 * -> "derived" -> refused at gate 3. Derivation:
 * `docs/plans/EBATT-455-sprint4-implementation-plan.md` §2-§3.
 *
 * Both model names match no `inferConstructionClass` rule, so
 * `resolveConstructionClass` degrades to `unknown`, which still resolves the
 * AGGREGATE envelope curve (`kt-class-envelope-resolve.ts:163`) — the SAME as
 * no `batteryId`. Load-bearing for Sprints 5-6's RA-2/RA-3 baseline equality
 * (plan §3.3), not cosmetic.
 *
 * SCHEMA / STRICT-table notes: unchanged from
 * `scripts/seed-ebatt-454-class-e2e.ts:13-37`. LOCAL/CI ONLY.
 *
 * Insert-if-absent, no deletes (EBATT-BUGFIX-2436, ebatt#2436): the fixture
 * manufacturer and batteries are FK parents of rows other RA legs attach
 * (`quote_request_manufacturers`, `quote_responses`), so deleting them here
 * fails `SQLITE_CONSTRAINT_FOREIGNKEY` once such a leg has run earlier in a
 * shard. Nothing mutates the three fixture rows, so there is nothing a
 * delete-reinsert would restore; the readbacks at the end of `main()` still
 * fail loudly if a fixture row is absent or wrong.
 * Usage: npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *        npx tsx scripts/seed-ebatt-455-datasheet-e2e.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const D1_NAME = "DB"; // the binding, not database_name (EBATT-344)
const WRANGLER_CONFIG = "wrangler.jsonc";
const END_VOLTAGE_VPC = 1.85;

export const FIXTURE = {
  tenantId: "ebatt",
  manufacturerId: 4550000,
  manufacturerName: "EBATT-455 Fixture Co",
  // Delivered Ah [85,90,94,100], rising with duration -> classifyRateSeries "measured".
  measured: {
    id: 4550001,
    modelName: "EBATT455-DATASHEET-MEASURED",
    rows: [
      { durationMinutes: 120, amps: 42.5 },
      { durationMinutes: 180, amps: 30.0 },
      { durationMinutes: 240, amps: 23.5 },
      { durationMinutes: 480, amps: 12.5 },
    ],
  },
  // Delivered Ah constant at 100 (exact C/t fill-in) -> classifyRateSeries "derived".
  synthetic: {
    id: 4550002,
    modelName: "EBATT455-DATASHEET-SYNTHETIC",
    rows: [
      { durationMinutes: 60, amps: 100.0 },
      { durationMinutes: 120, amps: 50.0 },
      { durationMinutes: 240, amps: 25.0 },
      { durationMinutes: 480, amps: 12.5 },
    ],
  },
} as const;

const BATTERY_IDS = [FIXTURE.measured.id, FIXTURE.synthetic.id] as const;

/**
 * Generates discharge_rates VALUES from FIXTURE.*.rows so seeded and asserted literals cannot drift.
 * Exported for `src/__tests__/scripts/seed-ra-cleanup-fk.test.ts` (EBATT-BUGFIX-2436).
 */
export function buildSeedSql(): string {
  const f = FIXTURE;
  const rateValues = [f.measured, f.synthetic]
    .flatMap((b) => b.rows.map((r) => `(${b.id}, ${END_VOLTAGE_VPC}, ${r.durationMinutes}, ${r.amps})`))
    .join(",\n  ");
  return `
INSERT OR IGNORE INTO manufacturers (id, name, country) VALUES (${f.manufacturerId}, '${f.manufacturerName}', 'XX');
INSERT OR IGNORE INTO batteries
  (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
   cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm,
   design_life_years, tenant_id)
VALUES
  (${f.measured.id}, ${f.manufacturerId}, '${f.measured.modelName}',
   'EBATT-455 §8.A', 'VRLA', 12.0, 6, 100.0, 30.0, 330, 173, 220, 10, '${f.tenantId}'),
  (${f.synthetic.id}, ${f.manufacturerId}, '${f.synthetic.modelName}',
   'EBATT-455 §8.A', 'VRLA', 12.0, 6, 100.0, 30.0, 330, 173, 220, 10, '${f.tenantId}');
INSERT OR IGNORE INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES
  ${rateValues};
`.trim();
}

type BatteryRow = { id: number; model_name: string; chemistry: string; tenant_id: string; deactivated_at: number | null };
type RateRow = { battery_id: number; end_voltage_vpc: number; duration_minutes: number; amps: number };

/** Runs one SQL batch. Throws on failure after echoing wrangler's stderr, so a failure cannot go silent. */
function runD1(sql: string, label: string, extraArgs: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-455-seed-"));
  const file = join(dir, `${label}.sql`);
  writeFileSync(file, sql, "utf8");
  try {
    return execFileSync(
      "npx",
      ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--file", file, ...extraArgs],
      { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" },
    );
  } catch (err: unknown) {
    const stderr = err && typeof err === "object" && "stderr" in err ? String((err as { stderr: unknown }).stderr ?? "") : "";
    process.stderr.write(stderr);
    throw err;
  }
}

function parseD1Rows<T>(jsonOutput: string): T[] {
  const parsed = JSON.parse(jsonOutput);
  return Array.isArray(parsed) ? (parsed[0]?.results ?? []) : (parsed.results ?? []);
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`[seed] ${msg}`);
}

/** Throws unless the two expected fixture battery rows come back correctly. */
function verifyBatteryReadback(json: string): void {
  const rows = parseD1Rows<BatteryRow>(json);
  assert(rows.length === 2, `battery readback expected 2 rows, got ${rows.length}`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const expected of [FIXTURE.measured, FIXTURE.synthetic]) {
    const row = byId.get(expected.id);
    assert(!!row, `battery readback missing id=${expected.id}`);
    assert(row!.model_name === expected.modelName, `id=${expected.id} model_name mismatch: "${row!.model_name}"`);
    assert(row!.chemistry === "VRLA", `id=${expected.id} chemistry expected VRLA, got "${row!.chemistry}"`);
    assert(row!.tenant_id === FIXTURE.tenantId, `id=${expected.id} tenant_id mismatch: "${row!.tenant_id}"`);
    assert(row!.deactivated_at === null, `id=${expected.id} deactivated_at expected NULL, got ${row!.deactivated_at}`);
  }
}

/** Throws unless the 8 expected discharge_rates rows come back matching FIXTURE, incl. the 480-min anchor. */
function verifyRateReadback(json: string): void {
  const rows = parseD1Rows<RateRow>(json);
  assert(rows.length === 8, `rate readback expected 8 rows, got ${rows.length}`);
  const byKey = new Map(rows.map((r) => [`${r.battery_id}:${r.duration_minutes}`, r]));
  for (const battery of [FIXTURE.measured, FIXTURE.synthetic]) {
    for (const expected of battery.rows) {
      const key = `${battery.id}:${expected.durationMinutes}`;
      const row = byKey.get(key);
      assert(!!row, `rate readback missing ${key}`);
      assert(Number.parseFloat(String(row!.end_voltage_vpc)) === END_VOLTAGE_VPC, `${key} end_voltage_vpc mismatch: ${row!.end_voltage_vpc}`);
      assert(row!.amps === expected.amps, `${key} amps expected ${expected.amps}, got ${row!.amps}`);
    }
  }
  assert(byKey.has(`${FIXTURE.measured.id}:480`), "rate readback missing the measured fixture's 480-minute anchor row");
}

function main(): void {
  console.log(`[seed] seeding local D1 '${D1_NAME}' for EBATT-455 §8.A e2e…`);
  runD1(buildSeedSql(), "fixture");
  const ids = BATTERY_IDS.join(", ");
  verifyBatteryReadback(runD1(`SELECT id, model_name, chemistry, tenant_id, deactivated_at FROM batteries WHERE id IN (${ids}) ORDER BY id;`, "readback-batteries", ["--json"]));
  verifyRateReadback(runD1(`SELECT battery_id, end_voltage_vpc, duration_minutes, amps FROM discharge_rates WHERE battery_id IN (${ids}) ORDER BY battery_id, duration_minutes;`, "readback-rates", ["--json"]));
  console.log("[seed] done. Fixture identifiers:");
  console.log(`[seed]   ${FIXTURE.measured.modelName} (id=${FIXTURE.measured.id}) — classifies "measured"`);
  console.log(`[seed]   ${FIXTURE.synthetic.modelName} (id=${FIXTURE.synthetic.id}) — classifies "derived"`);
}

// Run only when invoked directly (tsx) — importing FIXTURE must never shell out to wrangler.
if (process.argv[1] && /seed-ebatt-455-datasheet-e2e(\.ts)?$/.test(process.argv[1])) {
  main();
}
