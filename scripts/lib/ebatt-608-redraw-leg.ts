/**
 * EBATT-608 §8.A leg RA-608j (the probe pair's helper, split out to keep
 * verify-ebatt-608-equipment-persist-runtime.ts under 300 lines). Runs the reopen redraw
 * decision over the selection the Worker stored and the live catalogue rows. No network
 * call and no write: the inputs come from RA-608b (GET), RA-608d (hydrate) and RA-608e (rows).
 */
import {
  EQUIPMENT_INPUTS_NOT_SAVED_NOTICE, equipmentRedrawDecision, missingComponentsNotice,
  type EquipmentRedraw, type EquipmentRedrawSource,
} from "../../src/app/room-layout-3d/studio-selection";
import { INITIAL_EQUIPMENT_FORM } from "../../src/app/room-layout-3d/equipment-mode";
import type { PowerComponentInput } from "../../src/lib/components/types";

/** An id no catalogue carries: the "a saved component left the catalogue" case. */
const RETIRED_MODULE = "ebatt-608-retired-module";

/**
 * The four RA-608j cases. Returns [allOk, detail]; the detail names every failing case with
 * the decision it got. `stored` is the RA-608b GET's studioSelection; `form` is the reopened
 * studio's equipment form (room + designMode equipment + the RA-608d equipment).
 */
export function redrawLegJ(
  stored: unknown, form: EquipmentRedrawSource, rows: PowerComponentInput[],
): [boolean, string] {
  const ready = { status: "ready", components: rows } as const;
  const retired = { ...form, equipment: { ...(form.equipment ?? INITIAL_EQUIPMENT_FORM), moduleComponentId: RETIRED_MODULE } };
  const preEquipment: Record<string, unknown> = typeof stored === "object" && stored !== null ? { ...stored } : {};
  delete preEquipment.equipment;
  const cases: Array<[string, EquipmentRedraw | null, EquipmentRedraw]> = [
    ["ready rows", equipmentRedrawDecision(stored, form, ready), { kind: "run" }],
    ["retired module", equipmentRedrawDecision(stored, retired, ready),
      { kind: "blocked", notice: missingComponentsNotice([RETIRED_MODULE]) }],
    ["loading", equipmentRedrawDecision(stored, form, { status: "loading", components: [] }), { kind: "wait" }],
    ["no equipment block", equipmentRedrawDecision(preEquipment, form, ready),
      { kind: "blocked", notice: EQUIPMENT_INPUTS_NOT_SAVED_NOTICE }],
  ];
  const failed = cases.filter(([, got, want]) => JSON.stringify(got) !== JSON.stringify(want));
  return [failed.length === 0, failed.map(([label, got]) => `${label}: got ${JSON.stringify(got)}`).join("; ")];
}
