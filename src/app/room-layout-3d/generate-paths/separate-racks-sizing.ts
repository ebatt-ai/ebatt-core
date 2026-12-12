/**
 * ENCLRACK (EBATT-626): the "Separate open racks" sizing request. POST /api/v1/racks/optimize is anonymous and
 * deliberately unmetered (route.ts:6-8, :59), so it runs before any metered POST (DP-R4). The body, the family filter
 * and the empty-result error are rack mode's; the top configuration after the filter is placed (DP-R3). A non-OK
 * response throws, as rack-generate.ts does, for the caller's catch (abort and latest-wins stay the caller's).
 */
import type { SeparateRackSet } from "@/lib/3d/separate-racks";
import type { RackConfigResult } from "@/lib/calculations/shared/rack-config-types";
import type { CabinetRow } from "@/lib/cabinets/types";
import { buildRackOptimizeBody, filterConfigs, formatPruneSummary, type ValidatedRackInputs } from "../rack-mode";
import type { FormState } from "../DesignFormPanel";
import { accessFailure, type LayoutErrorCta } from "./generate-context";

/** Byte-equal to rack-generate.ts:87 (a module-private literal there; not reworded). */
export const RACK_FRAME_MISSING_ERROR = "Rack family no longer in catalog — regenerate.";

export type RackSizing = { ok: true; set: SeparateRackSet } | { ok: false; error: string; cta?: LayoutErrorCta };

export async function sizeSeparateRacks(
  inputs: ValidatedRackInputs, voltageDc: number, form: Pick<FormState, "sectorPreset" | "rackFrameId">,
  rackFrames: readonly CabinetRow[], signal: AbortSignal,
): Promise<RackSizing> {
  const res = await fetch("/api/v1/racks/optimize", {
    method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", cache: "no-store",
    body: JSON.stringify(buildRackOptimizeBody(inputs, voltageDc, form.sectorPreset)), signal,
  });
  const denied = accessFailure(res, "layouts");
  if (denied) return { ok: false, error: denied.message, cta: denied.cta };
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error?.message ?? `Request failed (${res.status})`);
  }
  const data = await res.json();
  if (!data.success || !data.result) throw new Error(data.error?.message ?? "No layout result returned");
  const result = data.result as RackConfigResult;
  const config = filterConfigs(result.candidates, form.rackFrameId)[0];
  if (!config) return { ok: false, error: `No feasible rack configuration — ${formatPruneSummary(result.stats)}` };
  const frame = rackFrames.find((r) => r.id === config.frameId);
  return frame ? { ok: true, set: { config, frame } } : { ok: false, error: RACK_FRAME_MISSING_ERROR };
}
