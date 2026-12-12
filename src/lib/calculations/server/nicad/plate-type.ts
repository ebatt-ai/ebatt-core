import "server-only";

import type { NicadPlateType } from "@/lib/calculations/shared/nicad-method";

/**
 * Sprint 2 — the EverExceed NiCd product-range to plate-type map (spec 2.4). An exact-string lookup:
 * no trimming, no case folding and no guessing from a model name. Anything unmatched, or no product,
 * is `unknown`, which the resolver sizes on the most cautious pocket plate curve.
 *
 * The EverExceed NiCd cells are being withdrawn from selection; the map stays so a saved project that
 * still names one by id is not sized on the wrong curve.
 */
const EVEREXCEED_RANGES: Readonly<Record<string, NicadPlateType>> = {
  "EBL Range": "L",
  "GN Series": "L",
  "GNZ Series": "M",
  "GNG Series": "H",
  "GNC Series": "sintered",
};

export function resolveNicadPlateType(
  manufacturerName: string | null | undefined,
  productRange: string | null | undefined,
): NicadPlateType {
  if (manufacturerName !== "EverExceed" || productRange == null) return "unknown";
  return EVEREXCEED_RANGES[productRange] ?? "unknown";
}
