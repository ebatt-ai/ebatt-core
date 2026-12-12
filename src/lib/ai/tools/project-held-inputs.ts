/**
 * EBATT-542 (#1137): in a project chat, tools take held values from the saved project instead of
 * from the model. No `server-only` chains (the §8.A probe imports this module under tsx).
 */
import { z } from "zod";
import type { D1Database } from "@/lib/cloudflare-types";
import { getProjectContext } from "@/lib/project-context/queries";
import type { TemperatureRange } from "@/lib/project-context/types";
import { BATTERY_CHEMISTRIES } from "@/lib/batteries/schemas";
import { buildProjectRecord, finiteNumber, heldDisplay, type HeldKey, type ProjectRecord } from "../project-record";
import type { FieldSpec } from "./input-tools";
import { mapProjectTypeToApplication } from "@/lib/batteries/application-mapping";
import { calculateIeee485Guard, loadDocumentedDutyCycle, profileSteps } from "@/lib/project-documents/documented-loads";
import {
  addProjectBasis, confirmationRequest, isPlainObject, mergeGuardNotes, missingInputRequest, modelFacingSchema,
  pendingOverrides, sameHeldValue, splitConfirm,
} from "./held-input-model-facing";
import type { GuardVerdict } from "./held-input-model-facing";

export { HELD_KEY_NOTE, modelFacingSchema, OVERRIDE_LABELS, overrideNote, type NeedsInput } from "./held-input-model-facing";

type ToolInput = Record<string, unknown>;
type Execute = (input: unknown, options: unknown) => unknown;
interface WrappableTool { inputSchema?: unknown; execute?: Execute }

/** What a fill did, as `projectBasis` (claim ↔ effect). D-4: model values win and are reported unless a gated key asks first (EBATT-559); capacities floored. */
export interface ProjectBasis {
  fromProject: string[];
  overridden: Array<{ key: string; project: unknown; used: unknown }>;
  floors: Array<{ key: string; given: number | null; floor: number }>;
}

/** A tool input after a fill, with the record of what the fill did. */
export interface Filled { input: ToolInput; basis: ProjectBasis }

/** `optional`: keys the project supplies. `confirm`: gated sizing-basis keys (EBATT-559). `after`/`guard`: rewrite. */
export interface HeldInputRule {
  optional?: readonly string[];
  confirm?: readonly string[];
  fill?: (input: ToolInput, record: ProjectRecord) => Filled;
  after?: (output: unknown, record: ProjectRecord) => unknown;
  /** After the original schema parses: a refusal replaces the result, notes merge into it (EBATT-980). */
  guard?: (input: ToolInput, record: ProjectRecord) => GuardVerdict | null;
}

/** Fills each absent key from the project. A model value wins and is reported in `overridden` when it differs (D-4; key order ignored). */
export function fillFrom(input: ToolInput, held: Record<string, unknown>): Filled {
  const out: ToolInput = { ...input };
  const basis: ProjectBasis = { fromProject: [], overridden: [], floors: [] };
  for (const [key, value] of Object.entries(held)) {
    if (value == null) continue;
    if (out[key] === undefined) {
      out[key] = value;
      basis.fromProject.push(key);
    } else if (!sameHeldValue(out[key], value)) {
      basis.overridden.push({ key, project: value, used: out[key] });
    }
  }
  return { input: out, basis };
}

/** IEEE 485 sizing temperature: the D8 basis, else the site minimum (calculator-hydrate.ts:132, :201-204). */
export function sizingTemperatureC(r: ProjectRecord): number | null {
  const range = r.values.temperatureRangeC as TemperatureRange | undefined;
  return finiteNumber(r.values.sizingTemperatureC) ?? finiteNumber(range?.min);
}

type HeldResolver = (r: ProjectRecord) => string | null;

/** A field removed because the project holds it; the card shows these read-only. */
export interface HeldField { id: string; label: string; value: string }

const held = (key: HeldKey): HeldResolver => (r) => heldDisplay(r, key);
const sizingTemp: HeldResolver = (r) => {
  const t = sizingTemperatureC(r);
  return t == null ? null : `${t} °C`;
};
const keysTo = (resolve: HeldResolver, ...keys: string[]): Record<string, HeldResolver> =>
  Object.fromEntries(keys.map((k) => [k, resolve]));

/** Parenthesised text removed, lower-cased, non-alphanumerics stripped. */
export const normaliseFieldKey = (s: string): string =>
  s.replace(/\([^)]*\)/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** CLOSED LIST, exact match: normalised ids/labels that ask for a held value; an unknown field is kept. */
export const FIELD_ALIASES: Readonly<Record<string, HeldResolver>> = {
  ...keysTo(held("systemVoltageV"), "systemvoltage", "systemvoltagev", "systemdcvoltage", "dcvoltage", "dcsystemvoltage"),
  ...keysTo(held("chemistryPreference"), "batterytype", "chemistry", "batterychemistry", "chemistrypreference"),
  ...keysTo(held("application"), "industry", "application", "applicationtype", "applicationindustry"),
  ...keysTo(sizingTemp, "temperature", "ambienttemperature", "ambienttemp", "sizingtemperature"),
  ...keysTo(held("temperatureRangeC"), "operatingtemperature", "temperaturerange", "sitetemperature", "temperaturecelsius"),
  ...keysTo(held("designMarginFactor"), "designmargin", "designmarginfactor"),
  ...keysTo(held("agingFactor"), "agingfactor", "ageingfactor"),
  ...keysTo(held("endOfDischargeVpc"), "endofdischargevoltage", "endvoltagepercell", "eodv"),
  ...keysTo(held("designLifeYears"), "designlife", "designlifeyears"),
  ...keysTo(held("backupTimeMinutes"), "autonomyminutes", "autonomybackupduration", "autonomy",
    "backupduration", "backuptime", "backuptimeminutes", "requiredbackupduration"),
  ...keysTo(held("loadProfile"), "loadprofile", "totalloadwatts", "totalcontinuousload", "continuousload",
    "momentaryloadwatts", "momentarypeakload", "momentaryinrushload", "momentarydurationseconds",
    "momentaryduration", "momentaryloadduration"),
  ...keysTo(held("redundancy"), "redundancy"),
  ...keysTo(held("standards"), "standards"),
  ...keysTo(held("room"), "roomlength", "roomwidth", "roomheight", "roomdimensions"),
  ...keysTo(held("altitudeM"), "altitude", "altitudemeters", "sitealtitude"),
  ...keysTo(held("h2Vent"), "hydrogenproductionrate", "ventilationflow"),
  ...keysTo(held("ieee485"), "requiredcapacityah", "mincapacityah", "requiredcapacity"),
};

/** Own keys only: a field named "constructor" or "__proto__" must not resolve through Object.prototype. */
const aliasFor = (s: string): HeldResolver | undefined => {
  const key = normaliseFieldKey(s);
  return Object.prototype.hasOwnProperty.call(FIELD_ALIASES, key) ? FIELD_ALIASES[key] : undefined;
};

/** Id first, then label; a matched id whose value the project lacks keeps the field. */
function heldValueFor(f: FieldSpec, r: ProjectRecord): string | null {
  const resolve = aliasFor(f.id) ?? aliasFor(f.label);
  return resolve ? resolve(r) : null;
}

/** requestStructuredInput `after`: removes held fields; adds `heldFromProject` when any were removed. */
export function dropHeldFields(output: unknown, r: ProjectRecord): unknown {
  if (!isPlainObject(output) || !Array.isArray(output.fields)) return output;
  const heldFromProject: HeldField[] = [];
  const fields = (output.fields as FieldSpec[]).filter((f) => {
    const value = heldValueFor(f, r);
    if (value == null) return true;
    heldFromProject.push({ id: f.id, label: f.label, value });
    return false;
  });
  return heldFromProject.length === 0 ? output : { ...output, fields, heldFromProject };
}

const siteRange = (r: ProjectRecord): TemperatureRange | null =>
  (r.values.temperatureRangeC as TemperatureRange | undefined) ?? null;

const catalogChemistry = (r: ProjectRecord): string | null => {
  const c = r.values.chemistryPreference;
  return typeof c === "string" && (BATTERY_CHEMISTRIES as readonly string[]).includes(c) ? c : null;
};

const projectApplication = (r: ProjectRecord): string | null =>
  typeof r.values.application === "string" ? mapProjectTypeToApplication(r.values.application) ?? null : null;

/** D-4: the saved IEEE 485 requirement is a floor. A recommendation below it is never right for this project. */
export function withFloor(filled: Filled, key: string, floor: number | null): Filled {
  if (floor == null) return filled;
  const given = finiteNumber(filled.input[key]);
  if (given != null && given >= floor) return filled;
  filled.input[key] = floor;
  filled.basis.floors.push({ key, given, floor });
  return filled;
}

const savedRequirement = (r: ProjectRecord): number | null => r.ieee485?.requiredCellCapacityAh ?? null;

const VENTILATION_RULE: HeldInputRule = {
  optional: ["hydrogenProductionRate", "ventilationFlow", "roomHeight", "temperatureCelsius", "altitudeMeters"],
  fill: (input, r) => fillFrom(input, {
    hydrogenProductionRate: r.h2Vent?.hydrogenProductionM3h ?? null,
    ventilationFlow: r.h2Vent?.ventilationFlowM3h ?? null,
    roomHeight: r.room?.heightM ?? null,
    // V = V0·T/T0 (ventilation-design.ts:86-95) grows with T: the site maximum is the design case (D-7).
    temperatureCelsius: siteRange(r)?.max ?? null,
    altitudeMeters: r.altitudeM,
  }),
};

/** Per-tool fill rules, keyed by registered tool name (EBATT-542 Sprints 3-5; EBATT-559 adds `confirm`). */
export const HELD_INPUT_RULES: Readonly<Record<string, HeldInputRule>> = {
  calculateIEEE485: {
    optional: ["systemVoltage", "batteryType", "autonomyMinutes", "temperature", "designMargin", "agingFactor", "totalLoadWatts", "momentaryEvents", "loadProfileSteps"],
    confirm: ["systemVoltage", "batteryType", "autonomyMinutes", "temperature", "designMargin", "agingFactor"],
    fill: (input, r) => fillFrom(input, {
      systemVoltage: finiteNumber(r.values.systemVoltageV),
      batteryType: r.values.chemistryPreference,
      autonomyMinutes: finiteNumber(r.values.backupTimeMinutes),
      temperature: sizingTemperatureC(r),
      designMargin: finiteNumber(r.values.designMarginFactor),
      agingFactor: finiteNumber(r.values.agingFactor),
      loadProfileSteps: profileSteps(r.values.loadProfile),
    }),
    guard: (input, r) => calculateIeee485Guard(input, r.documentedLoads),
  },
  requestStructuredInput: { after: dropHeldFields },
  recommendBatteries: {
    optional: ["requiredCapacityAh", "systemVoltage", "chemistry", "dischargeTimeMinutes"],
    confirm: ["systemVoltage", "chemistry", "dischargeTimeMinutes", "endVoltagePerCell"],
    fill: (input, r) => withFloor(fillFrom(input, {
      systemVoltage: finiteNumber(r.values.systemVoltageV),
      chemistry: catalogChemistry(r),
      dischargeTimeMinutes: finiteNumber(r.values.backupTimeMinutes),
      endVoltagePerCell: finiteNumber(r.values.endOfDischargeVpc),
    }), "requiredCapacityAh", savedRequirement(r)),
  },
  advancedBatterySearch: {
    optional: ["systemVoltage"],
    confirm: ["systemVoltage", "chemistry", "backupTimeMinutes"],
    fill: (input, r) => withFloor(fillFrom(input, {
      systemVoltage: finiteNumber(r.values.systemVoltageV),
      chemistry: catalogChemistry(r),
      backupTimeMinutes: finiteNumber(r.values.backupTimeMinutes),
      applicationType: projectApplication(r),
      temperatureMin: siteRange(r)?.min ?? null,
      temperatureMax: siteRange(r)?.max ?? null,
    }), "minCapacityAh", savedRequirement(r)),
  },
  recommendProjectBatteries: {
    confirm: ["dcVoltage", "chemistryPreference", "backupDuration"],
    fill: (input, r) => {
      const backup = finiteNumber(r.values.backupTimeMinutes);
      const requirements = isPlainObject(input.requirements) ? input.requirements : {};
      const filled = withFloor(fillFrom(requirements, {
        dcVoltage: finiteNumber(r.values.systemVoltageV),
        chemistryPreference: r.values.chemistryPreference,
        projectType: r.values.application,
        backupDuration: backup == null ? null : { hours: Math.floor(backup / 60), minutes: backup % 60 },
      }), "requiredCapacityAh", savedRequirement(r));
      return { input: { ...input, requirements: filled.input }, basis: filled.basis };
    },
  },
  designVentilationSystem: VENTILATION_RULE,
  runVentilationDesign: VENTILATION_RULE,
  calculateH2Zones: {
    optional: ["room", "hydrogenProductionRate", "airChangesPerHour"],
    fill: (input, r) => fillFrom(input, {
      room: r.room ? { length: r.room.lengthM, width: r.room.widthM, height: r.room.heightM } : null,
      hydrogenProductionRate: r.h2Vent?.hydrogenProductionM3h ?? null,
      airChangesPerHour: r.h2Vent?.airChangesPerHour ?? null,
    }),
  },
};
function wrap(
  t: WrappableTool & { execute: Execute },
  schema: z.ZodObject<z.ZodRawShape>,
  rule: HeldInputRule,
  loadRecord: () => Promise<ProjectRecord | null>,
): WrappableTool {
  const gated = rule.confirm ?? [];
  return {
    ...t,
    // #1239: held keys are shown without a default and with "omit to use the project's value";
    // EBATT-559: plus `confirmOverride` where sizing-basis keys are gated.
    inputSchema: rule.optional?.length || gated.length ? modelFacingSchema(schema, rule.optional ?? [], gated) : schema,
    execute: async (raw, options) => {
      // EBATT-559: the confirm flag is the wrapper's; it never reaches the fill, the original parse or the tool.
      const { input, confirmed } = splitConfirm(raw);
      const record = await loadRecord();
      const filled = record && rule.fill ? rule.fill(input, record) : null;
      // EBATT-559 (#1239 part 3): a differing model value on a sizing-basis key computes only with the user's agreement.
      const pending = filled ? pendingOverrides(filled.basis.overridden, gated, confirmed) : [];
      if (pending.length > 0) return confirmationRequest(pending);
      // The ORIGINAL schema re-applies its defaults to keys the project does not hold.
      const parsed = schema.safeParse(filled?.input ?? input);
      if (!parsed.success) return missingInputRequest(parsed.error);
      // EBATT-962 S5 / EBATT-980: a genuine gap refuses; an out-of-span document load rides the result.
      const guard = record && rule.guard ? rule.guard(parsed.data as ToolInput, record) : null;
      if (guard?.refusal != null) return guard.refusal;
      const output = await t.execute(parsed.data, options);
      const shaped = mergeGuardNotes(record && rule.after ? rule.after(output, record) : output, guard?.notes);
      if (!filled || !isPlainObject(shaped)) return shaped;
      return addProjectBasis(shaped, filled.basis);
    },
  };
}

/** Wraps the named tools; any tool without a rule, an execute or a zod object schema is returned as is. */
export function withProjectHeldInputs<T extends Record<string, unknown>>(
  tools: T,
  loadRecord: () => Promise<ProjectRecord | null>,
  rules: Readonly<Record<string, HeldInputRule>> = HELD_INPUT_RULES,
): T {
  const out: Record<string, unknown> = { ...tools };
  for (const [name, rule] of Object.entries(rules)) {
    const t = tools[name] as WrappableTool | undefined;
    if (!t || typeof t.execute !== "function" || !(t.inputSchema instanceof z.ZodObject)) continue;
    out[name] = wrap(t as WrappableTool & { execute: Execute }, t.inputSchema, rule, loadRecord);
  }
  return out as T;
}

/** A fresh record per tool call, so a write earlier in the same turn is seen. Null on any failure. */
export async function loadProjectRecord(
  db: D1Database,
  projectId: string,
  userId: string,
): Promise<ProjectRecord | null> {
  try {
    const pc = await getProjectContext(db, projectId, userId);
    if (!pc) return null;
    return { ...buildProjectRecord(pc), documentedLoads: await loadDocumentedDutyCycle(db, projectId, userId) };
  } catch (err) {
    console.error(JSON.stringify({
      event: "project_record_load_error",
      projectId,
      error: err instanceof Error ? err.message : String(err),
    }));
    return null;
  }
}
