/**
 * EBATT-964 Sprint 5 — the NiCd temperature-derating engine wiring (spec §5).
 *
 * SUBJECT: `calculateIEEE485BatterySize` with the 12th positional
 * `nicadPlateType` argument. The engine runs for real; the curated expectations
 * come from the frozen corpus or an independent `walkSections` run, never from
 * the engine's own output.
 *
 * The env-gated `writeNicadTempBeforeAfter()` (precedent: `writeNicadTable` in
 * `ieee485-frozen-lead-acid.test.ts`) writes the before/after fixture and the
 * owner document in one pass. It is reachable only with
 * `GENERATE_NICAD_TEMP_TABLE=1`; the default suite only proves its flag guard.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a
// react-server condition. MUST precede every subject import.
vi.mock("server-only", () => ({}));

import {
  buildDutyCyclePeriods,
  calculateIEEE485BatterySize,
  getKtFactor,
} from "@/lib/calculations/server/engine-ieee485";
import { walkSections } from "@/lib/calculations/server/ieee485-section-walk";
import { resolveNicadDerating } from "@/lib/calculations/server/nicad/temperature";
import { NICAD_HELD_AT_20_NOTE } from "@/lib/calculations/server/nicad/notes";
import {
  evaluateTemperatureCorrection,
} from "@/lib/calculations/server/temperature-correction";
import {
  NICAD_SHORT_TIME_WARNING,
  NicadSizingInputError,
  type NicadPlateType,
} from "@/lib/calculations/shared/nicad-method";
import type {
  DatasheetCurve,
} from "@/lib/calculations/server/tables/kt-datasheet-derive";
import type {
  IEEE485Result,
  LoadStep,
} from "@/lib/calculations/shared/types";

const FROZEN_PATH = join(
  process.cwd(),
  "src/__tests__/calculations/fixtures/ieee485-frozen-lead-acid.json",
);
const OLD_NICAD_PATH = join(
  process.cwd(),
  "src/__tests__/calculations/fixtures/ieee485-nicd-before-after.json",
);
const NEW_FIXTURE_PATH = join(
  process.cwd(),
  "src/__tests__/calculations/fixtures/ieee485-nicd-temp-before-after.json",
);
const OWNER_DOC_PATH = join(
  process.cwd(),
  "docs/reviews/EBATT-964-nicad-temp-before-after.md",
);
const CHECK_VECTOR_PATH = join(
  process.cwd(),
  "src/__tests__/calculations/fixtures/ieee485-nicd-check-vector.json",
);

const SYSTEM_VOLTAGE = 48;
const DEFAULT_MARGIN = 1.15;
const NICAD_DEFAULT_AGING = 1.2;

interface FrozenHeadline {
  requiredCellCapacity: number;
  stringCapacity: number;
  energyCapacity: number;
  cellsInSeries: number;
  worstCaseKt: number;
  subHourFloorApplied: boolean;
  longEndClampApplied: boolean;
  warnings: string[];
  complianceNotes: string[];
}

interface FrozenArgs {
  loads: LoadStep[];
  batteryType: "vrla" | "vla" | "nicad";
  temperature: number;
  designMargin: number;
  systemVoltage: number;
}

interface FrozenEntry {
  id: string;
  args: FrozenArgs;
  headline: FrozenHeadline;
}

interface FrozenFixture {
  entries: FrozenEntry[];
}

interface OldNicadRow {
  id: string;
  before: FrozenHeadline;
  after: FrozenHeadline;
}

interface OldNicadFixture {
  corpus: OldNicadRow[];
}

/** One row of the Sprint 5 evidence fixture. */
interface NicadTempRow {
  id: string;
  temperature: number;
  oldFactor: number;
  newFactor: number;
  heldAt20: boolean;
  frozen: FrozenHeadline;
  afterKt: FrozenHeadline;
  afterTemp: FrozenHeadline;
}

interface NicadTempFixture {
  capturedFrom: string;
  generatedBy: string;
  corpus: NicadTempRow[];
}

function readFrozen(): FrozenFixture {
  return JSON.parse(readFileSync(FROZEN_PATH, "utf8")) as FrozenFixture;
}

function readOldNicad(): OldNicadFixture {
  return JSON.parse(readFileSync(OLD_NICAD_PATH, "utf8")) as OldNicadFixture;
}

function headlineOf(result: IEEE485Result): FrozenHeadline {
  return {
    requiredCellCapacity: result.requiredCellCapacity,
    stringCapacity: result.stringCapacity,
    energyCapacity: result.energyCapacity,
    cellsInSeries: result.cellsInSeries,
    worstCaseKt: result.worstCaseKt,
    subHourFloorApplied: result.subHourFloorApplied,
    longEndClampApplied: result.longEndClampApplied ?? false,
    warnings: result.warnings,
    complianceNotes: result.complianceNotes,
  };
}

function makeLoad(
  durationMinutes: number,
  powerKw = 0.5,
  startTime = 0,
  id = 1,
): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime: startTime + durationMinutes,
    duration: durationMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Continuous ${durationMinutes} min load`,
  };
}

/** A current-based load: `power` is set so the engine's DC conversion returns `amps`. */
function currentLoad(
  id: number,
  amps: number,
  startTime: number,
  endTime: number,
): LoadStep {
  return {
    id,
    type: "dc",
    power: (amps * SYSTEM_VOLTAGE) / 1000,
    current: amps,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Current load ${id}`,
  };
}

function size(
  loads: LoadStep[],
  temperature: number,
  plate: NicadPlateType = "unknown",
  margin = DEFAULT_MARGIN,
  systemVoltage = SYSTEM_VOLTAGE,
  agingFactor?: number,
): IEEE485Result {
  const result = calculateIEEE485BatterySize(
    loads,
    "nicad",
    temperature,
    margin,
    systemVoltage,
    agingFactor,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    plate,
  );
  expect(result, "engine returned null for a valid NiCd duty cycle").not.toBeNull();
  return result!;
}

function sizeEntry(entry: FrozenEntry): IEEE485Result {
  const result = calculateIEEE485BatterySize(
    entry.args.loads,
    entry.args.batteryType,
    entry.args.temperature,
    entry.args.designMargin,
    entry.args.systemVoltage,
  );
  expect(result, `engine returned null for ${entry.id}`).not.toBeNull();
  return result!;
}

/**
 * F_T and F_20 from `walkSections` on fresh copies, using only the exported
 * `getKtFactor` — deliberately not the engine helper the subject under test
 * calls. The disclosure flags never enter a section sum.
 */
function independentSums(
  loads: LoadStep[],
  systemVoltage: number,
  temperature: number,
  plate: NicadPlateType,
): { fT: number; f20: number } {
  const resolveKt = (tMinutes: number) => ({
    kt: getKtFactor("nicad", tMinutes),
    floored: false,
    longEndClamped: false,
  });
  const plain = walkSections(
    buildDutyCyclePeriods(loads, "nicad", systemVoltage).periods,
    resolveKt,
  );
  const derating = resolveNicadDerating(temperature, plate);
  const derated = derating
    ? walkSections(
        buildDutyCyclePeriods(loads, "nicad", systemVoltage).periods,
        resolveKt,
        derating.resolveTt,
      )
    : plain;
  return { fT: derated.uncorrectedAh, f20: plain.uncorrectedAh };
}

function nicadCorpus(): FrozenEntry[] {
  return readFrozen().entries.filter((e) => e.args.batteryType === "nicad");
}

describe("EBATT-964 Sprint 5 — NiCd engine temperature wiring", () => {
  it("case 1: the 50 frozen NiCd rows at 25 °C keep capacity and Kt; 30 °C is identical", () => {
    const at25 = nicadCorpus().filter((e) => e.args.temperature === 25);
    expect(at25).toHaveLength(50);
    for (const entry of at25) {
      const live = sizeEntry(entry);
      expect(live.requiredCellCapacity, entry.id).toBe(
        entry.headline.requiredCellCapacity,
      );
      expect(live.worstCaseKt, entry.id).toBe(entry.headline.worstCaseKt);
      expect(live.temperatureFactor, entry.id).toBe(1);

      const at30 = calculateIEEE485BatterySize(
        entry.args.loads,
        "nicad",
        30,
        entry.args.designMargin,
        entry.args.systemVoltage,
      );
      expect(at30, `${entry.id} at 30 °C`).not.toBeNull();
      expect(at30!.temperatureFactor, entry.id).toBe(1);
      expect(at30!.requiredCellCapacity, entry.id).toBe(
        entry.headline.requiredCellCapacity,
      );
    }
  });

  it("case 2: at 20 °C the factor is exactly 1 and the rating basis is 20 °C", () => {
    const r = size([makeLoad(60)], 20);
    expect(r.temperatureFactor).toBe(1);
    expect(r.capacityRatingBasis?.refTempC).toBe(20);
    expect(r.capacityRatingBasis?.rateHours).toBe(8);
  });

  it("case 3: L at -10 °C over one 60-minute load reports 1 ÷ 0.66", () => {
    const r = size([makeLoad(60)], -10, "L");
    expect(Math.abs(r.temperatureFactor - 1 / 0.66)).toBeLessThan(1e-9);
    expect(r.complianceNotes.some((n) => n === NICAD_HELD_AT_20_NOTE)).toBe(false);
  });

  it("case 4: every corpus row satisfies the F_T / F_20 identity", () => {
    for (const entry of nicadCorpus()) {
      const live = sizeEntry(entry);
      const { fT, f20 } = independentSums(
        entry.args.loads,
        entry.args.systemVoltage,
        entry.args.temperature,
        "unknown",
      );
      const expected = Math.ceil(
        Math.max(fT, f20) * NICAD_DEFAULT_AGING * entry.args.designMargin,
      );
      expect(live.requiredCellCapacity, entry.id).toBe(expected);
      const identity =
        live.uncorrectedCellSize *
        live.temperatureFactor *
        NICAD_DEFAULT_AGING *
        entry.args.designMargin;
      expect(Math.abs(identity - live.requiredCellCapacity), entry.id).toBeLessThanOrEqual(1);
    }
  });

  it("case 5: the owner check vector still gives 90 cells and 162.74 Ah ± 0.5 %", () => {
    const raw = JSON.parse(readFileSync(CHECK_VECTOR_PATH, "utf8")) as {
      cellsInSeries: number;
      systemVoltage: number;
      temperatureC: number;
      designMargin: number;
      agingFactor: number;
      endOfDischargeVoltageVpc: number;
      anchorMinutes: number;
      ktFractions: Record<string, number>;
      measuredRange: { minMinutes: number; maxMinutes: number };
      loads: Array<{ currentA: number; startTime: number; endTime: number }>;
      expectedUncorrectedAh: number;
      tolerancePct: number;
    };
    const curve: DatasheetCurve = {
      endVoltageVpc: raw.endOfDischargeVoltageVpc,
      anchorMinutes: raw.anchorMinutes,
      fractions: Object.fromEntries(
        Object.entries(raw.ktFractions).map(([minutes, fraction]) => [
          Number(minutes),
          fraction,
        ]),
      ),
      measuredRange: raw.measuredRange,
      pointCount: Object.keys(raw.ktFractions).length,
    };
    const loads = raw.loads.map((load, index) => ({
      id: index + 1,
      type: "dc" as const,
      power: (load.currentA * raw.systemVoltage) / 1000,
      current: load.currentA,
      startTime: load.startTime,
      endTime: load.endTime,
      duration: load.endTime - load.startTime,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: `check vector load ${index + 1}`,
    }));
    const r = calculateIEEE485BatterySize(
      loads,
      "nicad",
      raw.temperatureC,
      raw.designMargin,
      raw.systemVoltage,
      raw.agingFactor,
      undefined,
      undefined,
      "no-model",
      curve,
    );
    expect(r, "engine returned null for the check vector").not.toBeNull();
    expect(r!.cellsInSeries).toBe(raw.cellsInSeries);
    const deltaPct =
      (Math.abs(r!.uncorrectedCellSize - raw.expectedUncorrectedAh) /
        raw.expectedUncorrectedAh) *
      100;
    expect(deltaPct).toBeLessThanOrEqual(raw.tolerancePct);
  });

  it("case 6: the falling profile holds at its 20 °C size at 15 °C", () => {
    const loads = [
      currentLoad(1, 358, 0, 1),
      currentLoad(2, 135, 1, 116),
      currentLoad(3, 13, 116, 298),
    ];
    const cold = size(loads, 15);
    const warm = size(loads, 20);
    expect(cold.temperatureFactor).toBe(1);
    expect(
      cold.periods
        .slice(0, cold.worstCasePeriod)
        .some((p) => typeof p.Tt === "number"),
    ).toBe(false);
    expect(cold.requiredCellCapacity).toBe(warm.requiredCellCapacity);
    expect(
      cold.complianceNotes.filter((n) => n === NICAD_HELD_AT_20_NOTE),
    ).toHaveLength(1);
  });

  it("case 7: a cold battery is never smaller than the same battery at 20 °C", () => {
    const cycles: LoadStep[][] = [
      [
        currentLoad(1, 358, 0, 1),
        currentLoad(2, 135, 1, 116),
        currentLoad(3, 13, 116, 298),
      ],
      [makeLoad(60, 0.5, 0, 1), makeLoad(180, 0.2, 60, 2)],
    ];
    const plates: NicadPlateType[] = ["L", "M", "H", "unknown"];
    for (const loads of cycles) {
      const at20 = size(loads, 20).requiredCellCapacity;
      for (const plate of plates) {
        for (let temperature = -20; temperature <= 19; temperature += 1) {
          const capacity = size(loads, temperature, plate).requiredCellCapacity;
          expect(
            capacity,
            `cycle at ${temperature} °C on ${plate} must be >= the 20 °C ${at20} Ah`,
          ).toBeGreaterThanOrEqual(at20);
        }
      }
    }
  });

  it("case 8: a one-minute final load on L warns at 0 °C and not at 25 °C", () => {
    const loads = [makeLoad(60, 0.5, 0, 1), makeLoad(1, 1.0, 60, 2)];
    const cold = size(loads, 0, "L");
    expect(
      cold.warnings.filter((w) => w === NICAD_SHORT_TIME_WARNING),
    ).toHaveLength(1);
    const warm = size(loads, 25, "L");
    expect(
      warm.warnings.filter((w) => w === NICAD_SHORT_TIME_WARNING),
    ).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// The one-off before/after writer (env-gated) and its owner document.
// ---------------------------------------------------------------------------

const GEN_FLAG = "GENERATE_NICAD_TEMP_TABLE";

function gitHead(): string {
  const sha = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: process.cwd(),
    encoding: "utf8",
  }).trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error(`git rev-parse HEAD did not return a 40-hex SHA: ${sha}`);
  }
  return sha;
}

function heldAt20Of(result: IEEE485Result, temperature: number): boolean {
  if (temperature >= 20) return false;
  return !result.periods
    .slice(0, result.worstCasePeriod)
    .some((p) => typeof p.Tt === "number");
}

function formatHeadlineNotes(notes: readonly string[]): string {
  return notes.map((note) => `- ${note}`).join("\n");
}

function buildOwnerDocument(
  capturedFrom: string,
  rows: NicadTempRow[],
  leadAcidMoved: number,
  leadAcidChecked: number,
): string {
  const lines: string[] = [];
  lines.push("# EBATT-964 — NiCd temperature derating: before / after");
  lines.push("");
  lines.push(
    "Generated by `GENERATE_NICAD_TEMP_TABLE=1 npx vitest run " +
      "src/__tests__/calculations/ieee485-nicad-temperature-engine.test.ts` " +
      `from \`${capturedFrom}\`. Every number below is recorded from a live engine run; none is typed by hand.`,
  );
  lines.push("");
  lines.push("## 1. Method and source");
  lines.push("");
  lines.push(
    "- NiCd answers use IEEE Std 1115-2025 6.5.3 with the manufacturer derating " +
      "factors committed in Sprint 1 (spec §2.3), on a 20 °C rating basis.",
  );
  lines.push(
    "- The old answer used the IEEE 485 lead-acid temperature table: one factor for " +
      "the whole duty cycle, clamped at 1.300 below 4.4 °C and 1.000 at and above 25 °C.",
  );
  lines.push(
    "- Cold cannot add capacity: when the derated section sum is below the 20 °C sum, " +
      "the 20 °C size is used and the result says so.",
  );
  lines.push("");

  lines.push("## 2. Corpus rows grouped by temperature");
  lines.push("");
  lines.push(
    "`frozen` is the pre-change headline, `afterKt` the EBATT-946 no-product headline " +
      "(Kt did not drift), `afterTemp` the live post-Sprint-5 headline. Δ Ah is " +
      "`afterTemp − frozen` at the headline capacity.",
  );
  for (const temperature of [25, 5, -10]) {
    const group = rows.filter((row) => row.temperature === temperature);
    lines.push("");
    lines.push(`### ${temperature} °C (${group.length} rows)`);
    lines.push("");
    lines.push(
      "| id | frozen Ah | afterKt Ah | afterTemp Ah | old factor | new factor | Δ Ah | held |",
    );
    lines.push("|---|---:|---:|---:|---:|---:|---:|:---:|");
    for (const row of group) {
      const delta =
        row.afterTemp.requiredCellCapacity - row.frozen.requiredCellCapacity;
      lines.push(
        `| ${row.id} | ${row.frozen.requiredCellCapacity} | ${row.afterKt.requiredCellCapacity} | ${row.afterTemp.requiredCellCapacity} | ${row.oldFactor.toFixed(3)} | ${row.newFactor.toFixed(3)} | ${delta >= 0 ? "+" : ""}${delta} | ${row.heldAt20 ? "yes" : ""} |`,
      );
    }
  }
  lines.push("");

  lines.push("## 3. Plate-type matrix: 60- and 300-minute loads");
  lines.push("");
  lines.push(
    "One 0.5 kW load at 48 V (10.4167 A), design margin 1.15, default 1.20 ageing. " +
      "`plate` is the engine's 12th argument; a request with no product is `unknown`.",
  );
  lines.push("");
  lines.push("| plate | temperature °C | minutes | capacity Ah | temperatureFactor | held |");
  lines.push("|---|---:|---:|---:|---:|:---:|");
  for (const plate of ["L", "M", "H", "unknown"] as NicadPlateType[]) {
    for (const temperature of [-20, -10, 0, 5, 10, 15, 20, 25, 30]) {
      for (const minutes of [60, 300]) {
        const r = size([makeLoad(minutes)], temperature, plate);
        lines.push(
          `| ${plate} | ${temperature} | ${minutes} | ${r.requiredCellCapacity} | ${r.temperatureFactor.toFixed(6)} | ${heldAt20Of(r, temperature) ? "yes" : ""} |`,
        );
      }
    }
  }
  lines.push("");

  lines.push("## 4. Refusals");
  lines.push("");
  const refusals: Array<[string, () => unknown]> = [
    ["-25 °C", () => size([makeLoad(60)], -25)],
    ["sintered plate at 10 °C", () => size([makeLoad(60)], 10, "sintered")],
  ];
  for (const [label, run] of refusals) {
    let message: string;
    try {
      run();
      message = "NO REFUSAL RAISED (unexpected)";
    } catch (error) {
      message =
        error instanceof NicadSizingInputError
          ? `${error.name}: ${error.message}`
          : `${String(error)} (not NicadSizingInputError)`;
    }
    lines.push(`- ${label}: ${message}`);
  }
  lines.push("");

  lines.push("## 5. Notes, old versus new (25 °C and -10 °C)");
  lines.push("");
  const old = readOldNicad();
  for (const [label, id] of [
    ["25 °C", "continuous-60-nicad-t25C-m1.15"],
    ["-10 °C", "continuous-60-nicad-t-10C-m1.15"],
  ] as Array<[string, string]>) {
    const row = old.corpus.find((r) => r.id === id);
    const entry = readFrozen().entries.find((e) => e.id === id);
    if (!row || !entry) throw new Error(`missing ${id}`);
    const live = sizeEntry(entry);
    lines.push(`### ${label}`);
    lines.push("");
    lines.push("Old:");
    lines.push("");
    lines.push(formatHeadlineNotes(row.after.complianceNotes));
    lines.push("");
    lines.push("New:");
    lines.push("");
    lines.push(formatHeadlineNotes(live.complianceNotes));
    lines.push("");
  }

  const heldRows = rows.filter((row) => row.heldAt20);
  lines.push("## 6. Held at the 20 °C size");
  lines.push("");
  lines.push(
    `${heldRows.length} of ${rows.length} corpus rows were held at their 20 °C size.`,
  );
  if (heldRows.length > 0) {
    lines.push("");
    for (const row of heldRows) {
      lines.push(
        `- ${row.id}: frozen ${row.frozen.requiredCellCapacity} Ah, afterTemp ${row.afterTemp.requiredCellCapacity} Ah`,
      );
    }
  }
  lines.push("");

  lines.push("## 7. Lead-acid freeze");
  lines.push("");
  lines.push(
    `0 lead-acid rows moved (${leadAcidChecked} checked live against the frozen headlines).`,
  );
  if (leadAcidMoved !== 0) {
    lines.push("");
    lines.push(`**${leadAcidMoved} moved** — a regression, not an authorised change.`);
  }
  lines.push("");
  return lines.join("\n");
}

/** Writes BOTH Sprint 5 artefacts. Throws unless the flag is exactly "1". */
export function writeNicadTempBeforeAfter(): NicadTempFixture {
  if (process.env[GEN_FLAG] !== "1") {
    throw new Error(
      `${GEN_FLAG} must be exactly "1" to write the NiCd temperature before/after table`,
    );
  }
  const capturedFrom = gitHead();
  const frozen = nicadCorpus();
  const old = readOldNicad();
  const oldById = new Map(old.corpus.map((row) => [row.id, row]));
  const rows: NicadTempRow[] = frozen.map((entry) => {
    const oldRow = oldById.get(entry.id);
    if (!oldRow) throw new Error(`${entry.id} is not in ${OLD_NICAD_PATH}`);
    // FX-2 pin: the pre-Sprint-5 no-product headline must be the frozen one.
    if (JSON.stringify(oldRow.after) !== JSON.stringify(entry.headline)) {
      throw new Error(
        `${entry.id}: the old after headline is not the frozen headline — refusing to write`,
      );
    }
    const live = sizeEntry(entry);
    return {
      id: entry.id,
      temperature: entry.args.temperature,
      oldFactor: evaluateTemperatureCorrection(entry.args.temperature).factor,
      newFactor: live.temperatureFactor,
      heldAt20: heldAt20Of(live, entry.args.temperature),
      frozen: entry.headline,
      afterKt: oldRow.after,
      afterTemp: headlineOf(live),
    };
  });

  const leadAcid = readFrozen().entries.filter(
    (entry) => entry.args.batteryType !== "nicad",
  );
  let leadAcidMoved = 0;
  for (const entry of leadAcid) {
    const live = sizeEntry(entry);
    if (JSON.stringify(headlineOf(live)) !== JSON.stringify(entry.headline)) {
      leadAcidMoved += 1;
    }
  }
  if (leadAcidMoved !== 0) {
    throw new Error(
      `lead-acid freeze breached: ${leadAcidMoved} of ${leadAcid.length} rows moved`,
    );
  }

  const fixture: NicadTempFixture = {
    capturedFrom,
    generatedBy: `GENERATE_NICAD_TEMP_TABLE=1 npx vitest run src/__tests__/calculations/ieee485-nicad-temperature-engine.test.ts`,
    corpus: rows,
  };
  writeFileSync(NEW_FIXTURE_PATH, `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
  mkdirSync(join(process.cwd(), "docs/reviews"), { recursive: true });
  writeFileSync(
    OWNER_DOC_PATH,
    buildOwnerDocument(capturedFrom, rows, leadAcidMoved, leadAcid.length),
    "utf8",
  );
  return fixture;
}

const GENERATE_TEMP_TABLE =
  process.env.GENERATE_NICAD_TEMP_TABLE === "1";

describe.skipIf(!GENERATE_TEMP_TABLE)(
  "NiCd temperature before/after generator (GENERATE_NICAD_TEMP_TABLE=1)",
  () => {
    it("writes the 150-row evidence table and the owner document once", () => {
      const fixture = writeNicadTempBeforeAfter();
      expect(fixture.corpus).toHaveLength(150);
      for (const row of fixture.corpus) {
        expect(row.afterKt, `${row.id} afterKt`).toEqual(row.frozen);
      }
    }, 120_000);
  },
);

describe("EBATT-964 Sprint 5 — before/after writer flag guard", () => {
  it("throws with the flag unset and writes nothing", () => {
    vi.stubEnv(GEN_FLAG, "");
    try {
      expect(() => writeNicadTempBeforeAfter()).toThrow(/must be exactly/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
