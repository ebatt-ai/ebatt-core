/**
 * The battery-selection contract (EBATT-923, item W1_1). W1-2 calls
 * `selectionMissing` in-process before the recommendation tool runs, so a refusal
 * carries this list and no battery.
 */
import {
  DEFAULT_EODV_VPC,
  EODV_INPUT_BOUNDS,
} from "@/lib/calculations/shared/voltage-tables";
import type { ContractEntry, InputContract } from "../types";
import {
  defaultable,
  noRange,
  optional,
  required,
  typeOf,
  SYSTEM_VOLTAGE_RANGE,
} from "./builders";

const SELECTION_ENTRIES: readonly ContractEntry[] = [
  required({
    key: "requiredCapacityAh",
    schemaKey: "requiredCapacityAh",
    recordPaths: [{ field: "ieee485", pick: "requiredCellCapacityAh" }],
    unit: "Ah",
    range: noRange,
    question:
      "What capacity does the battery need, in Ah? (It comes from the saved IEEE 485 result.)",
  }),
  required({
    key: "systemVoltage",
    schemaKey: "systemVoltage",
    recordPaths: [{ field: "systemVoltageV" }],
    unit: "V",
    range: () => SYSTEM_VOLTAGE_RANGE,
    question: "What is the nominal DC system voltage, in volts?",
  }),
  required({
    key: "chemistry",
    schemaKey: "chemistry",
    recordPaths: [{ field: "chemistryPreference" }],
    unit: null,
    range: noRange,
    question:
      "Which battery chemistry should the selection use — VRLA, VLA, NiCd or LiFePO4?",
  }),
  required({
    key: "dischargeTimeMinutes",
    schemaKey: "dischargeTimeMinutes",
    recordPaths: [{ field: "backupTimeMinutes" }],
    unit: "min",
    range: noRange,
    question: "What discharge time must the selection meet, in minutes?",
  }),
  defaultable(
    {
      key: "endVoltagePerCell",
      schemaKey: "endVoltagePerCell",
      recordPaths: [{ field: "endOfDischargeVpc" }],
      unit: "V/cell",
      range: (ctx) => EODV_INPUT_BOUNDS[typeOf(ctx)],
      question: "What end-of-discharge voltage per cell applies?",
    },
    (ctx) => DEFAULT_EODV_VPC[typeOf(ctx)],
    () => "ADR-019; DEFAULT_EODV_VPC in src/lib/calculations/shared/voltage-tables.ts",
  ),
  optional({
    key: "peakCurrentA",
    schemaKey: "peakCurrentA",
    recordPaths: [],
    unit: "A",
    range: noRange,
    question: "What peak current must the bank supply, if stated?",
  }),
  optional({
    key: "continuousCurrentA",
    schemaKey: "continuousCurrentA",
    recordPaths: [],
    unit: "A",
    range: noRange,
    question: "What continuous current must the bank supply, if stated?",
  }),
  optional({
    key: "peakDurationMinutes",
    schemaKey: "peakDurationMinutes",
    recordPaths: [],
    unit: "min",
    range: noRange,
    question: "Over what duration does the peak current apply, if stated?",
  }),
  optional({
    key: "applicationType",
    schemaKey: "applicationType",
    recordPaths: [{ field: "application" }],
    unit: null,
    range: noRange,
    question:
      "What application type applies (substation, telecom, ups, industrial, renewable)?",
  }),
  optional({
    key: "temperatureMin",
    schemaKey: "temperatureMin",
    recordPaths: [{ field: "temperatureRangeC", pick: "min" }],
    unit: "°C",
    range: noRange,
    question: "What minimum site temperature applies, if stated?",
  }),
  optional({
    key: "temperatureMax",
    schemaKey: "temperatureMax",
    recordPaths: [{ field: "temperatureRangeC", pick: "max" }],
    unit: "°C",
    range: noRange,
    question: "What maximum site temperature applies, if stated?",
  }),
  optional({
    key: "criticality",
    schemaKey: "criticality",
    recordPaths: [],
    unit: null,
    range: noRange,
    question: "What criticality level applies (critical, essential, standard)?",
  }),
  optional({
    key: "maxResults",
    schemaKey: "maxResults",
    recordPaths: [],
    unit: null,
    range: noRange,
    question:
      "How many ranked results should the selection return? (1–10; the schema default is 5.)",
  }),
  optional({
    key: "userId",
    schemaKey: "userId",
    recordPaths: [],
    unit: null,
    range: noRange,
    question: "Supplied by the server; never asked.",
  }),
];

/** Every top-level key of selectionInputSchema has an entry; nothing is unasked. */
export const SELECTION_CONTRACT: InputContract = {
  method: "selection",
  notAsked: {},
  entries: SELECTION_ENTRIES,
};
