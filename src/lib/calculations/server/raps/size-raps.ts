import "server-only";

import { LITHIUM_DEFAULTS } from "@/lib/calculations/shared/lithium-defaults";
import { RAPS_DEFAULTS } from "@/lib/calculations/shared/raps-defaults";
import { RAPS_METHOD_VERSION, RAPS_STANDARD, RapsSizingInputError, type RapsCheck, type RapsCurrentCheck, type RapsCycleLifeCheck, type RapsFactor, type RapsFactorSource, type RapsGeneratorControlPoints, type RapsGoverningCheck, type RapsSizingInput, type RapsSizingResult, type RapsWorkingLines } from "@/lib/calculations/shared/raps-types";
import { COLD_PROVISIONAL_THRESHOLD_C, PROVISIONAL_NO_COLD, resolveProvisional, roundToOneDecimal } from "@/lib/calculations/server/lithium/result-assembly";
import { resolveLeadAcid100h, parallelStrings, resolveLithiumContinuousC, sizeLithiumCurrent, type LithiumAssembly } from "./chemistry";
import { checkCycleLife } from "./cycle-life";
import { dailyEnergyWh } from "./daily-load";
import { sizeDailyDepth, sizeEnergyStorage } from "./energy-storage";
import { resolveAutonomyAndDepth } from "./generator";
import { sizeSurge } from "./surge";

export interface RapsChecksInput extends RapsSizingInput {
  /** Resolved by the caller in Sprint 4; S3's tests pass it directly. */
  leadAcidBlockAh?: number;
  /** Temperature-table rating resolved before the checks so surge and current agree. */
  lithiumContinuousC?: number;
}

export interface RapsChecks {
  dailyEnergyWh: number; daysOfAutonomy: RapsFactor; generatorControlPoints: RapsGeneratorControlPoints | null;
  maxDepthOfDischarge: RapsFactor; dailyDepthOfDischarge: RapsFactor; designMargin: RapsFactor;
  temperature: { factor: number; source: RapsFactorSource; provisional: string | null };
  energyStorage: RapsCheck; dailyDepth: RapsCheck; surge: RapsCheck | null;
  ratedAh: number; governedBy: RapsGoverningCheck;
  warnings: string[]; notChecked: string[];
}

/** Candidate order for the governor; the strictly largest `requiredAh` wins. */
const GOVERNING: readonly RapsGoverningCheck[] = ["energy-storage", "daily-depth", "surge"];

/** The line a result prints for the check that set its capacity. */
const SIZED_BY: Record<RapsGoverningCheck, string> = {
  "energy-storage": "sized by the energy-storage check",
  "daily-depth": "sized by the daily-depth check",
  surge: "sized by the surge check",
  current: "sized by the current limit",
};

/** Clause 3.4.7.8: lead-acid derate entered/disclosed, lithium cold x EOL. */
function resolveTemperature(input: RapsChecksInput): RapsChecks["temperature"] {
  if (input.chemistry !== "lithium") {
    return input.temperatureDerate === undefined
      ? { factor: 1, source: "not-checked", provisional: null }
      : { factor: input.temperatureDerate, source: "entered", provisional: null };
  }
  const ceiling = input.lithium?.maxDischargeTemperature ?? LITHIUM_DEFAULTS.maxDischargeTemperature;
  if (input.temperature > ceiling) {
    throw new RapsSizingInputError(`Temperature ${input.temperature} °C is above the maximum discharge temperature ${ceiling} °C`);
  }
  const coldValue = input.lithium?.coldCapacityFraction;
  const coldEntered = coldValue !== undefined && coldValue !== null;
  const eolValue = input.lithium?.endOfLifeFraction;
  const continuousSource =
    input.lithiumContinuousC !== undefined || input.lithium?.continuousC !== undefined ? "entered" : "default";
  // Spec §2.5.2/§4.5.5: the cold stamp applies only below 20 °C, as LFP-2's resolveColdFraction.
  const cold = coldEntered || input.temperature >= COLD_PROVISIONAL_THRESHOLD_C ? null : PROVISIONAL_NO_COLD;
  return {
    factor: (coldValue ?? 1) * (eolValue ?? LITHIUM_DEFAULTS.endOfLifeFraction),
    source: coldEntered || eolValue !== undefined ? "entered" : "default",
    provisional: resolveProvisional(input.temperature, cold, continuousSource),
  };
}

/** Clause 3.4.7.4; owns the not-checked reason and the continuous-rating warning. */
function resolveSurge(input: RapsChecksInput, warnings: string[], notChecked: string[]): RapsCheck | null {
  const demand = input.surgeDemand;
  if (demand === undefined) {
    notChecked.push("surge");
    return null;
  }
  const continuousC = input.lithiumContinuousC ?? input.lithium?.continuousC;
  const result = sizeSurge({
    chemistry: input.chemistry, systemVoltage: input.systemVoltage, designMargin: input.designMargin ?? RAPS_DEFAULTS.designMargin,
    surgeDemand: demand, leadAcidBlockAh: input.leadAcidBlockAh, leadAcidRating: input.leadAcidShortTimeRating,
    lithiumTiers: input.lithium?.shortTimeTiers ?? undefined, lithiumContinuousC: continuousC,
  });
  if (result !== null) {
    if (input.chemistry === "lithium") {
      const rating = continuousC ?? 1;
      const raised = (input.lithium?.shortTimeTiers ?? []).some((tier) => demand.seconds <= tier.durationSeconds && tier.cRating > rating);
      if (!raised) {
        warnings.push(`surge: no short-time tier raises the continuous ${rating} C rating for the ${demand.seconds} s surge; the continuous rating applies`);
      }
    }
    return result;
  }
  const rating = input.leadAcidShortTimeRating;
  notChecked.push(
    rating === undefined
      ? "surge: no lead-acid short-time rating entered"
      : input.leadAcidBlockAh === undefined
        ? "surge: no lead-acid block capacity"
        : `surge: the short-time rating (${rating.seconds} s) is shorter than the surge (${demand.seconds} s)`,
  );
  return null;
}

/** Internal check assembly for Sprint 4's public `sizeRaps`. */
export function sizeRapsChecks(input: RapsChecksInput): RapsChecks {
  const designMargin: RapsFactor = { value: input.designMargin ?? RAPS_DEFAULTS.designMargin, source: input.designMargin === undefined ? "default" : "entered" };
  const dailyDepthOfDischarge: RapsFactor = { value: input.dailyDepthOfDischargeLimit, source: "entered" };
  const autonomy = resolveAutonomyAndDepth(input);
  const warnings: string[] = [];
  const notChecked: string[] = [];
  const temperature = resolveTemperature(input);
  if (input.chemistry !== "lithium" && input.temperatureDerate === undefined) {
    notChecked.push("temperature derating");
    warnings.push("temperature derating not entered; all checks sized at 1.00");
  }
  const energy = dailyEnergyWh(input.dailyLoad);
  const common = {
    dailyEnergyWh: energy, daysOfAutonomy: autonomy.daysOfAutonomy.value, systemVoltage: input.systemVoltage,
    designMargin: designMargin.value, temperatureFactor: temperature.factor, generator: autonomy.generator !== null,
  };
  const energyStorage = sizeEnergyStorage({ ...common, depthFraction: autonomy.maxDepthOfDischarge.value });
  const dailyDepth = sizeDailyDepth({ ...common, depthFraction: dailyDepthOfDischarge.value });
  const surge = resolveSurge(input, warnings, notChecked);
  const checks: RapsCheck[] = [energyStorage, dailyDepth];
  if (surge !== null) checks.push(surge);
  const winner = checks.reduce((best, check, i) => (check.requiredAh > checks[best].requiredAh ? i : best), 0);
  return {
    dailyEnergyWh: energy, daysOfAutonomy: autonomy.daysOfAutonomy, generatorControlPoints: autonomy.generator,
    maxDepthOfDischarge: autonomy.maxDepthOfDischarge, dailyDepthOfDischarge, designMargin,
    temperature, energyStorage, dailyDepth,
    surge, ratedAh: checks[winner].requiredAh, governedBy: GOVERNING[winner],
    warnings, notChecked,
  };
}

/** Strictly largest requirement wins; ties keep the earlier candidate. */
function governor(checks: RapsChecks, current: RapsCurrentCheck | null): [RapsGoverningCheck, number] {
  const candidates: Array<[RapsGoverningCheck, number]> = [
    ["energy-storage", checks.energyStorage.requiredAh],
    ["daily-depth", checks.dailyDepth.requiredAh],
  ];
  if (checks.surge !== null) candidates.push(["surge", checks.surge.requiredAh]);
  if (current !== null) candidates.push(["current", current.requiredAh]);
  return candidates.reduce((best, candidate) => (candidate[1] > best[1] ? candidate : best));
}

/** Cycle-life warning and the names of checks that could not complete. */
function resultLists(checks: RapsChecks, cycleLife: RapsCycleLifeCheck, input: RapsSizingInput, assembly: LithiumAssembly | null): { warnings: string[]; notChecked: string[] } {
  const warnings = [...checks.warnings];
  if (cycleLife.status === "exceeded" && input.cycleLife !== undefined) {
    warnings.push(`cycle life: design life ${input.designLifeYears} years (${cycleLife.requiredCycles} cycles) exceeds the ${input.cycleLife.cycles}-cycle rating`);
  }
  if (assembly !== null) warnings.push(...assembly.warnings);
  const notChecked = [...checks.notChecked];
  if (cycleLife.status === "not-checked" || cycleLife.status === "not-covered") notChecked.push("cycle life");
  return { warnings, notChecked };
}

/** Operator amendment 2026-12-09: the no-margin sentence leads only when none was entered. */
function workingLines(checks: RapsChecks, current: RapsCurrentCheck | null, cycleLife: RapsCycleLifeCheck, governedBy: RapsGoverningCheck): RapsWorkingLines {
  const note = checks.designMargin.source === "default"
    ? { designMarginNote: "No design margin applied (ADR-078: none by default; enter designMargin to add one)." }
    : {};
  return {
    ...note,
    energyStorage: checks.energyStorage.detail,
    dailyDepth: checks.dailyDepth.detail,
    surge: checks.surge?.detail ?? null,
    current: current?.detail ?? null,
    cycleLife: cycleLife.detail,
    sizedBy: SIZED_BY[governedBy],
  };
}

/**
 * ADR-078 public result: both chemistry branches, block-rounded installed lead-acid
 * capacity, the four-check governor (S3's assembly cannot see the current check),
 * cycle life and the working lines. Throws `RapsSizingInputError` for a body the
 * method cannot size, before any arithmetic.
 */
export function sizeRaps(input: RapsSizingInput): RapsSizingResult {
  const leadAcid = input.chemistry !== "lithium";
  const blockAh = leadAcid ? resolveLeadAcid100h(input).value : null;
  const lithiumC = leadAcid ? undefined : resolveLithiumContinuousC(input);
  const checks = sizeRapsChecks({ ...input, leadAcidBlockAh: blockAh ?? undefined, lithiumContinuousC: lithiumC });
  const assembly = leadAcid ? null : sizeLithiumCurrent(input, checks, lithiumC);
  const current = assembly?.current ?? null;
  const [governedBy, ratedAh] = governor(checks, current);
  const parallel = blockAh === null ? null : parallelStrings(ratedAh, blockAh);
  const installedAh = blockAh === null || parallel === null ? ratedAh : parallel * blockAh;
  const cycleLife = checkCycleLife(input, installedAh, checks.dailyEnergyWh, input.systemVoltage);
  const { warnings, notChecked } = resultLists(checks, cycleLife, input, assembly);
  return {
    methodVersion: RAPS_METHOD_VERSION,
    standard: RAPS_STANDARD,
    chemistry: input.chemistry,
    systemVoltage: input.systemVoltage,
    temperatureC: input.temperature,
    dailyEnergyWh: checks.dailyEnergyWh,
    daysOfAutonomy: checks.daysOfAutonomy,
    generatorControlPoints: checks.generatorControlPoints,
    factors: {
      designMargin: checks.designMargin,
      maxDepthOfDischarge: checks.maxDepthOfDischarge,
      dailyDepthOfDischarge: checks.dailyDepthOfDischarge,
      temperatureDerate: { value: checks.temperature.factor, source: checks.temperature.source },
      usableFraction: assembly?.factors.usableFraction ?? null,
      endOfLifeFraction: assembly?.factors.endOfLifeFraction ?? null,
      coldCapacityFraction: assembly?.factors.coldCapacityFraction ?? null,
      continuousC: assembly?.factors.continuousC ?? null,
    },
    checks: { energyStorage: checks.energyStorage, dailyDepth: checks.dailyDepth, surge: checks.surge, current },
    cycleLife,
    governedBy,
    ratedAh,
    ratedAhOneDecimal: roundToOneDecimal(ratedAh),
    installedAh,
    headlineAh: Math.ceil(roundToOneDecimal(installedAh)),
    parallelStrings: parallel,
    warnings,
    notChecked,
    provisional: assembly === null ? checks.temperature.provisional : assembly.provisional,
    working: workingLines(checks, current, cycleLife, governedBy),
  };
}
