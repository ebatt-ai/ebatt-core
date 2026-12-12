/**
 * The entries both sizing methods share, and the IEEE 485 contract for VRLA, VLA
 * and NiCd (EBATT-923, item W1_1). Data only: every default is one of the
 * ADR-0016 decision-3 defaults, reported in `missing[]` and never written here.
 */
import { BATTERY_SPECS } from "@/lib/calculations/server/tables/battery-specs";
import {
  DEFAULT_EODV_VPC,
  EODV_INPUT_BOUNDS,
} from "@/lib/calculations/shared/voltage-tables";
import { resolveDesignMargin } from "@/lib/calculations/shared/lithium-defaults";
import type { ContractEntry, InputContract } from "../types";
import {
  defaultable,
  noRange,
  optional,
  required,
  typeOf,
  MULTIPLIER_RANGE,
  SYSTEM_VOLTAGE_RANGE,
  TEMPERATURE_RANGE,
} from "./builders";

/** The one question asked when no chemistry is recorded, so no method can be chosen. */
export const CHEMISTRY_ENTRY: ContractEntry = required({
  key: "batteryType",
  schemaKey: "batteryType",
  recordPaths: [{ field: "chemistryPreference" }],
  unit: null,
  range: noRange,
  question: "Which battery chemistry will the battery use — VRLA, VLA, NiCd or LiFePO4?",
});

/** Entries both sizing methods share. */
export const COMMON_ENTRIES: readonly ContractEntry[] = Object.freeze([
  required({
    key: "loads",
    schemaKey: "loads",
    recordPaths: [{ field: "loadProfile" }],
    unit: null,
    range: noRange,
    question:
      "What load profile must the battery supply — each load's power in kW, whether it is DC or AC, and its start and end time in minutes?",
  }),
  required({
    key: "autonomyMinutes",
    schemaKey: null,
    recordPaths: [{ field: "backupTimeMinutes" }],
    unit: "min",
    range: noRange,
    question: "How long must the battery carry the load (autonomy), in minutes?",
  }),
  CHEMISTRY_ENTRY,
  required({
    key: "temperature",
    schemaKey: "temperature",
    recordPaths: [
      { field: "sizingTemperatureC" },
      { field: "temperatureRangeC", pick: "min" },
    ],
    unit: "°C",
    range: () => TEMPERATURE_RANGE,
    question:
      "What minimum or sizing-basis ambient temperature must the battery be corrected to, in °C?",
  }),
  required({
    key: "systemVoltage",
    schemaKey: "systemVoltage",
    recordPaths: [{ field: "systemVoltageV" }],
    unit: "V",
    range: () => SYSTEM_VOLTAGE_RANGE,
    question: "What is the nominal DC system voltage, in volts?",
  }),
  defaultable(
    {
      key: "designMargin",
      schemaKey: "designMargin",
      recordPaths: [{ field: "designMarginFactor" }],
      unit: null,
      range: () => MULTIPLIER_RANGE,
      question: "What design margin should apply, as a multiplier (1.15 = 15 %)?",
    },
    (ctx) => resolveDesignMargin(typeOf(ctx), undefined),
    (ctx) =>
      ctx.method === "lfp1"
        ? "ADR-077; LITHIUM_DEFAULTS.designMargin in src/lib/calculations/shared/lithium-defaults.ts"
        : "IEEE 485 design-margin clause; resolveDesignMargin in src/lib/calculations/shared/lithium-defaults.ts (engine-ieee485.ts:770)",
  ),
  defaultable(
    {
      key: "agingFactor",
      schemaKey: "agingFactor",
      recordPaths: [{ field: "agingFactor" }],
      unit: null,
      range: () => MULTIPLIER_RANGE,
      question: "Which ageing factor applies, as a multiplier?",
    },
    (ctx) => BATTERY_SPECS[typeOf(ctx)].agingFactor,
    () =>
      "Per-chemistry ageing table in src/lib/calculations/server/tables/battery-specs.ts (engine-ieee485.ts:914)",
  ),
  defaultable(
    {
      key: "endOfDischargeVoltage",
      schemaKey: "endOfDischargeVoltage",
      recordPaths: [{ field: "endOfDischargeVpc" }],
      unit: "V/cell",
      range: (ctx) => EODV_INPUT_BOUNDS[typeOf(ctx)],
      question: "What end-of-discharge voltage per cell applies?",
    },
    (ctx) => DEFAULT_EODV_VPC[typeOf(ctx)],
    () => "ADR-019; DEFAULT_EODV_VPC in src/lib/calculations/shared/voltage-tables.ts",
  ),
  optional({
    key: "equalizeVoltage",
    schemaKey: "equalizeVoltage",
    recordPaths: [],
    unit: "V/cell",
    range: noRange,
    question: "What equalising voltage per cell applies, if any?",
  }),
  optional({
    key: "minOperatingVoltage",
    schemaKey: "minOperatingVoltage",
    recordPaths: [],
    unit: "V",
    range: noRange,
    question: "What minimum operating voltage must the bank meet, if stated?",
  }),
  optional({
    key: "maxChargeVoltage",
    schemaKey: "maxChargeVoltage",
    recordPaths: [],
    unit: "V/cell",
    range: noRange,
    question: "What maximum charge voltage per cell applies, if stated?",
  }),
  optional({
    key: "cableVoltageDrop",
    schemaKey: "cableVoltageDrop",
    recordPaths: [],
    unit: "V",
    range: noRange,
    question:
      "What cable voltage drop should be deducted, in volts? (0 when not modelled.)",
  }),
  optional({
    key: "batteryId",
    schemaKey: "batteryId",
    recordPaths: [],
    unit: null,
    range: noRange,
    question: "Which catalogue battery, if any, should the engine size against?",
  }),
  optional({
    key: "lithium",
    schemaKey: "lithium",
    recordPaths: [],
    unit: null,
    range: noRange,
    question:
      "LFP-1 options (only for a lithium chemistry; the schema refuses this object for any other chemistry).",
  }),
]);

/** Load-row fields inside the one `loads` input, with the reason each stays out. */
export const LOAD_ITEM_NOT_ASKED: Readonly<Record<string, string>> = Object.freeze({
  "loads[].id": "Load-row identity, minted by the caller.",
  "loads[].type": "Asked through the single `loads` entry (DC or AC per load).",
  "loads[].power": "Asked through the single `loads` entry (kW per load).",
  "loads[].startTime": "Asked through the single `loads` entry (start minutes).",
  "loads[].endTime": "Asked through the single `loads` entry (end minutes).",
  "loads[].current":
    "Derived by the engine from power and voltage; the engine never reads the request's value (schemas.ts:51-56).",
  "loads[].duration": "Derived from startTime and endTime.",
  "loads[].powerFactor":
    "AC conversion detail, schema-defaulted to 1; asked only if the user states a power factor.",
  "loads[].inverterEfficiency": "AC conversion detail, schema-defaulted to 0.92.",
  "loads[].description": "Optional free-text label.",
} as const);

/**
 * The IEEE 485 contract for VRLA, VLA and NiCd. Every top-level key of
 * ieee485InputSchema has an entry; `lithium` is the optional entry above, and
 * `notAsked` names only the fields inside the `loads` array item.
 */
export const IEEE485_CONTRACT: InputContract = Object.freeze({
  method: "ieee485",
  notAsked: Object.freeze({ ...LOAD_ITEM_NOT_ASKED }),
  entries: COMMON_ENTRIES,
});
