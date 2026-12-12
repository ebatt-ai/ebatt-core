/**
 * The LFP-1 contract (EBATT-923, item W1_1). Keeps the shared sizing entries,
 * replaces the defaultable `agingFactor` with an optional alternative (ADR-077
 * uses lithium.endOfLifeFraction, and addLithiumIssues refuses the two values
 * together), and adds the lithium factors.
 */
import {
  LITHIUM_DEFAULTS,
  LITHIUM_DEFAULT_SHORT_TIME_TIERS,
} from "@/lib/calculations/shared/lithium-defaults";
import type { ContractContext, ContractEntry, InputContract } from "../types";
import {
  defaultable,
  noRange,
  optional,
  FRACTION_RANGE,
  MULTIPLIER_RANGE,
  type Seed,
} from "./builders";
import { COMMON_ENTRIES, LOAD_ITEM_NOT_ASKED } from "./sizing";

type LithiumSeed = Omit<Seed, "key" | "schemaKey">;

const lithium = (
  key: string,
  entry: LithiumSeed,
  def?: {
    value: (ctx: ContractContext) => unknown;
    source: (ctx: ContractContext) => string;
  },
): ContractEntry => {
  const seed = { ...entry, key: `lithium.${key}`, schemaKey: `lithium.${key}` };
  return def ? defaultable(seed, def.value, def.source) : optional(seed);
};

const LITHIUM_ENTRIES: readonly ContractEntry[] = [
  lithium("cellsInSeries", {
    recordPaths: [],
    unit: "cells",
    range: noRange,
    question:
      "How many cells in series, if fixed? (Omitted: the engine derives it from the system voltage at 3.2 V per cell.)",
  }),
  lithium(
    "usableFraction",
    {
      recordPaths: [],
      unit: null,
      range: () => FRACTION_RANGE,
      question: "What usable fraction of rated capacity applies?",
    },
    {
      value: () => LITHIUM_DEFAULTS.usableFraction,
      source: () =>
        "ADR-077; LITHIUM_DEFAULTS.usableFraction in src/lib/calculations/shared/lithium-defaults.ts",
    },
  ),
  lithium("coldCapacityFraction", {
    recordPaths: [],
    unit: null,
    range: () => FRACTION_RANGE,
    question:
      "What cold-capacity fraction applies? (Omitted: the 20 °C rule resolves it.)",
  }),
  lithium(
    "endOfLifeFraction",
    {
      recordPaths: [],
      unit: null,
      range: () => FRACTION_RANGE,
      question: "What end-of-life fraction applies?",
    },
    {
      value: () => LITHIUM_DEFAULTS.endOfLifeFraction,
      source: () =>
        "ADR-077; LITHIUM_DEFAULTS.endOfLifeFraction in src/lib/calculations/shared/lithium-defaults.ts",
    },
  ),
  lithium(
    "continuousC",
    {
      recordPaths: [],
      unit: "C",
      range: noRange,
      question: "What continuous discharge C-rate applies?",
    },
    {
      value: () => LITHIUM_DEFAULTS.continuousC,
      source: () =>
        "ADR-077; LITHIUM_DEFAULTS.continuousC in src/lib/calculations/shared/lithium-defaults.ts",
    },
  ),
  lithium(
    "shortTimeTiers",
    {
      recordPaths: [],
      unit: null,
      range: noRange,
      question:
        "What short-time C-ratings apply? (A list of C-rating and duration in seconds; empty when none is entered.)",
    },
    {
      value: () => LITHIUM_DEFAULT_SHORT_TIME_TIERS,
      source: () =>
        "ADR-077; LITHIUM_DEFAULT_SHORT_TIME_TIERS in src/lib/calculations/shared/lithium-defaults.ts",
    },
  ),
  lithium("recoverySeconds", {
    recordPaths: [],
    unit: "s",
    range: noRange,
    question: "What recovery time follows a short-time tier, if entered?",
  }),
  lithium("lowChargeContinuousC", {
    recordPaths: [],
    unit: "C",
    range: noRange,
    question:
      "What low-charge continuous C-rating applies, if entered? (Omitted: a warning only.)",
  }),
  lithium(
    "rackAh",
    {
      recordPaths: [],
      unit: "Ah",
      range: noRange,
      question: "What rack capacity in Ah applies?",
    },
    {
      value: () => LITHIUM_DEFAULTS.rackAh,
      source: () =>
        "ADR-077; LITHIUM_DEFAULTS.rackAh in src/lib/calculations/shared/lithium-defaults.ts",
    },
  ),
  lithium(
    "minDischargeTemperature",
    {
      recordPaths: [],
      unit: "°C",
      range: noRange,
      question: "What minimum discharge temperature applies, in °C?",
    },
    {
      value: () => LITHIUM_DEFAULTS.minDischargeTemperature,
      source: () =>
        "ADR-077; LITHIUM_DEFAULTS.minDischargeTemperature in src/lib/calculations/shared/lithium-defaults.ts",
    },
  ),
  lithium("manufacturer", {
    recordPaths: [],
    unit: null,
    range: noRange,
    question: "Which manufacturer, if chosen?",
  }),
  lithium("model", {
    recordPaths: [],
    unit: null,
    range: noRange,
    question: "Which model, if chosen?",
  }),
  lithium("datasheetRevision", {
    recordPaths: [],
    unit: null,
    range: noRange,
    question: "Which datasheet revision, if chosen?",
  }),
  // LFP-2 additions (EBATT-938 Sprint 2). No engine line reads these yet.
  lithium("currentRatingByTemperature", {
    recordPaths: [],
    unit: null,
    range: noRange,
    question:
      "What continuous C-rating applies at each temperature? (A table of up to six temperature/rating rows; omitted = the single continuous rating.)",
  }),
  lithium(
    "startingCharge",
    {
      recordPaths: [],
      unit: null,
      range: () => FRACTION_RANGE,
      question: "What state of charge applies at the start of the duty cycle?",
    },
    {
      value: () => LITHIUM_DEFAULTS.startingCharge,
      source: () =>
        "ADR-077; LITHIUM_DEFAULTS.startingCharge in src/lib/calculations/shared/lithium-defaults.ts",
    },
  ),
  lithium(
    "maxDischargeTemperature",
    {
      recordPaths: [],
      unit: "°C",
      range: noRange,
      question: "What maximum discharge temperature applies, in °C?",
    },
    {
      value: () => LITHIUM_DEFAULTS.maxDischargeTemperature,
      source: () =>
        "ADR-077; LITHIUM_DEFAULTS.maxDischargeTemperature in src/lib/calculations/shared/lithium-defaults.ts",
    },
  ),
  lithium(
    "cellChemistry",
    {
      recordPaths: [],
      unit: null,
      range: noRange,
      question: "Which lithium cell chemistry is declared? (Only LFP is sized by this method.)",
    },
    {
      value: () => LITHIUM_DEFAULTS.cellChemistry,
      source: () =>
        "ADR-077; LITHIUM_DEFAULTS.cellChemistry in src/lib/calculations/shared/lithium-defaults.ts",
    },
  ),
  // EBATT-942: advisory string-design inputs. No default (ADR-077 records none).
  lithium("floatVoltage", { recordPaths: [], unit: "V", range: noRange, question: "What bus float voltage applies, in total volts? Omit it when the datasheet does not state one: the float check is then not checked." }),
  lithium("cellChargeMaxV", { recordPaths: [], unit: "V/cell", range: noRange, question: "What maximum charge voltage per cell does the manufacturer state? Never assume one." }),
  lithium("cellCutoffV", { recordPaths: [], unit: "V/cell", range: noRange, question: "What discharge cut-off per cell does the manufacturer state? Never assume one." }),
  lithium("cellFloatMinV", { recordPaths: [], unit: "V/cell", range: noRange, question: "What is the bottom of the manufacturer's float window per cell? Enter it with cellFloatMaxV; never assume one." }),
  lithium("cellFloatMaxV", { recordPaths: [], unit: "V/cell", range: noRange, question: "What is the top of the manufacturer's float window per cell? Enter it with cellFloatMinV; never assume one." }),
  // EBATT-945: recharge inputs. No default (ADR-077 / OD-55 a / FX-6 record none).
  lithium("rechargeTimeHours", { recordPaths: [], unit: "hours", range: noRange, question: "What recharge time must the charger meet, in hours? Omit it when the recharge is not to be sized; never assume one." }),
  lithium("chargeCurrentLimitA", { recordPaths: [], unit: "A", range: noRange, question: "What charge current limit does each module's BMS state, in amperes? Never assume one." }),
  lithium("chargeTemperatureMinC", { recordPaths: [], unit: "°C", range: noRange, question: "What is the minimum charge temperature the manufacturer states, in °C? Enter it with chargeTemperatureMaxC; never assume one." }),
  lithium("chargeTemperatureMaxC", { recordPaths: [], unit: "°C", range: noRange, question: "What is the maximum charge temperature the manufacturer states, in °C? Enter it with chargeTemperatureMinC; never assume one." }),
  lithium("chargeEfficiencyFactor", { recordPaths: [], unit: "ratio", range: noRange, question: "What charge efficiency factor (ampere-hours returned per ampere-hour removed, 1 to 2) does the datasheet give? Omit it when the datasheet gives none; never assume one." }),
];

/**
 * The top-level `agingFactor` key stays in the contract so the parity rule holds,
 * but it is not a LFP-1 default: ADR-077's end-of-life fraction is the default, and
 * the schema refuses both values together. It is optional, so it never appears in
 * `missing`; an entered ageing multiplier remains a what-if the prompt may explain.
 */
const LFP_AGING_ENTRY: ContractEntry = optional({
  key: "agingFactor",
  schemaKey: "agingFactor",
  recordPaths: [{ field: "agingFactor" }],
  unit: null,
  range: () => MULTIPLIER_RANGE,
  question:
    "If an ageing multiplier is stated, it is the alternative to the end-of-life fraction; the schema refuses both together.",
});

/** The LFP-1 contract for LiFePO4 / lithium chemistry. */
export const LFP1_CONTRACT: InputContract = {
  method: "lfp1",
  notAsked: { ...LOAD_ITEM_NOT_ASKED },
  entries: [
    ...COMMON_ENTRIES.filter((entry) => entry.key !== "agingFactor"),
    LFP_AGING_ENTRY,
    ...LITHIUM_ENTRIES,
  ],
};
