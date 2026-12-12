/**
 * CYC-1 battery call — EBATT-944 Sprint 2, extended by EBATT-952 Sprint 1
 *
 * Turns one Quick Design scenario basis into an ADR-078 CYC-1 body and projects
 * the result into scalars the route and the simulation can carry. The sizing
 * arithmetic lives in `sizeRaps`; this module only maps inputs and units.
 */

import "server-only";

import { LITHIUM_DEFAULTS } from "@/lib/calculations/shared/lithium-defaults";
import { RAPS_DEFAULTS } from "@/lib/calculations/shared/raps-defaults";
import {
  RapsSizingInputError,
  type RapsChemistry,
  type RapsSizingQuery,
} from "@/lib/calculations/shared/raps-types";
import { sizeRaps } from "@/lib/calculations/server/raps/size-raps";
import type {
  QuickDesignBatterySizing,
  QuickDesignCyclingInputs,
  QuickDesignInput,
} from "./types";
import {
  buildScenarioBases,
  type QuickDesignScenarioBasis,
} from "./scenario-bases";
import { selectVoltage } from "./sizing-rules";

/** The CYC-1 inputs a Quick Design request may carry (EBATT-952 §4.2). */
export interface QuickDesignCycOptions {
  chemistry?: RapsChemistry;
  cycling?: QuickDesignCyclingInputs;
}

/** Amendment 3: the battery's daily share of the load. */
function batteryShareOf(basis: QuickDesignScenarioBasis): number {
  return (basis.autonomyHours * basis.autonomyFraction) / 24;
}

/** The 24-step daily load the battery bank supplies, scaled by its share. */
function buildCycDailyLoad(
  basis: QuickDesignScenarioBasis,
  batteryShare: number,
): RapsSizingQuery["dailyLoad"] {
  const dailyLoad = basis.scaledSummerLoads
    .map((kw, hour) => ({
      startMinute: hour * 60,
      endMinute: (hour + 1) * 60,
      watts: kw * 1000 * Math.min(batteryShare, 1),
    }))
    .filter((step) => step.watts > 0);
  if (dailyLoad.length === 0) {
    throw new RapsSizingInputError(
      "daily load is empty: the quick design has no positive load step",
    );
  }
  return dailyLoad;
}

/** The entered daily depth, or CYC-1's recorded 0.8 for lithium only (FX-6). */
function resolveCycDailyDepth(
  chemistry: RapsChemistry,
  cycling: QuickDesignCyclingInputs,
): number {
  const dailyDepth =
    cycling.dailyDepthOfDischargeLimit ??
    (chemistry === "lithium" ? RAPS_DEFAULTS.lithiumUsableFraction : undefined);
  if (dailyDepth === undefined) {
    throw new RapsSizingInputError(
      "dailyDepthOfDischargeLimit is required for lead-acid",
    );
  }
  return dailyDepth;
}

/** ADR-078 rule 4 + amendment 3: the CYC-1 body for one quick-design scenario. */
export function buildQuickDesignCycBody(
  basis: QuickDesignScenarioBasis,
  options: QuickDesignCycOptions = {},
): RapsSizingQuery {
  const chemistry = options.chemistry ?? "lithium";
  const cycling = options.cycling ?? {};
  const batteryShare = batteryShareOf(basis);
  const common: RapsSizingQuery = {
    chemistry,
    systemVoltage: selectVoltage(basis.peakLoadKW),
    temperature: basis.designTemperatureC,
    dailyLoad: buildCycDailyLoad(basis, batteryShare),
    daysOfAutonomy: Math.max(batteryShare, 1),
    dailyDepthOfDischargeLimit: resolveCycDailyDepth(chemistry, cycling),
    ...(cycling.maxDepthOfDischarge !== undefined
      ? { maxDepthOfDischarge: cycling.maxDepthOfDischarge }
      : {}),
    ...(cycling.cycleLife !== undefined ? { cycleLife: cycling.cycleLife } : {}),
    ...(cycling.designLifeYears !== undefined
      ? { designLifeYears: cycling.designLifeYears }
      : {}),
  };
  if (chemistry === "lithium") {
    if (cycling.ratedAh100h !== undefined) {
      throw new RapsSizingInputError("ratedAh100h is lead-acid only.");
    }
    return { ...common, lithium: { cellChemistry: "LFP" } };
  }
  return { ...common, ratedAh100h: cycling.ratedAh100h };
}

/** One CYC-1 battery; called by the route now and by OD-38 check B later. */
export function sizeQuickDesignBattery(
  basis: QuickDesignScenarioBasis,
  options: QuickDesignCycOptions = {},
): QuickDesignBatterySizing {
  const result = sizeRaps(buildQuickDesignCycBody(basis, options));
  // A lead-acid unit is a parallel string; a lithium unit stays the 100 Ah rack.
  const nBatt =
    result.chemistry === "lithium"
      ? Math.max(1, Math.ceil(result.installedAh / LITHIUM_DEFAULTS.rackAh))
      : Math.max(1, result.parallelStrings ?? 1);
  return {
    methodVersion: result.methodVersion,
    standard: result.standard,
    governingCheck: result.governedBy,
    designTemperatureC: result.temperatureC,
    systemVoltage: result.systemVoltage,
    installedAh: result.installedAh,
    batteryKWh: (result.installedAh * result.systemVoltage) / 1000,
    nBatt,
    // 1 − 0.8 is 0.19999999999999996 in IEEE-754; fix the six decimals so the
    // engine floor stays the exact figure the old literal carried.
    socMin: Number((1 - result.factors.maxDepthOfDischarge.value).toFixed(6)),
    batteryShare: batteryShareOf(basis),
    designMarginNote: result.working.designMarginNote ?? null,
    provisional: result.provisional,
    warnings: [...result.warnings],
    notChecked: [...result.notChecked],
    chemistry: result.chemistry,
    autonomyHours: basis.autonomyHours,
    ratedAh100h:
      result.chemistry === "lithium"
        ? null
        : (options.cycling?.ratedAh100h ?? null),
    cycling: result,
  };
}

/** The three budget batteries, in `SCENARIO_ORDER`. */
export function sizeQuickDesignBatteries(
  input: QuickDesignInput,
): readonly [
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
] {
  const { bases } = buildScenarioBases(input);
  const options: QuickDesignCycOptions = {
    chemistry: input.chemistry,
    cycling: input.cycling,
  };
  return [
    sizeQuickDesignBattery(bases[0], options),
    sizeQuickDesignBattery(bases[1], options),
    sizeQuickDesignBattery(bases[2], options),
  ];
}
