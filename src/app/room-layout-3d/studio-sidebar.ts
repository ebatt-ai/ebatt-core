/**
 * EBATT-628 (UNIFIED): the Design Studio sidebar's two choices, as pure functions. The user picks Equipment on/off
 * and, with Equipment off, a battery enclosure; designMode (stored, the dispatcher's key, the mode-keep key) is
 * derived from them at write time. FormState is type-only (the rack-mode.ts rule).
 * CHG-1 rule: the equipment rack is the charger. The CHG-1 placeholder shows exactly when the enclosed-cabinet
 * controls render; Equipment on hides it and keeps includeCharger, which the equipment path never reads.
 */
import { isVrlaChemistry } from "@/lib/spatial/clearance-presets";
import { batteryEnclosureOf } from "./equipment-mode";
import type { FormState } from "./DesignFormPanel";
import type { DesignMode } from "./rack-mode";

export type BatteryOnlyMode = NonNullable<FormState["batteryOnlyMode"]>;
export type BatteryLayout = BatteryOnlyMode | "dc";

/** The three gates DesignFormPanel reads: rackModeEnabled, equipmentModeEnabled, a held DC send. */
export interface StudioGates { modeControls: boolean; equipment: boolean; dcHeld: boolean }
export interface StudioChoices { equipment: boolean; layout: BatteryLayout }

/** The mode whose controls render: DesignFormPanel.tsx:174-180's both-conditions rules. */
export function renderedMode(form: Pick<FormState, "designMode">, g: StudioGates): DesignMode {
  if (form.designMode === "dc" && g.dcHeld) return "dc";
  if (form.designMode === "equipment" && g.equipment) return "equipment";
  if (form.designMode === "rack" && g.modeControls) return "rack";
  return "cabinet";
}

export function studioChoicesOf(
  form: Pick<FormState, "designMode" | "batteryOnlyMode">, g: StudioGates,
): StudioChoices {
  const m = renderedMode(form, g);
  return m === "equipment" ? { equipment: true, layout: form.batteryOnlyMode ?? "cabinet" } : { equipment: false, layout: m };
}

export const deriveDesignMode = (c: StudioChoices): DesignMode => (c.equipment ? "equipment" : c.layout);

/** The Equipment toggle's patch: on remembers the battery-only mode it leaves; off returns to it. */
export function withEquipment(
  form: Pick<FormState, "designMode" | "batteryOnlyMode">, on: boolean,
): Partial<FormState> {
  if (on) {
    if (form.designMode === "equipment") return {};
    const left = form.designMode === "cabinet" || form.designMode === "rack" ? form.designMode : form.batteryOnlyMode;
    return { designMode: "equipment", ...(left ? { batteryOnlyMode: left } : {}) };
  }
  return form.designMode === "equipment" ? { designMode: form.batteryOnlyMode ?? "cabinet" } : {};
}

/** The Battery enclosure select's patch (Equipment off). */
export const withBatteryLayout = (layout: BatteryLayout): Partial<FormState> => ({ designMode: layout });

/** CHG-1: shown exactly when the enclosed-cabinet controls render (the cabinet branch of the Cabinet box, Sprint 3). */
export const chargerPlaceholderShown = (form: Pick<FormState, "designMode">, g: StudioGates): boolean =>
  renderedMode(form, g) === "cabinet";

/** EBATT-826: the vrla/enclosure pair DesignFormPanel hands to StudioClearancesSection. In equipment
 *  mode the batteries sit in the equipment cabinet (ADR-039), so the cl. 10.3.1 enclosure surface is
 *  open — but only for the in-cabinet layout, and the chemistry is the equipment block's own select
 *  (a warn-only surface stays silent on unknown chemistry). Cabinet, rack and DC modes are unchanged. */
export function clearanceWarningProps(
  form: Pick<FormState, "designMode" | "batteryChemistry" | "equipment">,
  g: StudioGates,
  hydratedChemistry?: string | null,
): { vrla: boolean; enclosure: boolean } {
  const mode = renderedMode(form, g);
  const enclosure = mode === "cabinet" ||
    (mode === "equipment" && form.equipment?.batteriesInCabinet === true &&
      batteryEnclosureOf(form.equipment) === "in-cabinet");
  const chemistry = mode === "equipment"
    ? form.equipment?.batteryChemistry
    : (form.batteryChemistry ?? hydratedChemistry);
  return { vrla: isVrlaChemistry(chemistry), enclosure };
}
