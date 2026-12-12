/**
 * `missing = contract(method, chemistry) - record` (EBATT-923, item W1_1).
 *
 * Pure: no I/O, no clock, no model. The record is the same held-values view the chat
 * tools use (`buildProjectRecord`), so readiness and the tools cannot disagree. A
 * defaultable entry with no value is reported with its default and source; it is
 * never written to the record and never silently used.
 */
import { buildProjectRecord, finiteNumber } from "@/lib/ai/project-record";
import type { IEEE485BatteryType } from "@/lib/calculations/shared/types";
import type { ProjectContext, RequirementField } from "@/lib/project-context/types";
import { LFP1_CONTRACT } from "./contracts/lfp1";
import { SELECTION_CONTRACT } from "./contracts/selection";
import { CHEMISTRY_ENTRY, IEEE485_CONTRACT } from "./contracts/sizing";
import type {
  ContractContext,
  ContractEntry,
  InputContract,
  MissingEntry,
  ReadinessResult,
  RecordPath,
} from "./types";

/** The record view the subtraction reads. W2-1 swaps the producer, not the shape. */
export interface ReadinessRecord {
  values: Partial<Record<RequirementField, unknown>>;
  ieee485RequiredAh: number | null;
}

export function readinessRecord(project: ProjectContext): ReadinessRecord {
  const record = buildProjectRecord(project);
  return {
    values: record.values,
    ieee485RequiredAh: record.ieee485?.requiredCellCapacityAh ?? null,
  };
}

/**
 * Record chemistry -> method and IEEE 485 type. Accepts the catalogue spellings the
 * calculator hydration writes (VRLA, VLA, NiCd, LiFePO4) and the calculator's own
 * lower-case types, plus the aliases the Assistant already meets in free text.
 * Unknown text returns null rather than guessing a method.
 */
const CHEMISTRY_BY_NAME: Readonly<Record<string, IEEE485BatteryType>> = {
  vrla: "vrla",
  agm: "vrla",
  gel: "vrla",
  "sealed lead acid": "vrla",
  "sealed lead-acid": "vrla",
  "valve regulated": "vrla",
  "valve-regulated": "vrla",
  vla: "vla",
  flooded: "vla",
  "vented lead acid": "vla",
  "vented lead-acid": "vla",
  nicd: "nicad",
  "ni-cd": "nicad",
  nicad: "nicad",
  "nickel cadmium": "nicad",
  "nickel-cadmium": "nicad",
  lifepo4: "lithium",
  lfp: "lithium",
  lithium: "lithium",
  "li-ion": "lithium",
  liion: "lithium",
  "lithium iron phosphate": "lithium",
};

export interface ChemistryResolution {
  readonly method: "ieee485" | "lfp1";
  readonly batteryType: IEEE485BatteryType;
}

export function resolveChemistry(raw: string | null | undefined): ChemistryResolution | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ");
  // Own-property check: the preference is stored, untrusted text, and "constructor"
  // must not resolve to an inherited Object.prototype member.
  if (!Object.prototype.hasOwnProperty.call(CHEMISTRY_BY_NAME, key)) return null;
  const batteryType = CHEMISTRY_BY_NAME[key];
  if (!batteryType) return null;
  return { method: batteryType === "lithium" ? "lfp1" : "ieee485", batteryType };
}

function isTemperatureRange(value: unknown): value is { min: number; max: number } {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { min?: unknown }).min === "number" &&
    typeof (value as { max?: unknown }).max === "number"
  );
}

export function valueAtPath(record: ReadinessRecord, path: RecordPath): unknown {
  if (path.field === "ieee485") return record.ieee485RequiredAh;
  const value = record.values[path.field];
  return "pick" in path && path.pick && isTemperatureRange(value) ? value[path.pick] : value;
}

/** Null, blank text, an empty list and an empty object hold nothing. */
export function isPresent(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value as object).length > 0;
  return true;
}

function satisfied(entry: ContractEntry, record: ReadinessRecord): boolean {
  return entry.recordPaths.some((path) => isPresent(valueAtPath(record, path)));
}

export function computeMissing(
  contract: InputContract,
  record: ReadinessRecord,
  ctx: ContractContext,
): MissingEntry[] {
  return contract.entries
    .filter((entry) => entry.kind !== "optional" && !satisfied(entry, record))
    .map((entry) =>
      entry.kind === "defaultable"
        ? {
            key: entry.key,
            unit: entry.unit,
            question: entry.question,
            defaultable: true,
            default: entry.defaultValue?.(ctx),
            defaultSource: entry.defaultSource?.(ctx),
          }
        : {
            key: entry.key,
            unit: entry.unit,
            question: entry.question,
            defaultable: false,
          },
    );
}

/** The route's evaluator. `ready` means every REQUIRED entry is satisfied. */
export function evaluateReadiness(project: ProjectContext): ReadinessResult {
  const chemistry = project.chemistryPreference ?? null;
  const resolved = resolveChemistry(chemistry);
  if (!resolved) {
    return {
      ready: false,
      method: null,
      chemistry,
      missing: [
        {
          key: CHEMISTRY_ENTRY.key,
          unit: CHEMISTRY_ENTRY.unit,
          question: CHEMISTRY_ENTRY.question,
          defaultable: false,
        },
      ],
    };
  }
  const contract = resolved.method === "lfp1" ? LFP1_CONTRACT : IEEE485_CONTRACT;
  const ctx: ContractContext = {
    method: resolved.method,
    batteryType: resolved.batteryType,
    systemVoltage: finiteNumber(project.systemVoltageV),
  };
  const missing = computeMissing(contract, readinessRecord(project), ctx);
  return {
    ready: missing.every((entry) => entry.defaultable),
    method: resolved.method,
    chemistry,
    missing,
  };
}

/**
 * The project-only selection view: `SELECTION_CONTRACT - project record`. W1-2 (EBATT-936)
 * does NOT call this: the recommendation tool subtracts `computeMissing` over the
 * project-plus-supplied record so a value the caller supplied is not reported missing.
 */
export function selectionMissing(project: ProjectContext): MissingEntry[] {
  const resolved = resolveChemistry(project.chemistryPreference ?? null);
  const ctx: ContractContext = {
    method: "selection",
    batteryType: resolved?.batteryType ?? null,
    systemVoltage: finiteNumber(project.systemVoltageV),
  };
  const missing = computeMissing(SELECTION_CONTRACT, readinessRecord(project), ctx);
  if (resolved) return missing;
  // A present but unmappable chemistry string is not a usable selection input.
  const chemistry = SELECTION_CONTRACT.entries.find((entry) => entry.key === "chemistry");
  if (!chemistry || missing.some((entry) => entry.key === "chemistry")) return missing;
  return [
    {
      key: chemistry.key,
      unit: chemistry.unit,
      question: chemistry.question,
      defaultable: false,
    },
    ...missing,
  ];
}
