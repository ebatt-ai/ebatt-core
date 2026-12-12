/**
 * Frontend API client for server-side calculations.
 * Wraps fetch calls to /api/v1/calculate/* endpoints.
 */
import type {
  IEEE485Result,
  HydrogenVentingResult,
  LoadStep,
  ApiSuccessResponse,
  ApiErrorResponse,
} from "@/lib/calculations/shared/types";
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";

type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

/**
 * `status` is the HTTP status of the response, hoisted out of the try so it
 * survives a non-JSON body too. Callers use it to tell an enforcement refusal
 * (429 — the anonymous free-use quota, EBATT-363) apart from an ordinary
 * validation error. It is `undefined` when the fetch itself never completed.
 */
async function fetchApi<T>(
  endpoint: string,
  body: unknown,
): Promise<{ result: T | null; error: string | null; status?: number }> {
  let status: number | undefined;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    status = response.status;

    const data = (await response.json()) as ApiResponse<T>;

    if (!data.success) {
      return { result: null, error: data.error.message, status };
    }

    return { result: data.result, error: null, status };
  } catch (err) {
    return {
      result: null,
      error: err instanceof Error ? err.message : "Network error",
      status,
    };
  }
}

export interface IEEE485CalculateParams {
  loads: LoadStep[];
  batteryType: string;
  temperature: number;
  /**
   * EBATT-914: optional. A lithium request leaves it `undefined` while the
   * margin is untouched so the route marks the resolved 10 %/15 % as "default";
   * `JSON.stringify` drops an `undefined` value (fetchApi, :30 above).
   */
  designMargin?: number;
  systemVoltage: number;
  /**
   * EBATT-413: optional aging-factor override, 1.0-2.0. Mirrors
   * `ieee485InputSchema.agingFactor` (shared/schemas.ts:36, added by #638) and
   * reaches the engine as `agingFactorOverride` (engine-ieee485.ts:235).
   *
   * Omitting it keeps the per-chemistry default. `JSON.stringify` drops an
   * `undefined` value (fetchApi, :30 above), so a caller that never sets this
   * sends the same five-key body it sent before this field existed.
   */
  agingFactor?: number;
  /**
   * EBATT-441 Sprint 5. The four ADR-019 voltage-window inputs, mirroring
   * `ieee485InputSchema` (shared/schemas.ts:49-54). All optional:
   * `JSON.stringify` drops an `undefined` value (fetchApi, :30 above), so a
   * caller that leaves the controls blank sends the same body it sent before
   * this sprint — the Journey A contract, asserted at runtime by spec §8.A RA-1.
   *
   * `cableVoltageDrop` is deliberately absent: no UI control for it ships in
   * this spec, and it carries `.default(0)` server-side (schemas.ts:56).
   */
  endOfDischargeVoltage?: number;
  equalizeVoltage?: number;
  minOperatingVoltage?: number;
  maxChargeVoltage?: number;
  /**
   * EBATT-454. Catalogue battery id of the selected model, when one is selected
   * from the CATALOGUE (never a user-created battery — spec §3.4). An id only:
   * the discharge curve and the construction class are resolved server-side, so
   * a client cannot supply a number a customer procures against (spec §4.4).
   */
  batteryId?: number;
  /**
   * EBATT-914 / ADR-077. The LFP-1 request object, sent only when
   * `batteryType` is `"lithium"`. Type-only import: no runtime code or zod
   * enters the client bundle. `undefined` is dropped by `JSON.stringify`.
   */
  lithium?: LithiumSizingQuery;
}

export async function calculateIEEE485(
  params: IEEE485CalculateParams,
): Promise<{ result: IEEE485Result | null; error: string | null; status?: number }> {
  return fetchApi<IEEE485Result>("/api/v1/calculate/ieee485", params);
}

export interface H2VentingCalculateParams {
  batteryType: string;
  chargingMethod: string;
  numCells: number;
  capacityC10: number;
  targetConcentration?: number;
  roomVolume?: number;
  batteryVolume?: number;
  heightDifference?: number;
  temperatureDifference?: number;
}

export async function calculateH2Venting(
  params: H2VentingCalculateParams,
): Promise<{ result: HydrogenVentingResult | null; error: string | null; status?: number }> {
  return fetchApi<HydrogenVentingResult>("/api/v1/calculate/h2-venting", params);
}
