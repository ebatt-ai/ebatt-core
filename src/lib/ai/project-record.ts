/**
 * EBATT-542 (#1137): the values an open project already holds, read once from its
 * saved record. Pure. The chat preamble renders it at every stage
 * (system-prompts.ts → buildProjectContextAwarePrompt). The project-lane tool
 * wrappers (tools/project-held-inputs.ts, EBATT-542 Sprint 3) read the same
 * record, so what the Assistant is told and what its tools use are the same values.
 */
import type {
  LoadProfile,
  ProjectContext,
  RequirementField,
  RequirementSource,
  SelectedBattery,
  TemperatureRange,
} from "@/lib/project-context/types";
import { REQUIREMENT_FIELDS, requirementValue } from "@/lib/project-context/requirement-fields";
import { dcSystemLine, readDcSystem, type DcSystemHeld } from "@/lib/ai/project-record-dc-system";
import type { DocumentedDutyCycle } from "@/lib/project-documents/documented-loads";

/** The saved IEEE 485 result as selection, quotes and the preamble read it. */
export interface Ieee485Held {
  requiredCellCapacityAh: number;
  cellsInSeries: number | null;
  designMargin: number | null;
  agingFactor: number | null;
  temperatureFactor: number | null;
}

/** The saved H2 venting result (HydrogenVentingResult, calculations/shared/types.ts:202-213). */
export interface H2VentHeld {
  hydrogenProductionM3h: number;
  ventilationFlowM3h: number | null;
  airChangesPerHour: number | null;
}

export interface ProjectRecord {
  projectId: string;
  /** Held requirement values only; null, [] and a step-less load profile are omitted. */
  values: Partial<Record<RequirementField, unknown>>;
  /** Current provenance per held field (hydrate() already dropped stale entries). */
  sources: Partial<Record<RequirementField, RequirementSource>>;
  ieee485: Ieee485Held | null;
  h2Vent: H2VentHeld | null;
  selectedBattery: SelectedBattery | null;
  room: { lengthM: number; widthM: number; heightM: number } | null;
  altitudeM: number | null;
  /** Optional so record literals built before EBATT-678 still type-check. */
  dcSystem?: DcSystemHeld | null;
  /** EBATT-962 Sprint 5: the loads the project's filed documents state (read-time projection). */
  documentedLoads?: DocumentedDutyCycle | null;
}

export type HeldKey = RequirementField | "ieee485" | "h2Vent" | "selectedBattery" | "room" | "altitudeM" | "dcSystem";

/** ProjectContext keys the record renders; the stage-filtered preamble list skips them. */
export const RECORD_FIELDS: ReadonlySet<keyof ProjectContext> = new Set<keyof ProjectContext>([
  "application", "systemVoltageV", "loadProfile", "backupTimeMinutes", "temperatureRangeC",
  "redundancy", "standards", "chemistryPreference", "ieee485Result", "h2VentResult",
  "selectedBattery", "roomDimensions", "dcSystemResult",
]);

/** The value when it is a finite number, else null. */
export function finiteNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function asObject(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Null, an empty list and a step-less load profile hold nothing. */
function isHeld(v: unknown): boolean {
  if (v == null) return false;
  if (Array.isArray(v)) return v.length > 0;
  const steps = asObject(v).steps;
  return !Array.isArray(steps) || steps.length > 0;
}

/** Read every value the project holds, with its current source, from a hydrated record. */
export function buildProjectRecord(pc: ProjectContext): ProjectRecord {
  const values: ProjectRecord["values"] = {};
  const sources: ProjectRecord["sources"] = {};
  for (const field of REQUIREMENT_FIELDS) {
    const value = requirementValue(pc, field);
    if (!isHeld(value)) continue;
    values[field] = value;
    const source = pc.requirementsProvenance?.[field]?.source;
    if (source) sources[field] = source;
  }
  const ieee = asObject(pc.ieee485Result);
  // Same key order as hydrateBatterySearchFromProject (calculator-hydrate.ts:442-445).
  const required = finiteNumber(ieee.requiredAh) ?? finiteNumber(ieee.requiredCellCapacity);
  const h2 = asObject(pc.h2VentResult);
  const production = finiteNumber(h2.hydrogenProduction);
  const room = pc.roomDimensions;
  const battery = pc.selectedBattery;
  return {
    projectId: pc.id,
    values,
    sources,
    ieee485: required != null && required > 0
      ? {
          requiredCellCapacityAh: required,
          cellsInSeries: finiteNumber(ieee.cellsInSeries),
          designMargin: finiteNumber(ieee.designMargin),
          agingFactor: finiteNumber(ieee.agingFactor),
          temperatureFactor: finiteNumber(ieee.temperatureFactor),
        }
      : null,
    h2Vent: production != null && production > 0
      ? {
          hydrogenProductionM3h: production,
          ventilationFlowM3h: finiteNumber(h2.ventilationFlow),
          airChangesPerHour: finiteNumber(h2.airChangesPerHour),
        }
      : null,
    selectedBattery: battery?.batteryId || battery?.userBatteryId ? battery : null,
    room: room?.lengthM != null && room.widthM != null && room.heightM != null
      ? { lengthM: room.lengthM, widthM: room.widthM, heightM: room.heightM }
      : null,
    altitudeM: finiteNumber(pc.location?.altitudeM),
    dcSystem: readDcSystem(pc.dcSystemResult),
  };
}

/** Beyond this many steps the preamble says how many more the project holds. */
const MAX_RENDERED_LOAD_STEPS = 24;

const ieee485Calculator = (projectId: string): string =>
  `/tools/ieee-485-battery-sizing?projectId=${projectId}`;

const LABELS: Record<HeldKey, string> = {
  application: "Application",
  systemVoltageV: "System voltage",
  backupTimeMinutes: "Backup time",
  temperatureRangeC: "Site temperature range",
  chemistryPreference: "Chemistry",
  loadProfile: "Load profile",
  standards: "Standards",
  redundancy: "Redundancy",
  agingFactor: "Aging factor",
  endOfDischargeVpc: "End-of-discharge voltage",
  designMarginFactor: "Design margin",
  designLifeYears: "Design life",
  sizingTemperatureC: "Sizing temperature basis",
  ieee485: "IEEE 485 result (saved)",
  h2Vent: "H2 venting result (saved)",
  selectedBattery: "Selected battery",
  room: "Battery room",
  altitudeM: "Site altitude",
  dcSystem: "DC system (saved)",
};

const UNITS: Partial<Record<RequirementField, string>> = {
  systemVoltageV: " V DC",
  backupTimeMinutes: " min",
  endOfDischargeVpc: " V/cell",
  designLifeYears: " years",
  sizingTemperatureC: " °C",
};

const HELD_KEYS: readonly HeldKey[] = [...REQUIREMENT_FIELDS, "ieee485", "h2Vent", "selectedBattery", "room", "altitudeM", "dcSystem"];

const part = (prefix: string, v: number | null, suffix = ""): string => (v == null ? "" : `${prefix}${v}${suffix}`);

function loadSteps(p: LoadProfile): string | null {
  // EBATT-542: the renderer is total — route.ts:298 swallows a throw and drops the whole preamble.
  const steps = Array.isArray(p?.steps) ? p.steps : [];
  if (steps.length === 0) return null;
  const shown = steps.slice(0, MAX_RENDERED_LOAD_STEPS)
    .map((s) => `${s.durationMinutes} min at ${s.loadKw} kW (${s.label})`);
  const more = steps.length - shown.length;
  return shown.join("; ") + (more > 0 ? `; +${more} more steps on the project` : "");
}

function batteryLine(b: SelectedBattery): string {
  const s = b.snapshot;
  const what = s
    ? `${s.manufacturer} ${s.model} (${s.chemistry}, ${s.blockVoltageV} V, ${s.capacityAh} Ah per unit)`
    : `catalog battery ${b.batteryId ?? b.userBatteryId}`;
  return b.seriesGroups && b.parallelGroups
    ? `${what}, ${b.seriesGroups} in series × ${b.parallelGroups} parallel strings = ${b.quantity ?? b.seriesGroups * b.parallelGroups} units`
    : what;
}

function requirementDisplay(field: RequirementField, v: unknown): string | null {
  if (v === undefined) return null;
  if (field === "temperatureRangeC") {
    // EBATT-542: the renderer is total — route.ts:298 swallows a throw and drops the whole preamble.
    const t = v as Partial<TemperatureRange> | null;
    const min = finiteNumber(t?.min);
    const max = finiteNumber(t?.max);
    return min == null || max == null ? null : `${min}–${max} °C`;
  }
  if (field === "loadProfile") return loadSteps(v as LoadProfile);
  if (Array.isArray(v)) return v.join(", ");
  return `${String(v)}${UNITS[field] ?? ""}`;
}

/** The display for one held key, or null when the project does not hold it. */
export function heldDisplay(r: ProjectRecord, key: HeldKey): string | null {
  switch (key) {
    case "ieee485":
      return r.ieee485
        ? `${r.ieee485.requiredCellCapacityAh} Ah required per string${part(", ", r.ieee485.cellsInSeries, " cells in series")}` +
          `${part(", design margin ", r.ieee485.designMargin)}${part(", aging factor ", r.ieee485.agingFactor)}` +
          `${part(", temperature factor ", r.ieee485.temperatureFactor)}. Re-size with changed inputs in ${ieee485Calculator(r.projectId)}`
        : null;
    case "h2Vent":
      return r.h2Vent
        ? `hydrogen ${r.h2Vent.hydrogenProductionM3h} m³/h${part(", ventilation flow ", r.h2Vent.ventilationFlowM3h, " m³/h")}` +
          `${part(", ", r.h2Vent.airChangesPerHour, " air changes/h")}`
        : null;
    case "selectedBattery":
      return r.selectedBattery ? batteryLine(r.selectedBattery) : null;
    case "room":
      return r.room ? `${r.room.lengthM} × ${r.room.widthM} × ${r.room.heightM} m (L × W × H)` : null;
    case "altitudeM":
      return r.altitudeM == null ? null : `${r.altitudeM} m`;
    case "dcSystem":
      return r.dcSystem ? dcSystemLine(r.dcSystem) : null;
    default:
      return requirementDisplay(key, r.values[key]);
  }
}

/** One `- Label: value [source: …]` line per held key, in REQUIREMENT_FIELDS order then results. */
export function renderProjectRecord(r: ProjectRecord): string[] {
  const lines: string[] = [];
  for (const key of HELD_KEYS) {
    const shown = heldDisplay(r, key);
    if (shown == null) continue;
    const source = (r.sources as Partial<Record<HeldKey, RequirementSource>>)[key];
    lines.push(`- ${LABELS[key]}: ${shown}${source ? ` [source: ${source}]` : ""}`);
  }
  if (!r.ieee485 && heldDisplay(r, "loadProfile") != null) {
    lines.push(`- IEEE 485 result: not filed. ${ieee485Calculator(r.projectId)} sizes from every load step above.`);
  }
  return lines;
}

/** The record's label for a held key; an unknown key (a result stored by another build) is returned as-is. */
export function heldLabel(key: string): string {
  // Own-property check: stored history is untrusted, and "constructor" must not resolve to Object.prototype.
  return Object.prototype.hasOwnProperty.call(LABELS, key) ? LABELS[key as HeldKey] : key;
}

/**
 * The display renderProjectRecord wrote for `key`, without its ` [source: …]` tag, or null
 * when `lines` has no line for it (a value saved as null is not rendered). The inverse of
 * the line format above, kept beside it so the two change together.
 */
export function recordLineValue(lines: readonly string[], key: string): string | null {
  const prefix = `- ${heldLabel(key)}: `;
  const line = lines.find((l) => l.startsWith(prefix));
  return line == null ? null : line.slice(prefix.length).replace(/ \[source: [^\]]*\]$/, "");
}
