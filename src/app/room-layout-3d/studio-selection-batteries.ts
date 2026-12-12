/**
 * EBATT-BUGFIX-1530 (#1530): the "Batteries in this cabinet" inputs in a studio selection.
 * Built on save, restored on reopen, and checked before the reopen redraw, so a save stores
 * every input inCabinetBatteryInputs reads. Pure, so the §8.A probes import it through
 * studio-selection.ts; FormState is type-only (the equipment-mode.ts rule).
 */
import type { StudioBatteriesInCabinet } from "@/lib/project-context/studio-batteries-schema";
import type { FormState } from "./DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, batteryEnclosureOf, inCabinetBatteryInputs, type EquipmentFormState } from "./equipment-mode";

type BatteryFieldKey =
  | "batteryWidth" | "batteryDepth" | "batteryHeight" | "batteryCount" | "batteryNominalVoltage" | "batteryWeightKg"
  | "batteryId" | "batteryModel" | "batteryManufacturer";

/** The top-level battery fields inCabinetBatteryInputs reads. Optional so the §8.A probes'
 *  Pick fixtures (no batteries) still typecheck; every studio caller passes the full FormState.
 *  An absent field reads as "", which fails the schema when the box is ticked. */
export type StudioBatteryFields = Partial<Pick<FormState, BatteryFieldKey>>;

type BatterySource = StudioBatteryFields & { equipment?: EquipmentFormState };

/** BATTID: the identity to store, last in the block. Nothing without a model: an id or manufacturer alone names nothing. */
function storedIdentity(form: BatterySource): Pick<StudioBatteriesInCabinet, "batteryId" | "model" | "manufacturer"> {
  if (!form.batteryModel) return {};
  return {
    ...(form.batteryId ? { batteryId: form.batteryId } : {}),
    model: form.batteryModel,
    ...(form.batteryManufacturer ? { manufacturer: form.batteryManufacturer } : {}),
  };
}

/** The block to spread into the stored equipment: {} when unticked (never false or null).
 *  Parsed as inCabinetBatteryInputs parses; an unparseable value fails the schema parse in
 *  buildStudioSelection, so the selection is null, like an out-of-range clearance.
 *  ENCLUI: `separateEnclosures` is stored only when "Separate enclosed cabinets" is chosen; NaN (typed "abc") fails the schema, so the selection is null.
 *  ENCLRACK: `separateRacks` is stored only when "Separate open racks" is chosen.
 *  BATTID: the identity last, only with a model (storedIdentity). */
export function storedBatteries(form: BatterySource): { batteriesInCabinet?: StudioBatteriesInCabinet } {
  const eq = form.equipment ?? INITIAL_EQUIPMENT_FORM;
  if (eq.batteriesInCabinet !== true) return {};
  const weight = form.batteryWeightKg ?? "";
  return {
    batteriesInCabinet: {
      // A non-member fails the schema parse, like storedEquipment's profileId.
      chemistry: (eq.batteryChemistry || null) as StudioBatteriesInCabinet["chemistry"],
      widthMm: Number(form.batteryWidth ?? ""),
      depthMm: Number(form.batteryDepth ?? ""),
      heightMm: Number(form.batteryHeight ?? ""),
      count: Number(form.batteryCount ?? ""),
      nominalVoltageV: Number(form.batteryNominalVoltage ?? ""),
      weightKg: weight.trim() === "" ? null : Number(weight),
      ...(batteryEnclosureOf(eq) === "separate" ? { separateEnclosures: {
        count: (eq.enclosureCount ?? "").trim() === "" ? null : Number(eq.enclosureCount) } } : {}),
      ...(batteryEnclosureOf(eq) === "racks" ? { separateRacks: true as const } : {}),
      ...storedIdentity(form),
    },
  };
}

/** The equipment form keys a stored block restores. No keys at all when the block is absent;
 *  the ENCLUI keys only when `separateEnclosures` is stored (never "in-cabinet").
 *  ENCLRACK: `batteryEnclosure: "racks"` only when `separateRacks` is stored. */
export function batteryEquipmentFields(
  b: StudioBatteriesInCabinet | undefined,
): Pick<EquipmentFormState, "batteriesInCabinet" | "batteryChemistry" | "batteryEnclosure" | "enclosureCount"> {
  if (!b) return {};
  const sep = b.separateEnclosures;
  return {
    batteriesInCabinet: true, batteryChemistry: b.chemistry ?? "",
    ...(sep ? { batteryEnclosure: "separate", enclosureCount: sep.count === null ? "" : String(sep.count) } : {}),
    ...(b.separateRacks ? { batteryEnclosure: "racks" as const } : {}),
  };
}

/** The top-level form fields a stored block restores (numbers to the form's strings). BATTID (J6): the identity
 *  keys are always returned, undefined when the block has none, so an older save never inherits the snapshot's model. */
export function batteryFormFields(b: StudioBatteriesInCabinet): Pick<FormState, BatteryFieldKey> {
  return {
    batteryWidth: String(b.widthMm),
    batteryDepth: String(b.depthMm),
    batteryHeight: String(b.heightMm),
    batteryCount: String(b.count),
    batteryNominalVoltage: String(b.nominalVoltageV),
    batteryWeightKg: b.weightKg === null ? "" : String(b.weightKg),
    batteryId: b.batteryId,
    batteryModel: b.model,
    batteryManufacturer: b.manufacturer,
  };
}

/** True when the box is ticked and inCabinetBatteryInputs rejects the battery fields. */
export function batteryInputsInvalid(form: BatterySource): boolean {
  const r = inCabinetBatteryInputs({
    equipment: form.equipment,
    batteryWidth: form.batteryWidth ?? "",
    batteryDepth: form.batteryDepth ?? "",
    batteryHeight: form.batteryHeight ?? "",
    batteryCount: form.batteryCount ?? "",
    batteryNominalVoltage: form.batteryNominalVoltage ?? "",
    batteryWeightKg: form.batteryWeightKg ?? "",
  });
  return r !== null && !r.ok;
}
