/**
 * The recommendation tools' input basis (EBATT-936, item W1_2).
 *
 * A selection value comes from the caller's request or the project record, never from a
 * literal here. When one is absent the tool returns a refusal carrying EBATT-923's
 * `MissingEntry[]` instead of a battery (ADR-0016). Pure: no I/O, no clock, no model.
 */
import type { BatteryChemistry } from "@/lib/batteries/schemas";
import type { ProjectContext } from "@/lib/project-context/types";
import { SELECTION_CONTRACT } from "./contracts/selection";
import {
  computeMissing,
  evaluateReadiness,
  resolveChemistry,
  type ReadinessRecord,
} from "./missing";
import type { ContractContext, MissingEntry } from "./types";

/** The four values the selection input needs, exactly as supplied (null = not given). */
export interface SelectionRequest {
  readonly systemVoltage: number | null;
  readonly chemistry: BatteryChemistry | null;
  readonly requiredCapacityAh: number | null;
  readonly dischargeTimeMinutes: number | null;
}

/** The complete input when `ready` is true; the engine receives exactly these values. */
export interface SelectionInputReady {
  readonly systemVoltage: number;
  readonly chemistry: BatteryChemistry;
  readonly requiredCapacityAh: number;
  readonly dischargeTimeMinutes: number;
}

export interface SelectionRefusal {
  readonly ready: false;
  /** `sizing`: the project cannot size yet. `selection`: this request lacks a value. */
  readonly source: "sizing" | "selection";
  readonly missing: MissingEntry[];
}

export type SelectionReadiness =
  | { readonly ready: true; readonly input: SelectionInputReady }
  | SelectionRefusal;

/** The tool output on a refusal; it fits the existing `NeedsInput` card contract. */
export interface RecommendationRefusal {
  readonly needsInput: true;
  readonly source: "sizing" | "selection";
  readonly missing: string[];
  readonly entries: MissingEntry[];
  /** Model-facing instruction, and the shipped `NeedsInput.error` field. */
  readonly error: string;
}

const positive = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

function requestRecord(request: SelectionRequest): ReadinessRecord {
  const systemVoltage = positive(request.systemVoltage);
  const dischargeTimeMinutes = positive(request.dischargeTimeMinutes);
  return {
    values: {
      ...(systemVoltage == null ? {} : { systemVoltageV: systemVoltage }),
      ...(request.chemistry == null ? {} : { chemistryPreference: request.chemistry }),
      ...(dischargeTimeMinutes == null ? {} : { backupTimeMinutes: dischargeTimeMinutes }),
    },
    ieee485RequiredAh: positive(request.requiredCapacityAh),
  };
}

export function selectionReadiness(
  request: SelectionRequest,
  project: ProjectContext | null,
): SelectionReadiness {
  const systemVoltage = positive(request.systemVoltage);
  const requiredCapacityAh = positive(request.requiredCapacityAh);
  const dischargeTimeMinutes = positive(request.dischargeTimeMinutes);
  const resolved = resolveChemistry(request.chemistry);
  const ctx: ContractContext = {
    method: "selection",
    batteryType: resolved?.batteryType ?? null,
    systemVoltage,
  };
  const missing = computeMissing(SELECTION_CONTRACT, requestRecord(request), ctx);
  if (!missing.every((entry) => entry.defaultable)) {
    if (project) {
      const sizing = evaluateReadiness(project);
      if (!sizing.ready) return { ready: false, source: "sizing", missing: sizing.missing };
    }
    return {
      ready: false,
      source: "selection",
      // The end-of-discharge default is per chemistry; with no chemistry it is not an offer.
      missing: resolved ? missing : missing.filter((entry) => entry.key !== "endVoltagePerCell"),
    };
  }
  // Every non-optional entry is satisfied; positive() above is what makes each value present.
  if (
    systemVoltage == null ||
    request.chemistry == null ||
    requiredCapacityAh == null ||
    dischargeTimeMinutes == null
  ) {
    throw new Error("selectionReadiness: contract reports ready but a required value is absent");
  }
  return {
    ready: true,
    input: {
      systemVoltage,
      chemistry: request.chemistry,
      requiredCapacityAh,
      dischargeTimeMinutes,
    },
  };
}

export function recommendationRefusal(refusal: SelectionRefusal): RecommendationRefusal {
  const show = (entry: MissingEntry): string =>
    `${entry.key}${entry.unit ? ` (${entry.unit})` : ""}`;
  const required = refusal.missing.filter((entry) => !entry.defaultable);
  const offers = refusal.missing.filter((entry) => entry.defaultable);
  const where =
    refusal.source === "sizing" ? "The project cannot be sized yet" : "The selection is missing inputs";
  const offerText = offers.length > 0
    ? ` Defaultable offers with their sources: ${offers
        .map((entry) => `${show(entry)} — ${entry.defaultSource ?? "named default"}`)
        .join("; ")}.`
    : "";
  return {
    needsInput: true,
    source: refusal.source,
    // The card and the model ask for the required gaps; the offers ride in `entries`.
    missing: required.map((entry) => entry.key),
    entries: refusal.missing,
    error:
      `${where}: ${required.map(show).join(", ")}. Ask the user for each missing input by name and ` +
      "unit; never fill a value the user did not give." + offerText +
      " A defaultable entry may be used only after the user accepts it with its source stated.",
  };
}
