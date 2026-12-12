import "server-only";

import type { D1Database } from "@/lib/cloudflare-types";
import type { BatteryVisibility } from "@/lib/batteries/visibility";
import { getBatteryById } from "@/lib/batteries/queries";
import { getBatteryModuleTables } from "@/lib/batteries/module-tables";
import type { UpsSizingInput } from "@/lib/calculations/shared/ups-schema";
import type { UpsSizingResult } from "@/lib/calculations/shared/ups-sizing-types";
import { sizeUpsDuty, UpsSizingInputError } from "./sizing";

export { UpsSizingInputError } from "./sizing";

/**
 * Resolves one catalogue product through the caller's visibility, reads its module
 * tables and sizes the duty. A miss and an invisible row are the same refusal: no
 * existence signal across tenants.
 */
export async function sizeUpsFromCatalogue(
  db: D1Database,
  visibility: BatteryVisibility,
  input: UpsSizingInput,
): Promise<UpsSizingResult> {
  const found = await getBatteryById(db, visibility, input.batteryId);
  if (!found) {
    throw new UpsSizingInputError(`Battery ${input.batteryId} is not available`);
  }
  const rows = await getBatteryModuleTables(db, input.batteryId);
  const module = found.battery.lithium_module;
  return sizeUpsDuty(input, rows, {
    minC: module?.discharge_temp_min_c ?? null,
    maxC: module?.discharge_temp_max_c ?? null,
  });
}
