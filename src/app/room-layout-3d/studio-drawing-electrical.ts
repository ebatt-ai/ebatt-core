/**
 * DISTSWUI (EBATT-631): the DrawingsPanel `electrical` input, extracted verbatim from the RoomLayout3DClient.tsx
 * literal (:1288-1312 on 08674392) so the studio client does not grow (house rule). Pure.
 */
import type { BomVoltageWindow, ElectricalInputs } from "@/lib/drawings/bom-rows";
import type { ProjectContext } from "@/lib/project-context/types";

/** All 15 ElectricalInputs keys, in the literal's order, from the project's snapshot and selection. IEEE-485 sizing
 *  inputs are not available at this mount, so they print "by vendor" (null; EBATT-257). `voltageWindow` is OMITTED
 *  when absent, never null (EBATT-441: a present null rotates every project's drawing-set inputsHash). */
export function studioDrawingElectrical(project: ProjectContext, voltageWindow: BomVoltageWindow | undefined): ElectricalInputs {
  const battery = project.selectedBattery;
  const snapshot = battery?.snapshot;
  return {
    systemVoltageV: project.systemVoltageV ?? null,
    capacityAh: snapshot?.capacityAh ?? null,
    weightKg: snapshot?.weightKg ?? null,
    model: snapshot?.model ?? null,
    manufacturer: snapshot?.manufacturer ?? null,
    chemistry: snapshot?.chemistry ?? null,
    quantity: battery?.quantity ?? null,
    blockVoltageV: snapshot?.blockVoltageV ?? null,
    cellCount: snapshot?.cellCount ?? null,
    seriesGroups: battery?.seriesGroups ?? null,
    parallelGroups: battery?.parallelGroups ?? null,
    cellsInSeries: null,
    designMargin: null,
    agingFactor: null,
    temperatureCorrection: null,
    ...(voltageWindow ? { voltageWindow } : {}),
  };
}
