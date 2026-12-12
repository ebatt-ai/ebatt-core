/**
 * EBATT-684 Sprint 4 (spec §4.8): the Design Studio's Equipment form pre-filled from an escalated
 * standard system's stored productRefs. Pure arithmetic on the stored snapshot; no I/O, no invented
 * figures. `dcSystemResult` is the untrusted JSON column, so only the slice read here is validated.
 */
import { z } from "zod";
import type { FormState } from "./DesignFormPanel";
import { EQUIPMENT_VOLTAGES_DC, INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "./equipment-mode";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";
import { BATTERY_CHEMISTRIES, type BatteryChemistry } from "@/lib/batteries/schemas";

/** Rectification kW is shown to two decimals. */
const KW_DECIMALS = 2;
const WATTS_PER_KW = 1000;

const pickSlice = z.object({
  system: z.object({
    batteryVoltage: z.number().finite().positive(),
    chargerAmps: z.number().finite().positive(),
    batteryCapacityAmpHours: z.number().finite().nonnegative(),
  }).passthrough(),
}).passthrough();

const batteryRefSlice = z.object({
  batteryId: z.string().min(1),
  model: z.string(),
  manufacturer: z.string(),
  chemistry: z.string(),
  nominalVoltageV: z.number().finite().positive(),
  capacityAh: z.number().finite().positive(),
  widthMm: z.number().finite().positive(),
  depthMm: z.number().finite().positive(),
  heightMm: z.number().finite().positive(),
});

const snapshotSlice = z.object({
  choice: z.enum(["cheapest", "smallest"]),
  cheapest: pickSlice.nullable().optional(),
  smallest: pickSlice.nullable().optional(),
  productRefs: z.object({
    charger: z.object({ componentId: z.string().min(1), voltageDc: z.number().finite().nullable() }).nullable(),
    battery: batteryRefSlice.nullable(),
  }).passthrough().optional(),
}).passthrough();

type PickSystem = z.infer<typeof pickSlice>["system"];
type BatteryRef = z.infer<typeof batteryRefSlice>;

/** The battery block, or null when the series is not an integer or the count is out of range. */
function batteryBlock(
  system: PickSystem,
  battery: BatteryRef,
  equipment: EquipmentFormState,
): Partial<FormState> | null {
  const series = system.batteryVoltage / battery.nominalVoltageV;
  if (!Number.isInteger(series)) return null;
  const strings = Math.ceil(system.batteryCapacityAmpHours / battery.capacityAh);
  const count = series * strings;
  if (!Number.isInteger(count) || count < 1 || count > MAX_DESIGN_BATTERY_COUNT) return null;
  const chemistry: BatteryChemistry | undefined = BATTERY_CHEMISTRIES.find((c) => c === battery.chemistry);
  return {
    equipment: {
      ...equipment,
      batteriesInCabinet: true,
      ...(chemistry === undefined ? {} : { batteryChemistry: chemistry }),
    },
    batteryWidth: String(battery.widthMm),
    batteryDepth: String(battery.depthMm),
    batteryHeight: String(battery.heightMm),
    batteryCount: String(count),
    batteryNominalVoltage: String(battery.nominalVoltageV),
    batteryVoltageSource: { kind: "catalog", catalogV: battery.nominalVoltageV },
    batteryId: battery.batteryId,
    batteryModel: battery.model,
    batteryManufacturer: battery.manufacturer,
  };
}

/**
 * From the stored escalation's productRefs and pick: the equipment form (rectifier module, DC voltage,
 * rectification kW = chargerAmps × batteryVoltage / 1000) and, when a battery ref exists and the project
 * has no selectedBattery, the battery block (series = batteryVoltage / block V, integer only; strings =
 * ceil(system Ah / block Ah); count = series × strings ≤ MAX_DESIGN_BATTERY_COUNT) with batteriesInCabinet
 * set. Null when there is no charger ref or the system voltage is not one of EQUIPMENT_VOLTAGES_DC.
 */
export function equipmentPrefillFromDcResult(
  dcSystemResult: unknown,
  opts: { hasSelectedBattery: boolean },
): Partial<FormState> | null {
  const parsed = snapshotSlice.safeParse(dcSystemResult);
  if (!parsed.success) return null;
  const { choice, productRefs } = parsed.data;
  const pick = parsed.data[choice];
  const charger = productRefs?.charger ?? null;
  if (pick == null || charger === null) return null;
  const voltage = pick.system.batteryVoltage;
  if (!(EQUIPMENT_VOLTAGES_DC as readonly number[]).includes(voltage)) return null;
  // The ref was resolved by model string; a catalogue voltage that contradicts the system voltage
  // means the form's voltage filter would substitute another module, so nothing is pre-filled.
  if (charger.voltageDc !== null && charger.voltageDc !== voltage) return null;
  const kw = (pick.system.chargerAmps * voltage) / WATTS_PER_KW;
  const equipment: EquipmentFormState = {
    ...INITIAL_EQUIPMENT_FORM,
    voltageDc: String(voltage),
    moduleComponentId: charger.componentId,
    rectificationKw: String(Number(kw.toFixed(KW_DECIMALS))),
  };
  const battery = productRefs?.battery ?? null;
  if (battery === null || opts.hasSelectedBattery) return { equipment };
  return batteryBlock(pick.system, battery, equipment) ?? { equipment };
}
