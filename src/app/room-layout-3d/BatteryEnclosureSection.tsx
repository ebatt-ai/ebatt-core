"use client";
/**
 * ENCLUI (EBATT-624) Sprint 5: "Battery enclosure" under "Include batteries". "Separate enclosed cabinets" shows the
 * cabinet-mode control (DP1) and the count: `fit F, chosen C` from separateCabinetsFit, the function Generate runs,
 * on the template Generate reads (effectiveCabinet ≡ getSelectedCabinetTemplate, RoomLayout3DClient.tsx:553-557 and
 * :653-657). FormState and DesignNumberField are type-only (the cycle rule).
 * ENCLRACK (EBATT-626) Sprint 5: "Separate open racks" shows rack mode's family, seismic and weight controls (RackModeSection, passed in: DP-R5) with no Configuration select (DP-R3), and a status line in Generate's refusal order.
 */
import type { CabinetTemplate, DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import { separateCabinetsFit } from "@/lib/3d/separate-enclosures";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";
import type { CabinetRow } from "@/lib/cabinets/types";
import CabinetModeControl, { type CabinetModeControlProps } from "./CabinetModeControl";
import type { RackModeSection } from "./DesignFormPanel"; // type-only: DesignFormPanel passes it in (the cycle rule)
import { validateRackDesignForm } from "./rack-mode";
import {
  BATTERY_ENCLOSURE_CHOICES, INITIAL_EQUIPMENT_FORM, batteryEnclosureOf, inCabinetBatteryInputs,
  type BatteryEnclosureChoice, type EquipmentFormState,
} from "./equipment-mode";

export const BATTERY_ENCLOSURE_LABEL = "Battery enclosure";
export const BATTERY_ENCLOSURE_OPTION_LABELS: Readonly<Record<BatteryEnclosureChoice, string>> = {
  "in-cabinet": "In this cabinet (space below the equipment)",
  separate: "Separate enclosed cabinets",
  racks: "Separate open racks",
};
/** ENCLRACK: the status before Generate; the rack engine sizes the racks on Generate, so no count is claimed here. */
export const RACKS_SIZED_ON_GENERATE = "The rack engine sizes the open racks when you generate the layout.";
export const ENCLOSURE_COUNT_LABEL = "Battery cabinets (empty = the fit)";
export const fitChosenLine = (fit: number, chosen: number): string => `fit ${fit}, chosen ${chosen}`;

export type BatteryEnclosureSectionProps = CabinetModeControlProps & {
  effectiveCabinet: CabinetTemplate | null;
  currentClearances: typeof DEFAULT_CLEARANCES;
  /** ENCLRACK: the open-frame rows and rack mode's control, passed in by DesignFormPanel (never value-imported back). */
  rackFrames?: CabinetRow[];
  RackControl: typeof RackModeSection;
};

// Repeated from EquipmentFormSection.tsx:28-30, as that file repeats DesignNumberField's classes.
const LABEL = "block text-xs text-slate-400 mb-1";
const FIELD = "w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-1.5 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none";
const STATUS = "text-xs text-slate-400";
const STATUS_ERROR = "text-xs text-amber-400";

/** Same updater shape as EquipmentFormSection.tsx:37-44: merges into the previous equipment state. */
function updateEquipment(setForm: BatteryEnclosureSectionProps["setForm"], patch: Partial<EquipmentFormState>): void {
  setForm((prev) => {
    const eq = prev.equipment ?? INITIAL_EQUIPMENT_FORM;
    return { ...prev, equipment: { ...eq, ...patch } };
  });
}

type SeparateStatus = { line: string; ok: boolean; min: number };

/** The status line Generate would see: the field mapping is equipment-generate.ts:151-155, field by field, so the
 *  order is the inCabinetBatteryInputs error, then the separateCabinetsFit error, then `fit F, chosen C`. */
function separateStatus(p: BatteryEnclosureSectionProps): SeparateStatus {
  const bic = inCabinetBatteryInputs(p.form);
  if (!bic) return { line: "", ok: false, min: 1 }; // unreachable while rendered (unticked ⇒ null); TS narrowing
  if (!bic.ok) return { line: bic.error, ok: false, min: 1 };
  const r = separateCabinetsFit({
    template: p.effectiveCabinet ?? undefined, battery: bic.battery, required: bic.required, stringSize: bic.stringSize,
    stringSizeSource: bic.stringSizeSource, chemistry: bic.chemistry, clearances: p.currentClearances,
    typedCount: (p.form.equipment ?? INITIAL_EQUIPMENT_FORM).enclosureCount ?? "",
  });
  return r.ok
    ? { line: fitChosenLine(r.fit.separate.fit, r.fit.separate.chosen), ok: true, min: r.fit.separate.fit }
    : { line: r.error, ok: false, min: 1 };
}

/** The cabinet-mode control (DP1), the count and the status line. The count input renders in every status:
 *  a bad typed count is itself one of the errors, so hiding it would leave the user unable to fix it. */
function SeparateRows(p: BatteryEnclosureSectionProps & { enclosureCount: string }): React.ReactElement {
  const s = separateStatus(p);
  return (
    <>
      <CabinetModeControl form={p.form} setForm={p.setForm} updateField={p.updateField} cabinets={p.cabinets}
        getSelectedCabinet={p.getSelectedCabinet} NumberField={p.NumberField} />
      <div>
        <label htmlFor="equipment-enclosure-count" className={LABEL}>{ENCLOSURE_COUNT_LABEL}</label>
        <input id="equipment-enclosure-count" data-testid="equipment-enclosure-count" type="number" step="1"
          min={String(s.min)} max={String(MAX_DESIGN_BATTERY_COUNT)} value={p.enclosureCount} className={FIELD}
          onChange={(e) => { const v = e.target.value; updateEquipment(p.setForm, { enclosureCount: v }); }} />
      </div>
      <p data-testid="equipment-enclosure-fit" role="status" className={s.ok ? STATUS : STATUS_ERROR}>{s.line}</p>
    </>
  );
}

/** What Generate would refuse first: the in-cabinet input error, then rack mode's weight refusal. */
function racksStatus(form: BatteryEnclosureSectionProps["form"]): { line: string; ok: boolean } {
  const bic = inCabinetBatteryInputs(form);
  if (bic && !bic.ok) return { line: bic.error, ok: false };
  const v = validateRackDesignForm(form);
  return v.ok ? { line: RACKS_SIZED_ON_GENERATE, ok: true } : { line: v.error, ok: false };
}

/** Rack mode's family, seismic and weight controls (no Configuration select: DP-R3) and the status line. */
function RackRows(p: BatteryEnclosureSectionProps): React.ReactElement {
  const { RackControl } = p;
  const s = racksStatus(p.form);
  return (
    <>
      <RackControl form={p.form} updateField={p.updateField} rackFrames={p.rackFrames} />
      <p data-testid="equipment-racks-status" role="status" className={s.ok ? STATUS : STATUS_ERROR}>{s.line}</p>
    </>
  );
}

/** Renders nothing unless "Include batteries" is ticked. */
export default function BatteryEnclosureSection(p: BatteryEnclosureSectionProps): React.ReactElement | null {
  const eq = p.form.equipment ?? INITIAL_EQUIPMENT_FORM;
  if (eq.batteriesInCabinet !== true) return null;
  const choice = batteryEnclosureOf(eq);
  return (
    <div className="space-y-2">
      <div>
        <label htmlFor="equipment-battery-enclosure" className={LABEL}>{BATTERY_ENCLOSURE_LABEL}</label>
        <select id="equipment-battery-enclosure" data-testid="equipment-battery-enclosure" value={choice} className={FIELD}
          onChange={(e) => { const v = e.target.value as BatteryEnclosureChoice; updateEquipment(p.setForm, { batteryEnclosure: v }); }}>
          {BATTERY_ENCLOSURE_CHOICES.map((v) => <option key={v} value={v}>{BATTERY_ENCLOSURE_OPTION_LABELS[v]}</option>)}
        </select>
      </div>
      {choice === "separate" && <SeparateRows {...p} enclosureCount={eq.enclosureCount ?? ""} />}
      {choice === "racks" && <RackRows {...p} />}
    </div>
  );
}
