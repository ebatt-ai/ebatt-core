#!/usr/bin/env node
/**
 * EBATT-978 Sprint 2 — generates `docs/ops/everexceed-ingest/VRLA-SIZING-IMPACT.md`.
 *
 * Before side: the replaced-rows CSV (production on 2026-12-12). After side: the correction CSV.
 * Both run through the shipped engine at 1.75 V/cell on one constant 100 A DC load at 48 V,
 * 25 °C and design margin 1.0. The engine, the class envelope and migration 0134 are unchanged
 * (OD-5). The CLI calls `stubServerOnly()` before the dynamic imports; tests import the builder
 * under `vi.mock("server-only", () => ({}))`. Never hand-edit the generated document.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv } from "../src/lib/import-export/csv-parser";
import { stubServerOnly } from "./lib/ebatt-552-legs";
import { capacityFractions, type Series } from "./audit/EBATT-420-capacity-fraction";
import { resolveConstructionClass } from "../src/lib/calculations/shared/class-resolution";
import type { ConstructionClass } from "../src/lib/calculations/shared/construction-class";
import type { DischargeRateMap } from "../src/lib/batteries/schemas";
import type { LoadStep } from "../src/lib/calculations/shared/types";
export const COMPARISON_EODV_VPC = 1.75;
export const FIXED_LOAD_CURRENT_A = 100;
export const SYSTEM_VOLTAGE_V = 48;
export const TEMPERATURE_C = 25;
export const DESIGN_MARGIN = 1.0;
export const DUTY_CYCLES = [{ id: "8h", minutes: 480 }, { id: "1h", minutes: 60 }] as const;
export const IMPACT_DOC_PATH = "docs/ops/everexceed-ingest/VRLA-SIZING-IMPACT.md";
export const CORRECTION_CSV = "docs/ops/everexceed-ingest/vrla-correction-discharge.csv";
export const REPLACED_CSV = "docs/ops/everexceed-ingest/vrla-replaced-rows-2026-12-12.csv";
const FAMILY_ORDER = ["Standard", "Modular", "Modular MAX", "OPzV", "Front Access"] as const;
const REQUIRED_HEADERS = ["model_name", "end_voltage_vpc", "duration_minutes", "amps"];
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const T = `| Duration (min) | Corrected median | Envelope bound | Envelope basis | Direction |`;
type Row = Record<string, string>;
type Family = (typeof FAMILY_ORDER)[number];
type Cell = { requiredAh: number; selectedAh: number; kind: string };
type Entry = { model: string; cls: ConstructionClass; family: Family;
  duties: { duty: string; before: Cell; after: Cell }[] };
const FAMILY_BY_CLASS: Record<ConstructionClass, Family | undefined> = {
  ST: "Standard", MR2: "Modular", "MR2-MAX": "Modular MAX", OPzV: "OPzV", T12V: "Front Access",
  OPzS: undefined };
export function familyOf(cls: ConstructionClass): Family {
  const family = FAMILY_BY_CLASS[cls];
  if (family === undefined) throw new Error(`No sizing-impact family for construction class ${cls}`);
  return family;
}
function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const fmt = (x: number, digits: number): string => x.toFixed(digits);
function readCsv(rel: string): Row[] {
  const parsed = parseCsv(readFileSync(join(REPO_ROOT, rel), "utf8"));
  const missing = REQUIRED_HEADERS.filter((h) => !parsed.headers.includes(h));
  if (missing.length > 0) throw new Error(`${rel} is missing headers: ${missing.join(", ")}`);
  return parsed.rows;
}
function byModel(rows: Row[]): Map<string, Row[]> {
  const map = new Map<string, Row[]>();
  for (const row of rows) map.set(row.model_name, [...(map.get(row.model_name) ?? []), row]);
  return map;
}
/** The 1.75 V/cell group for one model; throws on a non-numeric field rather than emitting NaN. */
function ratesAt175(rows: Row[]): Record<string, number> {
  const group: Record<string, number> = {};
  for (const row of rows) {
    const [v, t, a] = ["end_voltage_vpc", "duration_minutes", "amps"].map((k) => Number(row[k]));
    if (![v, t, a].every(Number.isFinite)) throw new Error(`Non-numeric row: ${JSON.stringify(row)}`);
    if (v === COMPARISON_EODV_VPC) group[String(t)] = a;
  }
  return group;
}
function makeLoad(minutes: number): LoadStep {
  const power = (FIXED_LOAD_CURRENT_A * SYSTEM_VOLTAGE_V) / 1000;
  return { id: 1, type: "dc", power, current: FIXED_LOAD_CURRENT_A, startTime: 0,
    endTime: minutes, duration: minutes, powerFactor: 1, inverterEfficiency: 1,
    description: "constant 100 A DC" };
}
function toSeries(model: string, rows: Row[]): Series {
  const point = (r: Row) => ({ id: 0, tenant_id: "ebatt", model_name: model, chemistry: "VRLA",
    nominal_capacity_ah: 0, end_voltage_vpc: COMPARISON_EODV_VPC,
    duration_minutes: Number(r.duration_minutes), amps: Number(r.amps), implied_ah: 0 });
  return { key: `${model}|${COMPARISON_EODV_VPC}`, modelName: model,
    endVoltageVpc: COMPARISON_EODV_VPC,
    rows: rows.filter((r) => Number(r.end_voltage_vpc) === COMPARISON_EODV_VPC).map(point) };
}
const labelOf = (kind: string): string => kind === "datasheet" ? "datasheet 1.75 V"
  : kind === "no stored rows" ? "no stored rows; envelope governs"
  : `no curve (${kind}); envelope governs`;
const names = (entries: Entry[], side: "before" | "after", kind: string): string =>
  entries.filter((e) => e.duties[0][side].kind === kind).map((e) => `\`${e.model}\``)
    .join(", ") || "none";
export async function buildImpactMarkdown(): Promise<string> {
  const { calculateIEEE485BatterySize } =
    await import("../src/lib/calculations/server/engine-ieee485");
  const { deriveDatasheetCurve } =
    await import("../src/lib/calculations/server/tables/kt-datasheet-derive");
  const { CLASS_ENVELOPE, ENVELOPE_GRID } =
    await import("../src/lib/calculations/server/tables/kt-class-envelope");
  const correction = readCsv(CORRECTION_CSV);
  const replaced = readCsv(REPLACED_CSV);
  const correctionByModel = byModel(correction);
  const replacedByModel = byModel(replaced);
  const models = [...new Set(correction.map((r) => r.model_name))].sort();
  const runSide = (model: string, rows: Row[], cls: ConstructionClass, minutes: number): Cell => {
    const group = ratesAt175(rows);
    const rates: DischargeRateMap =
      Object.keys(group).length > 0 ? { [String(COMPARISON_EODV_VPC)]: group } : {};
    const derived = deriveDatasheetCurve("vrla", rates, COMPARISON_EODV_VPC);
    const kind = rows.length === 0 ? "no stored rows" : derived.ok ? "datasheet" : derived.reason;
    const r = calculateIEEE485BatterySize([makeLoad(minutes)], "vrla", TEMPERATURE_C,
      DESIGN_MARGIN, SYSTEM_VOLTAGE_V, undefined, undefined, cls, "inferred",
      derived.ok ? derived.curve : undefined);
    if (r === null) throw new Error(`Engine returned null for ${model} at ${minutes} min`);
    return { requiredAh: r.uncorrectedCellSize, selectedAh: r.requiredCellCapacity, kind };
  };
  const entries: Entry[] = models.map((model) => {
    const { cls } = resolveConstructionClass(model);
    if (cls === "unknown") throw new Error(`No construction class for ${model}`);
    return { model, cls, family: familyOf(cls), duties: DUTY_CYCLES.map((c) => ({
      duty: c.id, before: runSide(model, replacedByModel.get(model) ?? [], cls, c.minutes),
      after: runSide(model, correctionByModel.get(model) ?? [], cls, c.minutes) })) };
  }).sort((a, b) => FAMILY_ORDER.indexOf(a.family) - FAMILY_ORDER.indexOf(b.family)
    || (a.model < b.model ? -1 : a.model > b.model ? 1 : 0));
  const table: string[] = [];
  const changes: string[] = [];
  for (const e of entries) for (const d of e.duties) {
    table.push(`| ${e.model} | ${e.family} | ${d.duty} | ${fmt(d.before.requiredAh, 1)} | ` +
      `${d.before.selectedAh} | ${fmt(d.after.requiredAh, 1)} | ${d.after.selectedAh} | ` +
      `${labelOf(d.before.kind)} | ${labelOf(d.after.kind)} |`);
    if (d.before.selectedAh !== d.after.selectedAh) changes.push(
      `- \`${e.model}\` (${e.family}), ${d.duty}: ${d.before.selectedAh} → ${d.after.selectedAh} Ah`);
  }
  const byFamily = new Map<Family, Map<number, number>[]>();
  for (const e of entries) {
    const f = capacityFractions(toSeries(e.model, correctionByModel.get(e.model) ?? []));
    if (f !== null) byFamily.set(e.family, [...(byFamily.get(e.family) ?? []), f]);
  }
  const families: string[] = [];
  for (const family of FAMILY_ORDER) {
    const cls = entries.find((e) => e.family === family)!.cls;
    const rows = ENVELOPE_GRID.map((duration) => {
      const values = (byFamily.get(family) ?? []).map((f) => f.get(duration))
        .filter((v): v is number => v !== undefined);
      const med = values.length > 0 ? median(values) : null;
      const point = CLASS_ENVELOPE.find((p) => p.cls === cls && p.durationMinutes === duration);
      const dir = med === null ? "no corrected data" : point === undefined ? "no published bound"
        : Number(fmt(med, 4)) > point.bound ? "above"
        : Number(fmt(med, 4)) < point.bound ? "below" : "equal";
      return `| ${duration} | ${med === null ? "no corrected data" : fmt(med, 4)} | ` +
        `${point === undefined ? "no published bound" : fmt(point.bound, 4)} | ` +
        `${point === undefined ? "—" : point.basis} | ${dir} |`;
    });
    families.push(`### ${family}`, "", T, "| --- | --- | --- | --- | --- |", ...rows, "");
  }
  return [
    "# EverExceed lead-acid sizing impact — before and after the 2026-12 correction", "",
    `Sources: \`${REPLACED_CSV}\` (before, production on 2026-12-12) and ` +
      `\`${CORRECTION_CSV}\` (after). \`ST-1218\` is delete-only and excluded from the comparison.`,
    "",
    "Fixed inputs: 1.75 V/cell, a constant 100 A DC load, a 48 V system, 25 °C, design margin " +
      "1.0 and default aging. OD-5 leaves the engine, the class envelope and migration 0134 unchanged.",
    "", "## Method", "",
    "The before source is the replaced-rows CSV (production on 2026-12-12); the after source is " +
      "the correction CSV. Each side's curve is derived with `deriveDatasheetCurve(\"vrla\", rows, " +
      "1.75)`; a refused derivation is named with its reason and the engine's class envelope " +
      "governs. `uncorrectedCellSize` is reported as required Ah and `requiredCellCapacity` as " +
      "selected size (ceiled).",
    "", "## Before/after sizing", "",
    "| Model | Family | Duty | Before required Ah | Before selected Ah | After required Ah | " +
      "After selected Ah | Before basis | After basis |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |", ...table,
    "", "## Batteries whose selected size changes", "",
    ...(changes.length > 0 ? changes : ["None."]),
    "", "## Per-family corrected capacity median vs the pinned envelope", "",
    "Medians use every corrected series at 1.75 V, including the three series the classifier " +
      "refuses as `series-not-measured`: the corrected data is the production truth. OD-5 leaves " +
      "the engine and the class envelope unchanged.",
    "", ...families, "## Labels and exclusions", "",
    `- Correction-only models (no stored rows): ${names(entries, "before", "no stored rows")}.`,
    `- Before-side models with no 1.75 V block (\`no-matching-eodv-group\`): ` +
      `${names(entries, "before", "no-matching-eodv-group")}.`,
    `- Before-side series the classifier refuses (\`series-not-measured\`): ` +
      `${names(entries, "before", "series-not-measured")}.`,
    `- After-side series the classifier refuses (\`series-not-measured\`): ` +
      `${names(entries, "after", "series-not-measured")}.`,
    "- `ST-1218` is delete-only: its six production rows are deleted and the battery row stays.",
    "- The engine and class envelope are unchanged (OD-5).", "",
  ].join("\n");
}
async function main(): Promise<void> {
  stubServerOnly();
  const document = await buildImpactMarkdown();
  writeFileSync(join(REPO_ROOT, IMPACT_DOC_PATH), document, "utf8");
  console.log(`Wrote ${IMPACT_DOC_PATH} (${document.length} bytes).`);
}
const invoked = process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) void main();
