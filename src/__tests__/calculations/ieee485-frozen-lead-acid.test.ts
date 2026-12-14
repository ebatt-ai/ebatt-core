/**
 * EBATT-912 Sprint 1 — the pre-L2 freeze corpus for lead-acid and NiCd.
 *
 * Generated ONCE from the pre-change tree (before any L2 engine line moves) and
 * never regenerated afterwards: a later diff is a blocking failure, not a
 * fixture update. The default (flag unset) path deep-compares every one of the
 * 450 entries against the live engine and never writes; the writer is reachable
 * only with GENERATE_FROZEN_FIXTURE=1.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// `import 'server-only'` — MUST precede the engine import (precedent:
// ieee485-maxdod-warning.test.ts:8-10).
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import {
  deriveDatasheetCurve,
  type DatasheetCurve,
} from "@/lib/calculations/server/tables/kt-datasheet-derive";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";

const FIXTURE_PATH = join(
  process.cwd(),
  "src/__tests__/calculations/fixtures/ieee485-frozen-lead-acid.json",
);

/**
 * EBATT-946 Sprint 1: the same 450 frozen entries, split by chemistry. The
 * lead-acid half keeps every existing assertion; the NiCd half is compared
 * through the before/after table below. The pre-L2 fixture FILE is never
 * regenerated — only the test filters it.
 */
const NICAD_FIXTURE_PATH = join(
  process.cwd(),
  "src/__tests__/calculations/fixtures/ieee485-nicd-before-after.json",
);

/**
 * EBATT-964 Sprint 5: the post-change evidence table. The pre-change file
 * (`ieee485-nicd-before-after.json`) stays as history; this new one records the
 * frozen, pre-change-Kt and post-change headlines for the same 150 rows.
 */
const NICAD_TEMP_FIXTURE_PATH = join(
  process.cwd(),
  "src/__tests__/calculations/fixtures/ieee485-nicd-temp-before-after.json",
);

const GENERATE = process.env.GENERATE_FROZEN_FIXTURE === "1";
const GENERATE_NICAD = process.env.GENERATE_NICAD_TABLE === "1";

const CHEMISTRIES = ["vrla", "vla", "nicad"] as const;
const TEMPERATURES = [25, 5, -10] as const;
const MARGINS = [1.15, 1.1] as const;

type Chemistry = (typeof CHEMISTRIES)[number];

const HEADLINE_FIELDS = [
  "requiredCellCapacity",
  "stringCapacity",
  "energyCapacity",
  "cellsInSeries",
  "worstCaseKt",
  "subHourFloorApplied",
  "longEndClampApplied",
  "warnings",
  "complianceNotes",
] as const;

interface ShapeLoad {
  power: number;
  startTime: number;
  endTime: number;
}

interface ShapeSpec {
  id: string;
  systemVoltage: number;
  loads: readonly ShapeLoad[];
}

interface FrozenShape {
  id: string;
  systemVoltage: number;
  loads: LoadStep[];
}

interface FrozenArgs {
  loads: LoadStep[];
  batteryType: Chemistry;
  temperature: number;
  designMargin: number;
  systemVoltage: number;
}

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

interface FrozenEntry {
  id: string;
  args: FrozenArgs;
  headline: FrozenHeadline;
  result?: IEEE485Result;
  resultSha256?: string;
}

interface FrozenFixture {
  capturedFrom: string;
  methodVersionFreeze: string;
  generatedBy: string;
  shapes: FrozenShape[];
  entries: FrozenEntry[];
}

const LEAD_ACID = (entry: FrozenEntry): boolean => entry.args.batteryType !== "nicad";
const NICAD = (entry: FrozenEntry): boolean => entry.args.batteryType === "nicad";

/**
 * EBATT-946 Sprint 1 spec cases 3/4. `corpus` is the 150 frozen NiCd entries
 * with their live no-curve headlines; `datasheet` records the three measured
 * cases Sprint 3 added (EBATT-946 S3), each with the same headline before (no
 * curve) and after (the derived C.1 curve). The owner ruled C.1 only
 * (2026-12-10 amendment 5), so there is no alternative-anchor field.
 */
interface NicadBeforeAfterRow {
  id: string;
  before: FrozenHeadline;
  after: FrozenHeadline;
}

/** One measured datasheet case: replayable inputs plus the two headlines. */
interface NicadDatasheetCase {
  id: string;
  systemVoltage: number;
  temperature: number;
  designMargin: number;
  endOfDischargeVoltage: number;
  ratedAh: number;
  rates: Record<string, Record<string, number>>;
  loads: LoadStep[];
  before: FrozenHeadline;
  after: FrozenHeadline;
}

interface NicadBeforeAfter {
  capturedFrom: string;
  methodBefore: string;
  methodAfter: string;
  corpus: NicadBeforeAfterRow[];
  datasheet: NicadDatasheetCase[];
}

/** EBATT-964 Sprint 5: one row of the post-change evidence table. */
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

/** The spec §5 Sprint 1 table, verbatim; 25 shapes. */
const SHAPES: readonly ShapeSpec[] = [
  { id: "continuous-1", systemVoltage: 48, loads: [{ power: 0.5, startTime: 0, endTime: 1 }] },
  { id: "continuous-30", systemVoltage: 48, loads: [{ power: 0.5, startTime: 0, endTime: 30 }] },
  { id: "continuous-60", systemVoltage: 48, loads: [{ power: 0.5, startTime: 0, endTime: 60 }] },
  { id: "continuous-120", systemVoltage: 48, loads: [{ power: 0.5, startTime: 0, endTime: 120 }] },
  { id: "continuous-200", systemVoltage: 48, loads: [{ power: 0.5, startTime: 0, endTime: 200 }] },
  { id: "continuous-480", systemVoltage: 48, loads: [{ power: 0.5, startTime: 0, endTime: 480 }] },
  { id: "continuous-600", systemVoltage: 48, loads: [{ power: 0.5, startTime: 0, endTime: 600 }] },
  {
    id: "two-step-120",
    systemVoltage: 48,
    loads: [
      { power: 0.5, startTime: 0, endTime: 120 },
      { power: 20, startTime: 90, endTime: 120 },
    ],
  },
  {
    id: "shape-d1",
    systemVoltage: 48,
    loads: [
      { power: 4.8, startTime: 0, endTime: 1 },
      { power: 2.4, startTime: 1, endTime: 480 },
    ],
  },
  {
    id: "shape-d2",
    systemVoltage: 48,
    loads: [
      { power: 2.88, startTime: 0, endTime: 5 },
      { power: 0.96, startTime: 5, endTime: 60 },
      { power: 0.24, startTime: 60, endTime: 480 },
    ],
  },
  {
    id: "shape-d3",
    systemVoltage: 48,
    loads: [
      { power: 9.6, startTime: 0, endTime: 30 },
      { power: 0.48, startTime: 30, endTime: 480 },
    ],
  },
  { id: "shape-c1", systemVoltage: 48, loads: [{ power: 2.4, startTime: 0, endTime: 480 }] },
  {
    id: "shape-c2",
    systemVoltage: 48,
    loads: [
      { power: 0.48, startTime: 0, endTime: 60 },
      { power: 2.4, startTime: 60, endTime: 120 },
      { power: 4.8, startTime: 120, endTime: 480 },
    ],
  },
  { id: "shape-l1", systemVoltage: 48, loads: [{ power: 2.4, startTime: 0, endTime: 1440 }] },
  {
    id: "governing-last",
    systemVoltage: 48,
    loads: [
      { power: 0.48, startTime: 0, endTime: 30 },
      { power: 9.6, startTime: 30, endTime: 600 },
    ],
  },
  {
    id: "governing-first",
    systemVoltage: 48,
    loads: [
      { power: 9.6, startTime: 0, endTime: 30 },
      { power: 0.48, startTime: 30, endTime: 600 },
    ],
  },
  {
    id: "both-disclosures",
    systemVoltage: 48,
    loads: [
      { power: 0.2, startTime: 0, endTime: 500 },
      { power: 0.6, startTime: 500, endTime: 540 },
    ],
  },
  {
    id: "increasing",
    systemVoltage: 48,
    loads: [
      { power: 0.48, startTime: 0, endTime: 30 },
      { power: 9.6, startTime: 30, endTime: 480 },
    ],
  },
  {
    id: "prd-row-1",
    systemVoltage: 48,
    loads: [
      { power: 2, startTime: 0, endTime: 480 },
      { power: 0.12, startTime: 480, endTime: 481 },
    ],
  },
  {
    id: "prd-row-2",
    systemVoltage: 115.2,
    loads: [
      { power: 2.304, startTime: 0, endTime: 480 },
      { power: 13.824, startTime: 480, endTime: 481 },
    ],
  },
  { id: "prd-row-3", systemVoltage: 48, loads: [{ power: 1.44, startTime: 0, endTime: 240 }] },
  { id: "prd-row-4", systemVoltage: 48, loads: [{ power: 4.8, startTime: 0, endTime: 30 }] },
  { id: "prd-row-5", systemVoltage: 48, loads: [{ power: 9.6, startTime: 0, endTime: 15 }] },
  {
    id: "prd-row-6",
    systemVoltage: 115.2,
    loads: [
      { power: 1.152, startTime: 0, endTime: 60 },
      { power: 34.56, startTime: 60, endTime: 61 },
    ],
  },
  {
    id: "prd-row-1-51v2",
    systemVoltage: 51.2,
    loads: [
      { power: 2, startTime: 0, endTime: 480 },
      { power: 0.12, startTime: 480, endTime: 481 },
    ],
  },
];

const PRD_SHAPE_IDS = new Set([
  "prd-row-1",
  "prd-row-2",
  "prd-row-3",
  "prd-row-4",
  "prd-row-5",
  "prd-row-6",
]);

function buildLoads(shape: ShapeSpec): LoadStep[] {
  return shape.loads.map((load, index) => ({
    id: index + 1,
    type: "dc",
    power: load.power,
    current: 0,
    startTime: load.startTime,
    endTime: load.endTime,
    duration: load.endTime - load.startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `${shape.id} load ${index + 1}`,
  }));
}

function headlineOf(result: IEEE485Result): FrozenHeadline {
  return {
    requiredCellCapacity: result.requiredCellCapacity,
    stringCapacity: result.stringCapacity,
    energyCapacity: result.energyCapacity,
    cellsInSeries: result.cellsInSeries,
    worstCaseKt: result.worstCaseKt,
    subHourFloorApplied: result.subHourFloorApplied,
    // Optional on the type, always emitted at runtime (the exact-key pins rely on it).
    longEndClampApplied: result.longEndClampApplied ?? false,
    warnings: result.warnings,
    complianceNotes: result.complianceNotes,
  };
}

/** The spec §5 Sprint 1 canonical hash: recursive key sort, arrays in order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function resultSha256(result: unknown): string {
  return createHash("sha256").update(canonical(result)).digest("hex");
}

function assertJsonSafe(value: unknown, path: string): void {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`non-finite number at ${path}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertJsonSafe(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      assertJsonSafe(child, `${path}.${key}`);
    }
  }
}

function buildEntries(): FrozenEntry[] {
  const entries: FrozenEntry[] = [];
  for (const shape of SHAPES) {
    const loads = buildLoads(shape);
    for (const batteryType of CHEMISTRIES) {
      for (const temperature of TEMPERATURES) {
        for (const designMargin of MARGINS) {
          const result = calculateIEEE485BatterySize(
            loads,
            batteryType,
            temperature,
            designMargin,
            shape.systemVoltage,
          );
          if (result === null) {
            throw new Error(`engine returned null for ${shape.id} (${batteryType}, ${temperature} °C)`);
          }
          assertJsonSafe(result, `${shape.id}-${batteryType}-t${temperature}C`);
          const roundTripped: unknown = JSON.parse(JSON.stringify(result));
          if (JSON.stringify(roundTripped) !== JSON.stringify(result)) {
            throw new Error(`result for ${shape.id} (${batteryType}) does not survive a JSON round trip`);
          }
          const isAnchor =
            PRD_SHAPE_IDS.has(shape.id) && temperature === 25 && designMargin === 1.15;
          entries.push({
            id: `${shape.id}-${batteryType}-t${temperature}C-m${designMargin.toFixed(2)}`,
            args: { loads, batteryType, temperature, designMargin, systemVoltage: shape.systemVoltage },
            headline: headlineOf(result),
            ...(isAnchor ? { result } : { resultSha256: resultSha256(result) }),
          });
        }
      }
    }
  }
  return entries;
}

/**
 * The one-off writer. Exported so the default suite can prove the flag guard.
 * Throws unless GENERATE_FROZEN_FIXTURE is exactly "1"; never reachable from
 * the default comparison path.
 */
export function writeFrozenFixture(): FrozenFixture {
  if (process.env.GENERATE_FROZEN_FIXTURE !== "1") {
    throw new Error('GENERATE_FROZEN_FIXTURE must be exactly "1" to write the frozen fixture');
  }
  const capturedFrom = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: process.cwd(),
    encoding: "utf8",
  }).trim();
  if (!/^[0-9a-f]{40}$/.test(capturedFrom)) {
    throw new Error(`git rev-parse HEAD did not return a 40-hex SHA: ${capturedFrom}`);
  }
  const fixture: FrozenFixture = {
    capturedFrom,
    methodVersionFreeze: "pre-L2",
    generatedBy:
      "GENERATE_FROZEN_FIXTURE=1 npx vitest run src/__tests__/calculations/ieee485-frozen-lead-acid.test.ts",
    shapes: SHAPES.map((shape) => ({
      id: shape.id,
      systemVoltage: shape.systemVoltage,
      loads: buildLoads(shape),
    })),
    entries: buildEntries(),
  };
  writeFileSync(FIXTURE_PATH, `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
  return fixture;
}

function readFixture(): FrozenFixture {
  return JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as FrozenFixture;
}

function readNicadFixture(): NicadBeforeAfter {
  return JSON.parse(readFileSync(NICAD_FIXTURE_PATH, "utf8")) as NicadBeforeAfter;
}

function readNicadTempFixture(): NicadTempFixture {
  return JSON.parse(
    readFileSync(NICAD_TEMP_FIXTURE_PATH, "utf8"),
  ) as NicadTempFixture;
}

/**
 * EBATT-946 Sprint 3 — the three measured datasheet cases. Fictional products
 * only (OD-53 g); each is replayed live so the `after` column is recorded from
 * an engine run, never hand-computed.
 */
interface NicadDatasheetSpec {
  id: string;
  systemVoltage: number;
  temperature: number;
  designMargin: number;
  endOfDischargeVoltage: number;
  ratedAh: number;
  rates: Record<string, Record<string, number>>;
  loads: ReadonlyArray<{ power: number; startTime: number; endTime: number }>;
}

const NICAD_DATASHEET_SPECS: readonly NicadDatasheetSpec[] = [
  {
    id: "nicd-ds-1v00-60min",
    systemVoltage: 48,
    temperature: 25,
    designMargin: 1.15,
    endOfDischargeVoltage: 1.0,
    ratedAh: 100,
    rates: { "1.0": { "60": 77.0, "180": 31.2, "300": 20.6 } },
    loads: [{ power: 0.5, startTime: 0, endTime: 60 }],
  },
  {
    id: "nicd-ds-1v10-derating",
    systemVoltage: 48,
    temperature: 25,
    designMargin: 1.15,
    endOfDischargeVoltage: 1.1,
    ratedAh: 100,
    rates: { "1.1": { "60": 70.0, "180": 30.0, "300": 19.0 } },
    loads: [{ power: 0.5, startTime: 0, endTime: 300 }],
  },
  {
    id: "nicd-ds-1v00-mixed",
    systemVoltage: 48,
    temperature: 25,
    designMargin: 1.15,
    endOfDischargeVoltage: 1.0,
    ratedAh: 100,
    rates: { "1.0": { "60": 75.0, "180": 32.0, "300": 21.0 } },
    loads: [
      { power: 0.2, startTime: 0, endTime: 60 },
      { power: 0.5, startTime: 60, endTime: 300 },
    ],
  },
];

function datasheetLoads(spec: NicadDatasheetSpec): LoadStep[] {
  return spec.loads.map((load, index) => ({
    id: index + 1,
    type: "dc",
    power: load.power,
    current: 0,
    startTime: load.startTime,
    endTime: load.endTime,
    duration: load.endTime - load.startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `${spec.id} load ${index + 1}`,
  }));
}

/** One live NiCd run, with or without the derived C.1 curve. */
function liveNicadRun(
  spec: NicadDatasheetSpec,
  curve?: DatasheetCurve,
  loads: LoadStep[] = datasheetLoads(spec),
): IEEE485Result {
  const live = calculateIEEE485BatterySize(
    loads,
    "nicad",
    spec.temperature,
    spec.designMargin,
    spec.systemVoltage,
    undefined,
    undefined,
    undefined,
    "no-model",
    curve,
  );
  if (live === null) throw new Error(`engine returned null for ${spec.id}`);
  return live;
}

/** Derive the stored/tested curve for one measured case, or throw. */
function datasheetCurveOf(spec: NicadDatasheetSpec) {
  const derived = deriveDatasheetCurve(
    "nicad",
    spec.rates,
    spec.endOfDischargeVoltage,
    spec.ratedAh,
  );
  if (!derived.ok) throw new Error(`${spec.id}: curve refused with ${derived.reason}: ${derived.detail}`);
  return derived.curve;
}

/**
 * The one-off NiCd before/after writer. Exported so the default suite can prove
 * the flag guard. Throws unless GENERATE_NICAD_TABLE is exactly "1"; the
 * default path never writes and never reads this table except to compare.
 */
export function writeNicadTable(): NicadBeforeAfter {
  if (process.env.GENERATE_NICAD_TABLE !== "1") {
    throw new Error('GENERATE_NICAD_TABLE must be exactly "1" to write the NiCd before/after table');
  }
  const capturedFrom = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: process.cwd(),
    encoding: "utf8",
  }).trim();
  if (!/^[0-9a-f]{40}$/.test(capturedFrom)) {
    throw new Error(`git rev-parse HEAD did not return a 40-hex SHA: ${capturedFrom}`);
  }
  // FX-2 pin: re-read the live corpus BEFORE writing. A no-product NiCd result
  // must still equal the `after` column this table already recorded (S3 adds no
  // curve to a no-product request); a move is a regression, never a refresh.
  const previous = readNicadFixture();
  const frozenEntries = readFixture().entries.filter(NICAD);
  const byId = new Map(frozenEntries.map((entry) => [entry.id, entry]));
  for (const row of previous.corpus) {
    const entry = byId.get(row.id);
    if (entry === undefined) throw new Error(`${row.id} is not in the frozen fixture`);
    const live = liveResult(entry);
    if (live === null) throw new Error(`engine returned null for ${row.id}`);
    const liveHeadline = headlineOf(live);
    if (JSON.stringify(liveHeadline) !== JSON.stringify(row.after)) {
      throw new Error(
        `${row.id} moved under S3: expected the stored no-curve headline, got a different one`,
      );
    }
  }
  const corpus = frozenEntries.map((entry) => {
    const live = liveResult(entry);
    if (live === null) throw new Error(`engine returned null for ${entry.id}`);
    return { id: entry.id, before: entry.headline, after: headlineOf(live) };
  });
  const datasheet = NICAD_DATASHEET_SPECS.map((spec) => ({
    ...spec,
    loads: datasheetLoads(spec),
    before: headlineOf(liveNicadRun(spec)),
    after: headlineOf(liveNicadRun(spec, datasheetCurveOf(spec))),
  }));
  const table: NicadBeforeAfter = {
    capturedFrom,
    methodBefore: "generic NiCd per-chemistry Kt table (source not recorded)",
    methodAfter:
      "generic NiCd per-chemistry Kt table for a no-product request; the product's Annex C C.1 curve where a product is selected (EBATT-946 Sprint 3)",
    corpus,
    datasheet,
  };
  writeFileSync(NICAD_FIXTURE_PATH, `${JSON.stringify(table, null, 2)}\n`, "utf8");
  return table;
}

const liveCache = new Map<string, IEEE485Result | null>();

function liveResult(entry: FrozenEntry): IEEE485Result | null {
  if (!liveCache.has(entry.id)) {
    liveCache.set(
      entry.id,
      calculateIEEE485BatterySize(
        entry.args.loads,
        entry.args.batteryType,
        entry.args.temperature,
        entry.args.designMargin,
        entry.args.systemVoltage,
      ),
    );
  }
  return liveCache.get(entry.id) ?? null;
}

describe.skipIf(!GENERATE)("freeze fixture generator (GENERATE_FROZEN_FIXTURE=1)", () => {
  it("writes the 450-entry pre-L2 fixture once", () => {
    const fixture = writeFrozenFixture();
    expect(fixture.capturedFrom).toMatch(/^[0-9a-f]{40}$/);
    expect(fixture.methodVersionFreeze).toBe("pre-L2");
    expect(fixture.shapes).toHaveLength(25);
    expect(fixture.entries).toHaveLength(450);
  }, 120_000);
});

describe.skipIf(!GENERATE_NICAD)("NiCd before/after table generator (GENERATE_NICAD_TABLE=1)", () => {
  it("writes the 150-row corpus and the three S3 datasheet cases once", () => {
    const table = writeNicadTable();
    expect(table.capturedFrom).toMatch(/^[0-9a-f]{40}$/);
    expect(table.corpus).toHaveLength(150);
    expect(table.datasheet).toHaveLength(3);
    for (const row of table.corpus) expect(row.before).toEqual(row.after);
  }, 120_000);
});

describe.skipIf(GENERATE || GENERATE_NICAD)("frozen lead-acid/NiCd corpus (pre-L2)", () => {
  it("has the frozen structure, ids, non-lithium matrix and the 300/150 split", () => {
    expect(GENERATE).toBe(false);
    const fixture = readFixture();
    expect(fixture.capturedFrom).toMatch(/^[0-9a-f]{40}$/);
    expect(fixture.methodVersionFreeze).toBe("pre-L2");
    expect(fixture.shapes).toHaveLength(25);
    expect(new Set(fixture.shapes.map((shape) => shape.id)).size).toBe(25);
    expect(fixture.entries).toHaveLength(450);
    expect(new Set(fixture.entries.map((entry) => entry.id)).size).toBe(450);
    expect(fixture.entries.filter(LEAD_ACID)).toHaveLength(300);
    expect(fixture.entries.filter(NICAD)).toHaveLength(150);
    for (const entry of fixture.entries) {
      expect(entry.args.batteryType).not.toBe("lithium");
      expect(Object.keys(entry.headline).sort()).toEqual([...HEADLINE_FIELDS].sort());
    }
  });

  it("keeps the 12 lead-acid anchor results byte-identical", () => {
    const anchors = readFixture().entries.filter(
      (entry): entry is FrozenEntry & { result: IEEE485Result } =>
        entry.result !== undefined && LEAD_ACID(entry),
    );
    expect(anchors).toHaveLength(12);
    for (const entry of anchors) {
      const live = liveResult(entry);
      expect(live, `${entry.id} returned null`).not.toBeNull();
      expect(live).toEqual(entry.result);
    }
  }, 120_000);

  it("keeps the 288 lead-acid canonical result hashes byte-identical", () => {
    const hashed = readFixture().entries.filter(
      (entry) => entry.result === undefined && LEAD_ACID(entry),
    );
    expect(hashed).toHaveLength(288);
    for (const entry of hashed) {
      expect(entry.resultSha256, `${entry.id} has no 64-hex hash`).toMatch(/^[0-9a-f]{64}$/);
      const live = liveResult(entry);
      expect(live, `${entry.id} returned null`).not.toBeNull();
      expect(resultSha256(live)).toBe(entry.resultSha256);
    }
  }, 120_000);

  it("keeps every lead-acid headline scalar equal to the live result", () => {
    for (const entry of readFixture().entries.filter(LEAD_ACID)) {
      const live = liveResult(entry);
      expect(live, `${entry.id} returned null`).not.toBeNull();
      for (const field of HEADLINE_FIELDS) {
        expect(live![field], `${entry.id} ${field}`).toEqual(entry.headline[field]);
      }
    }
  }, 120_000);

  it("keeps the NiCd evidence table equal to the frozen and post-change headlines", () => {
    // EBATT-964 Sprint 5: the NiCd answer moves here (FX-2), so the old
    // before==after pin cannot stand. The new fixture records the frozen
    // headline, the pre-change Kt headline (unchanged) and the live post-change
    // headline; this replays all three for every one of the 150 rows.
    const frozen = readFixture().entries.filter(NICAD);
    const byId = new Map(frozen.map((entry) => [entry.id, entry]));
    const table = readNicadTempFixture();
    expect(table.corpus).toHaveLength(150);
    for (const row of table.corpus) {
      const entry = byId.get(row.id);
      expect(entry, `${row.id} is not in the frozen fixture`).toBeDefined();
      expect(row.frozen, `${row.id} frozen`).toEqual(entry!.headline);
      // The capacity rating factor did not drift: the pre-change headline is the
      // frozen headline.
      expect(row.afterKt, `${row.id} afterKt`).toEqual(row.frozen);
      const live = liveResult(entry!);
      expect(live, `${entry!.id} returned null`).not.toBeNull();
      expect(headlineOf(live!), `${row.id} afterTemp`).toEqual(row.afterTemp);
      expect(live!.worstCaseKt, `${row.id} worstCaseKt`).toBe(
        row.frozen.worstCaseKt,
      );
    }
  }, 120_000);

  it("keeps the three S3 datasheet cases equal to live no-curve and with-curve results", () => {
    const table = readNicadFixture();
    expect(table.datasheet).toHaveLength(3);
    expect(new Set(table.datasheet.map((row) => row.id)).size).toBe(3);
    let moved = 0;
    for (const row of table.datasheet) {
      const spec: NicadDatasheetSpec = {
        id: row.id,
        systemVoltage: row.systemVoltage,
        temperature: row.temperature,
        designMargin: row.designMargin,
        endOfDischargeVoltage: row.endOfDischargeVoltage,
        ratedAh: row.ratedAh,
        rates: row.rates,
        loads: row.loads.map((load) => ({
          power: load.power,
          startTime: load.startTime,
          endTime: load.endTime,
        })),
      };
      // EBATT-964 Sprint 5: only the notes and `refTempC` move at 25 °C, so the
      // three EBATT-946 cases are asserted on the sizing fields they exist to
      // freeze. The recorded note arrays are history and are not compared.
      const SIZING_FIELDS = [
        "requiredCellCapacity",
        "stringCapacity",
        "energyCapacity",
        "cellsInSeries",
        "worstCaseKt",
      ] as const;
      const withoutCurve = liveNicadRun(spec, undefined, row.loads);
      const beforeLive = headlineOf(withoutCurve);
      for (const field of SIZING_FIELDS) {
        expect(beforeLive[field], `${row.id} before ${field}`).toEqual(
          row.before[field],
        );
      }
      const withCurve = liveNicadRun(spec, datasheetCurveOf(spec), row.loads);
      const afterLive = headlineOf(withCurve);
      for (const field of SIZING_FIELDS) {
        expect(afterLive[field], `${row.id} after ${field}`).toEqual(
          row.after[field],
        );
      }
      const sizingKey = (h: FrozenHeadline) =>
        JSON.stringify(SIZING_FIELDS.map((field) => h[field]));
      if (sizingKey(row.before) !== sizingKey(row.after)) moved += 1;
    }
    expect(moved, "at least one datasheet case must move under the C.1 curve").toBeGreaterThan(0);
  }, 120_000);

  it("writeFrozenFixture throws with the flag unset and leaves the fixture untouched", () => {
    const before = readFileSync(FIXTURE_PATH);
    vi.stubEnv("GENERATE_FROZEN_FIXTURE", "");
    try {
      expect(() => writeFrozenFixture()).toThrow(/must be exactly/);
    } finally {
      vi.unstubAllEnvs();
    }
    const after = readFileSync(FIXTURE_PATH);
    expect(after.equals(before)).toBe(true);
  });

  it("writeNicadTable throws with the flag unset and leaves the table untouched", () => {
    const before = readFileSync(NICAD_FIXTURE_PATH);
    vi.stubEnv("GENERATE_NICAD_TABLE", "");
    try {
      expect(() => writeNicadTable()).toThrow(/must be exactly/);
    } finally {
      vi.unstubAllEnvs();
    }
    const after = readFileSync(NICAD_FIXTURE_PATH);
    expect(after.equals(before)).toBe(true);
  });
});
