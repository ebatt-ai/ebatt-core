/**
 * EBATT-555 (#1240): the ventilation design temperature the Studio's Safety panel opens
 * with. Pure, so the §8.A probe imports it (as studio-selection.ts).
 *
 * The corrected airflow rises with temperature (ventilation-design.ts:39, :94-95), so the
 * design case is the site maximum — what the H₂ venting calculator opens with
 * (calculator-hydrate.ts:412-416) and the IEEE 485 vent form prefills
 * (CosmicIEEE485SizingCalculator.tsx:771-772). Without a site range, the ambient the saved
 * H₂ venting form was calculated at. A held value over the saved form, as openH2VentForm.
 */
import { restorableH2VentInputs } from "@/lib/project-context/calculator-hydrate";
import type { TemperatureRange } from "@/lib/project-context/types";

/** The panel's value when the project holds neither (its only value before EBATT-555). */
export const DEFAULT_VENTILATION_TEMPERATURE_C = 25;

export type VentilationTemperatureSource = "siteMax" | "h2Ambient";

export interface ProjectVentilationTemperature {
  temperatureC: number;
  source: VentilationTemperatureSource;
}

/** The hint under the field, after "From the project: ". */
export const VENTILATION_TEMPERATURE_SOURCE_LABELS: Record<VentilationTemperatureSource, string> = {
  siteMax: "site maximum temperature",
  h2Ambient: "ambient temperature of the saved H₂ venting calculation",
};

/**
 * The project's ventilation design temperature; null when it holds neither a site range nor
 * a restorable H₂ venting form. Never throws. A held value outside the route's −40…60 °C is
 * returned as held: the route's 400 then shows in the panel's alert, never a silent default.
 */
export function ventilationTemperatureFromProject(
  temperatureRangeC: TemperatureRange | null | undefined,
  h2VentResult: unknown,
): ProjectVentilationTemperature | null {
  const siteMax = temperatureRangeC?.max;
  if (typeof siteMax === "number" && Number.isFinite(siteMax)) {
    return { temperatureC: siteMax, source: "siteMax" };
  }
  const ambient = Number.parseFloat(restorableH2VentInputs(h2VentResult)?.ambientTemp ?? "");
  return Number.isFinite(ambient) ? { temperatureC: ambient, source: "h2Ambient" } : null;
}
