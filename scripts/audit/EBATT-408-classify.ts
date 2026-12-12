/**
 * EBATT-408 Sprint 2 — offline provenance classification of the catalogue's
 * discharge series (#702).
 *
 * Usage:  npx tsx scripts/audit/EBATT-408-classify.ts
 *
 * OFFLINE. Opens no database connection and takes no arguments; it reads
 * Sprint 1's committed production capture from disk. Its printed output is the
 * evidence Sprint 3 cites in docs/architecture-status/EBATT-408-provenance.md —
 * numbers must be taken from a real run of this script, never transcribed from
 * a plan.
 *
 * Exits non-zero if the export or its Q5 result set is missing, so a silent
 * no-op cannot be mistaken for a clean run.
 */
import { readFileSync } from "node:fs";
import {
  classifyDischargeSeries,
  CONSTANT_AH_TOLERANCE,
  type DischargePoint,
  type Provenance,
} from "../../src/lib/validation/synthetic-discharge";

const EXPORT_PATH = "scripts/audit/data/EBATT-408-raw-output.json";

interface Q5Row {
  id: number;
  model_name: string;
  chemistry: string;
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

interface Series {
  modelName: string;
  chemistry: string;
  endVoltageVpc: number;
  points: DischargePoint[];
}

/** Print a spread without hiding float residuals (Sprint 1 printed 0.000000 for values that were not zero). */
function fmtSpread(value: number): string {
  if (Number.isNaN(value)) return "n/a";
  if (!Number.isFinite(value)) return "Infinity";
  return Math.abs(value) < 1e-6 ? value.toExponential(3) : value.toFixed(6);
}

function main(): void {
  const raw = JSON.parse(readFileSync(EXPORT_PATH, "utf8")) as {
    database: string;
    queries: Array<{ index: number; label: string; results: Q5Row[] }>;
  };

  // Select by label, never by index: Q5b's label starts "Q5b", so /^Q5\s/ excludes it.
  const q5 = raw.queries.find((q) => /^Q5\s/.test(String(q.label ?? "")));
  if (!q5 || !Array.isArray(q5.results)) {
    throw new Error(
      `No Q5 result set (label matching /^Q5\\s/) found in ${EXPORT_PATH}. ` +
        `Cannot classify without Sprint 1's export.`,
    );
  }

  const grouped = new Map<string, Series>();
  for (const row of q5.results) {
    const key = `${row.id}|${row.end_voltage_vpc}`;
    const series =
      grouped.get(key) ??
      {
        modelName: row.model_name,
        chemistry: row.chemistry,
        endVoltageVpc: row.end_voltage_vpc,
        points: [],
      };
    series.points.push({ durationMinutes: row.duration_minutes, amps: row.amps });
    grouped.set(key, series);
  }

  const classified = [...grouped.values()].map((s) => ({
    ...s,
    result: classifyDischargeSeries(s.points),
  }));

  console.log(`EBATT-408 provenance classification — database ${raw.database}`);
  console.log(`Source: ${EXPORT_PATH}, Q5 "${q5.label}" (${q5.results.length} rows)`);
  console.log(`CONSTANT_AH_TOLERANCE = ${CONSTANT_AH_TOLERANCE}`);
  console.log("");
  const COLS = [28, 8, 6, 4, 14];
  const row = (cells: string[]): string =>
    cells.map((c, i) => (i < COLS.length ? c.padEnd(COLS[i]) : c)).join(" ");
  console.log(row(["model_name", "chem", "eodv", "n", "relSpread", "provenance"]));
  const bySpread = [...classified].sort(
    (a, b) => a.result.relativeSpread - b.result.relativeSpread,
  );
  for (const c of bySpread) {
    console.log(
      row([
        c.modelName,
        c.chemistry,
        String(c.endVoltageVpc),
        String(c.result.pointCount),
        fmtSpread(c.result.relativeSpread),
        c.result.provenance,
      ]),
    );
  }

  // --- Summary (RA-S2 assertions 1-7) ---
  const belowMinPoints = classified.filter((c) => c.result.pointCount < 3);
  const byChemistry = new Map<string, Record<Provenance, number>>();
  for (const c of classified) {
    const counts =
      byChemistry.get(c.chemistry) ?? { measured: 0, derived: 0, unknown: 0 };
    counts[c.result.provenance] += 1;
    byChemistry.set(c.chemistry, counts);
  }

  const vrla = classified.filter((c) => c.chemistry === "VRLA");
  const lithium = classified.filter((c) => c.chemistry === "LiFePO4");
  const vrlaDerived = vrla.filter((c) => c.result.provenance === "derived");
  const tightestVrla = [...vrla].sort(
    (a, b) => a.result.relativeSpread - b.result.relativeSpread,
  )[0];
  const loosestLithium = [...lithium].sort(
    (a, b) => b.result.relativeSpread - a.result.relativeSpread,
  )[0];

  console.log("");
  console.log("=== SUMMARY ===");
  console.log(`1. Series classified: ${classified.length}; with n < 3: ${belowMinPoints.length}`);
  // Assertions 2 and 4 are both per-chemistry verdict counts (LiFePO4 and VRLA
  // respectively), so one loop emits them together.
  for (const [chem, counts] of byChemistry) {
    console.log(
      `2/4. ${chem}: measured=${counts.measured} derived=${counts.derived} unknown=${counts.unknown}`,
    );
  }
  console.log(`3. VRLA series classified 'derived' (stop-trigger, must be 0): ${vrlaDerived.length}`);
  if (vrlaDerived.length > 0) {
    for (const c of vrlaDerived) {
      console.log(`   AFFECTED: ${c.modelName} @ ${c.endVoltageVpc} — ${c.result.reason}`);
    }
  }
  if (tightestVrla) {
    console.log(
      `5. Tightest VRLA relativeSpread: ${fmtSpread(tightestVrla.result.relativeSpread)} ` +
        `(${tightestVrla.modelName} @ ${tightestVrla.endVoltageVpc})`,
    );
  }
  if (loosestLithium) {
    console.log(
      `6. Loosest LiFePO4 relativeSpread: ${loosestLithium.result.relativeSpread.toExponential(3)} ` +
        `(${loosestLithium.modelName} @ ${loosestLithium.endVoltageVpc})`,
    );
  }
  if (tightestVrla && loosestLithium) {
    console.log(
      `7. Tolerance margins: ${(tightestVrla.result.relativeSpread / CONSTANT_AH_TOLERANCE).toFixed(2)}x ` +
        `below the tightest VRLA spread; ` +
        `${(CONSTANT_AH_TOLERANCE / loosestLithium.result.relativeSpread).toExponential(3)}x ` +
        `above the loosest LiFePO4 spread`,
    );
  }
}

main();
