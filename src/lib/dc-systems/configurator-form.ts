/**
 * DC System Configurator form layer (EBATT-305 Sprint 1, spec §4.2):
 * form state, request-body builders, and validation for the wizard.
 * Client-safe — no `server-only`, no factor values; validation reuses
 * dcSystemCalculateInputSchema verbatim (zod per spec §2.5).
 */
import {
  dcSystemCalculateInputSchema,
  DC_TEMPERATURE_DEGREES_C,
  DC_DOD_PRESETS,
} from "@/lib/calculations/shared/dc-system-schemas";
import type {
  DcLoadInput,
  DcSystemCalculationInput,
  DcSystemDisplayOutputs,
} from "@/lib/calculations/shared/dc-system-types";
import type { DcSystemRecommendInput } from "@/lib/dc-systems/schemas";
import type {
  DcRecommendOptionPayload,
  DcRecommendedSystemPayload,
} from "@/lib/dc-systems/types";
import { DC_DELIVERY_LOCATIONS } from "@/lib/dc-systems/delivery-locations";

/** Re-exported so the Sprint 3 env form has one vocabulary import site. */
export { DC_TEMPERATURE_DEGREES_C, DC_DOD_PRESETS };

/** Catalog voltages — 24 V x 481 / 48 V x 686 / 108 V x 1,016 rows
 *  (EBATT-304 §2.1). A Select vocabulary, not a free number. */
export const DC_CATALOG_VOLTAGES = [24, 48, 108] as const;

/** One builder row. NumberInput's empty state is "" (NumberInput.tsx L7);
 *  start/stop are deliberately absent — the engine ignores them (§1.3-3). */
export interface DcLoadFormRow {
  id: number;
  isContinuous: boolean;
  powerWatts: number | "";
  durationMinutes: number | "";
}

export interface DcConfiguratorFormState {
  loads: DcLoadFormRow[];
  nominalBatteryVoltage: number;
  depthOfDischargePercent: number;
  batteryTemperatureDegreesC: number;
  futureGrowthContingencyPercent: number | "";
  designMarginPercent: number | "";
  rechargeRatePercent: number | "";
  deliveryLocationId: string; // "" = no delivery estimate (explicit state)
}

/** §2.3 defaults: 48 V, Optimum 85, 25 °C, 10/10/10, no delivery, one
 *  empty continuous row (id 1) — incomplete-by-design until filled. */
export function defaultFormState(): DcConfiguratorFormState {
  return {
    loads: [{ id: 1, isContinuous: true, powerWatts: "", durationMinutes: "" }],
    nominalBatteryVoltage: 48,
    depthOfDischargePercent: 85,
    batteryTemperatureDegreesC: 25,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 10,
    rechargeRatePercent: 10,
    deliveryLocationId: "",
  };
}

/** Exactly-one-continuous, enforced structurally: marking `id` continuous
 *  unmarks every other row. If `id` matches no row, no row is continuous —
 *  the UI only passes real ids, and validateForm catches that state. */
export function setContinuousRow(loads: DcLoadFormRow[], id: number): DcLoadFormRow[] {
  return loads.map((row) => ({ ...row, isContinuous: row.id === id }));
}

/** null while any numeric field is still "" — the hook treats null as
 *  "form incomplete, stay idle". */
export function buildCalculationInput(
  state: DcConfiguratorFormState,
): DcSystemCalculationInput | null {
  const loads: DcLoadInput[] = [];
  for (const row of state.loads) {
    if (row.powerWatts === "" || row.durationMinutes === "") return null;
    loads.push({
      isContinuous: row.isContinuous,
      powerWatts: row.powerWatts,
      durationMinutes: row.durationMinutes,
    });
  }
  if (
    state.futureGrowthContingencyPercent === "" ||
    state.designMarginPercent === "" ||
    state.rechargeRatePercent === ""
  ) {
    return null;
  }
  return {
    nominalBatteryVoltage: state.nominalBatteryVoltage,
    futureGrowthContingencyPercent: state.futureGrowthContingencyPercent,
    designMarginPercent: state.designMarginPercent,
    batteryTemperatureDegreesC: state.batteryTemperatureDegreesC,
    depthOfDischargePercent: state.depthOfDischargePercent,
    rechargeRatePercent: state.rechargeRatePercent,
    loads,
  };
}

export interface DcConfiguratorValidation {
  valid: boolean;
  /** keyed by row id — e.g. "Power must be greater than 0" */
  loadErrors: Record<number, string>;
  /** keyed by env field name */
  envErrors: Record<string, string>;
  /** cross-field, e.g. "Exactly one continuous load is required" */
  formError: string | null;
}

const ENV_PERCENT_FIELDS = [
  "futureGrowthContingencyPercent",
  "designMarginPercent",
  "rechargeRatePercent",
] as const;

/** Structural completeness + dcSystemCalculateInputSchema.safeParse with
 *  Zod issues mapped back to rows/fields — one validation source, shared
 *  verbatim with the server (plan D2, two stages). */
export function validateForm(state: DcConfiguratorFormState): DcConfiguratorValidation {
  const loadErrors: Record<number, string> = {};
  const envErrors: Record<string, string> = {};
  let formError: string | null = null;

  // Stage 1 — structural completeness: "" fields cannot build an input object.
  for (const row of state.loads) {
    if (row.powerWatts === "") loadErrors[row.id] = "Power is required";
    else if (row.durationMinutes === "") loadErrors[row.id] = "Duration is required";
  }
  for (const field of ENV_PERCENT_FIELDS) {
    if (state[field] === "") envErrors[field] = "Required";
  }
  if (Object.keys(loadErrors).length > 0 || Object.keys(envErrors).length > 0) {
    return { valid: false, loadErrors, envErrors, formError };
  }

  // Stage 2 — schema validation (input is non-null here; guard for types).
  const input = buildCalculationInput(state);
  if (input === null) {
    return { valid: false, loadErrors, envErrors, formError: "Form incomplete" };
  }
  const parsed = dcSystemCalculateInputSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const [head, idx] = issue.path;
      const row = typeof idx === "number" ? state.loads[idx] : undefined;
      if (head === "loads" && row) {
        loadErrors[row.id] = issue.message;
      } else if (head !== "loads" && typeof head === "string" && head in state) {
        envErrors[head] = issue.message;
      } else {
        // ["loads"] (the exactly-one-continuous refine) and anything
        // unmapped route here — never silently dropped (plan F-C).
        formError = issue.message;
      }
    }
  }
  const valid =
    parsed.success &&
    Object.keys(loadErrors).length === 0 &&
    Object.keys(envErrors).length === 0 &&
    formError === null;
  return { valid, loadErrors, envErrors, formError };
}

/** The exact /recommend body. landedCostCurrency pinned "USD" (§1.3-4);
 *  delivery and deliveryCountry included only when a location is selected. */
export function buildRecommendBody(
  state: DcConfiguratorFormState,
): DcSystemRecommendInput | null {
  const calculation = buildCalculationInput(state);
  if (calculation === null) return null;
  const location = DC_DELIVERY_LOCATIONS.find(
    (l) => l.id === state.deliveryLocationId,
  );
  return {
    calculation,
    landedCostCurrency: "USD",
    ...(location
      ? {
          delivery: {
            latitudeDeg: location.latitudeDeg,
            longitudeDeg: location.longitudeDeg,
          },
          deliveryCountry: location.countryCode,
        }
      : {}),
  };
}

/** Client-side type of the /recommend result (EBATT-304 §4.6 response —
 *  that interface lives inline in the route and is not exported).
 *
 *  EBATT-462 Sprint 4: `requirement` widened to DcSystemDisplayOutputs so the
 *  engine's sub-floor temperature disclosure survives this boundary. `warnings`
 *  is OPTIONAL here — not required as it is on the engine's DcSystemDemandResult
 *  — per spec §5.0-F: a render boundary cannot distinguish an absent array from
 *  an empty one, so requiring it would buy no assertion. */
export interface DcRecommendApiResult {
  requirement: DcSystemDisplayOutputs;
  recommendation: {
    cheapest: DcRecommendedSystemPayload | null;
    smallest: DcRecommendOptionPayload | null;
    candidateCount: number;
    deliveryEstimated: boolean;
    /** EBATT-678: up to 5 ranked options. Absent on results saved or produced
     *  before EBATT-678, and on configureDcSystem AI tool results produced before EBATT-698. */
    options?: DcRecommendOptionPayload[];
    /** EBATT-678 A4: the market the server filtered by; null/absent = none. */
    deliveryCountry?: string | null;
  };
  skippedOriginRows: number;
}
