"use client";
/**
 * EBATT-628 (UNIFIED) Sprint 5: the sidebar's Equipment section and the Batteries section's enclosure control. They
 * replace the four-button mode row (DesignFormPanel.tsx:214-261 before this sprint) and write designMode only through
 * studio-sidebar.ts. FormState, DesignInputSection, DesignNumberField and RackModeSection are type-only: DesignFormPanel
 * passes them in (the cycle rule, CabinetModeControl.tsx:5).
 */
import type { CabinetTemplate, DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { CabinetRow } from "@/lib/cabinets/types";
import type { RackConfigCandidate } from "@/lib/calculations/shared/rack-config-types";
import type { DesignInputSection, DesignNumberField, FormState, RackModeSection } from "./DesignFormPanel";
import EquipmentFormSection from "./EquipmentFormSection";
import BatteryEnclosureSection from "./BatteryEnclosureSection";
import CabinetModeControl from "./CabinetModeControl";
import type { EquipmentCatalogue } from "./use-equipment-catalogue";
import {
  chargerPlaceholderShown, renderedMode, studioChoicesOf, withBatteryLayout, withEquipment,
  type BatteryLayout, type StudioGates,
} from "./studio-sidebar";

/** Asserted byte-exact in studio-mode-controls.test.tsx (the rack-mode §4.2 convention). */
export const EQUIPMENT_SECTION_TITLE = "Equipment";
export const EQUIPMENT_TOGGLE_LABEL = "Include an equipment rack";
export const BATTERY_LAYOUT_LABEL = "Battery enclosure";
export const BATTERY_LAYOUT_OPTION_LABELS: Readonly<Record<BatteryLayout, string>> = {
  cabinet: "Enclosed cabinets",
  rack: "Open racks",
  dc: "DC system (sent from the configurator)",
};
export const NO_BATTERIES_LINE = "No batteries in this design. Tick “Include batteries” under Equipment to add them.";

// The CHG-1 checkbox classes (moved with it) and RackModeSection's select classes.
const CHECKBOX = "h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-500 focus:ring-emerald-500 focus:ring-offset-slate-900";
const SELECT = "w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none";

interface ModeProps {
  form: FormState;
  setForm: React.Dispatch<React.SetStateAction<FormState>>;
  gates: StudioGates;
  Section: typeof DesignInputSection;
}

/** "Equipment": the toggle (mode controls and equipment gate open) and, while equipment renders, the equipment
 *  inputs (EquipmentFormSection, which keeps "Include batteries" and its ENCLUI testid). Null when neither shows. */
export function StudioEquipmentSection(p: ModeProps & { catalogue: EquipmentCatalogue }): React.ReactElement | null {
  const toggleShown = p.gates.modeControls && p.gates.equipment;
  const on = renderedMode(p.form, p.gates) === "equipment";
  if (!toggleShown && !on) return null;
  const { Section } = p;
  return (
    <Section title={EQUIPMENT_SECTION_TITLE} testId="studio-section-equipment">
      {toggleShown && (
        <div className="flex items-center gap-2">
          {/* Reads `prev`, never the render-time form: withEquipment remembers the battery-only mode it leaves. */}
          <input type="checkbox" id="studio-equipment-toggle" data-testid="studio-equipment-toggle" checked={on}
            onChange={(e) => { const v = e.target.checked; p.setForm((prev) => ({ ...prev, ...withEquipment(prev, v) })); }}
            className={CHECKBOX} />
          <label htmlFor="studio-equipment-toggle" className="text-xs text-slate-400 select-none">{EQUIPMENT_TOGGLE_LABEL}</label>
        </div>
      )}
      {on && <EquipmentFormSection form={p.form} setForm={p.setForm} catalogue={p.catalogue} />}
    </Section>
  );
}

export type StudioBatteryLayoutProps = ModeProps & {
  updateField: (field: keyof FormState, value: string | number) => void;
  cabinets: CabinetRow[];
  getSelectedCabinet: () => CabinetRow | null;
  effectiveCabinet: CabinetTemplate | null;
  currentClearances: typeof DEFAULT_CLEARANCES;
  rackFrames?: CabinetRow[];
  rackConfigs?: RackConfigCandidate[] | null;
  rackConfigIndex?: number;
  onRackConfigSwitch?: (i: number) => void;
  NumberField: typeof DesignNumberField;
  RackControl: typeof RackModeSection;
  /** DesignFormPanel's DcSummarySection for the held payload (null when none is held). */
  dcSummary: React.ReactNode;
};

/** The Battery enclosure select (Equipment off, mode controls open): cabinet, rack and, iff a payload is held, dc. */
function BatteryLayoutSelect(p: Pick<ModeProps, "form" | "setForm" | "gates">): React.ReactElement {
  const layouts: BatteryLayout[] = ["cabinet", "rack", ...(p.gates.dcHeld ? (["dc"] as const) : [])];
  return (
    <div>
      <label htmlFor="studio-battery-layout" className="block text-xs text-slate-400 mb-1">{BATTERY_LAYOUT_LABEL}</label>
      <select id="studio-battery-layout" data-testid="studio-battery-layout" value={studioChoicesOf(p.form, p.gates).layout}
        // #1622: re-picking the current layout keeps the form object, so it is a no-op for every form-keyed effect.
        onChange={(e) => { const v = e.target.value as BatteryLayout; p.setForm((prev) => (prev.designMode === v ? prev : { ...prev, ...withBatteryLayout(v) })); }}
        className={SELECT}>
        {layouts.map((l) => (
          <option key={l} value={l} data-testid={`studio-layout-${l}`}>{BATTERY_LAYOUT_OPTION_LABELS[l]}</option>
        ))}
      </select>
    </div>
  );
}

/** The enclosed-cabinet controls plus, iff chargerPlaceholderShown, CHG-1 (moved verbatim from DesignFormPanel). */
function CabinetRows(p: StudioBatteryLayoutProps): React.ReactElement {
  return (
    <>
      <CabinetModeControl form={p.form} setForm={p.setForm} updateField={p.updateField} cabinets={p.cabinets}
        getSelectedCabinet={p.getSelectedCabinet} NumberField={p.NumberField} />
      {chargerPlaceholderShown(p.form, p.gates) && (
        <div className="flex items-center gap-2">
          <input
            id="include-charger-checkbox"
            type="checkbox"
            checked={p.form.includeCharger}
            onChange={(e) => p.setForm((prev) => ({ ...prev, includeCharger: e.target.checked }))}
            className={CHECKBOX}
          />
          <label htmlFor="include-charger-checkbox" className="text-xs text-slate-400 select-none">
            Include charger cabinet
          </label>
        </div>
      )}
    </>
  );
}

/**
 * The Batteries section's first rows (passed as StudioBatteriesSection's `layout`):
 *  - rendered equipment: BatteryEnclosureSection while "Include batteries" is ticked, else NO_BATTERIES_LINE
 *    (data-testid="studio-no-batteries", role="status");
 *  - otherwise: the Battery enclosure select (only when gates.modeControls), then by rendered mode: dc → dcSummary;
 *    rack → RackControl (with the config select props); cabinet → CabinetRows.
 */
export function StudioBatteryLayout(p: StudioBatteryLayoutProps): React.ReactElement {
  const mode = renderedMode(p.form, p.gates);
  if (mode === "equipment") {
    return p.form.equipment?.batteriesInCabinet === true ? (
      <BatteryEnclosureSection form={p.form} setForm={p.setForm} updateField={p.updateField} cabinets={p.cabinets}
        getSelectedCabinet={p.getSelectedCabinet} NumberField={p.NumberField} effectiveCabinet={p.effectiveCabinet}
        currentClearances={p.currentClearances} rackFrames={p.rackFrames} RackControl={p.RackControl} />
    ) : (
      <p role="status" data-testid="studio-no-batteries" className="text-xs text-slate-400">{NO_BATTERIES_LINE}</p>
    );
  }
  const { RackControl } = p;
  return (
    <>
      {p.gates.modeControls && <BatteryLayoutSelect form={p.form} setForm={p.setForm} gates={p.gates} />}
      {mode === "dc" ? p.dcSummary : mode === "rack" ? (
        <RackControl form={p.form} updateField={p.updateField} rackFrames={p.rackFrames} rackConfigs={p.rackConfigs}
          rackConfigIndex={p.rackConfigIndex} onRackConfigSwitch={p.onRackConfigSwitch} />
      ) : (
        <CabinetRows {...p} />
      )}
    </>
  );
}
