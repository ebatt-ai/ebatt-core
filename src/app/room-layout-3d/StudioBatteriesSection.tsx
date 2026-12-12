"use client";
/**
 * UNIFIED (EBATT-628) Sprint 3: the "Batteries" sidebar section — the battery picker, W/D/H and count (moved from
 * DesignFormPanel.tsx:286-310 at aaff1741), then the nominal block voltage and the System line (:406-413), with no
 * behaviour change. FormState, DesignInputSection and DesignNumberField are type-only: DesignFormPanel value-imports
 * this file, so the section box and number field are passed in, never value-imported back (the
 * EquipmentFormSection.tsx:3-5 cycle rule; precedent CabinetModeControl.tsx).
 * Sprint 5: the Battery enclosure control (`layout`, StudioModeSections.tsx) renders first.
 * EBATT-634 Sprint 2: the block-voltage helper line, provenance note and max 1500 (D1/D2).
 * BATTID (EBATT-635) Sprint 1: the identity line and the picker's identity payload / clear.
 */
import type { HydratedBatteryIdentity } from "./use3DHydration";
import type { BlockVoltageSource, DesignInputSection, DesignNumberField, FormState } from "./DesignFormPanel";
import BatteryPickerSection from "./BatteryPickerSection";
import BatteryReviewStatusLine from "@/components/batteries/BatteryReviewStatusLine";
import { useActiveProject } from "@/hooks/useProjectContext";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";
import { STUDIO_BATTERY_MAX_NOMINAL_V } from "@/lib/project-context/studio-batteries-schema";
import { stringVoltageNotice } from "./string-voltage-notice";

/** EBATT-634 (D1, #1118): under the block-voltage field, wherever it shows. */
export const BLOCK_VOLTAGE_HELPER = "Per block (monobloc). A single 2 V cell counts as one block.";

/** EBATT-634 (D2, #1119): the provenance line under the field, or null. A derived value keeps its hint while the field
 *  still holds the quotient; a catalogue value gets a note once a hand edit moves it off the battery's data. An empty
 *  or non-numeric field gets neither (Generate's IN_CABINET_NOMINAL_V_ERROR owns that). */
export function blockVoltageNote(value: string, source: BlockVoltageSource | undefined): string | null {
  const v = Number(value);
  if (!source || value.trim() === "" || !Number.isFinite(v)) return null;
  if (source.kind === "catalog") {
    return v === source.catalogV ? null : `Differs from the catalogue value for this battery (${source.catalogV} V).`;
  }
  if (v !== source.systemVoltageV / source.blockCount) return null;
  const blocks = source.blockCount === 1 ? "block" : "blocks";
  return `Derived: ${source.systemVoltageV} V ÷ ${source.blockCount} ${blocks}. Pick a battery to use its data.`;
}

/** BATTID: the identity cleared (the picker's X). Spread over the form; JSON and modeInputsKey drop undefined keys. */
export const NO_BATTERY_IDENTITY: Pick<
  FormState, "batteryId" | "batteryModel" | "batteryManufacturer" | "batteryChemistry"
> = {
  batteryId: undefined, batteryModel: undefined, batteryManufacturer: undefined, batteryChemistry: undefined,
};

/** BATTID (D3, #1120): the sidebar line naming the battery the block fields describe; null without a model. */
export function batteryIdentityLine(form: Pick<FormState, "batteryModel" | "batteryManufacturer">): string | null {
  if (!form.batteryModel) return null;
  return form.batteryManufacturer
    ? `Battery: ${form.batteryModel} (${form.batteryManufacturer})`
    : `Battery: ${form.batteryModel}`;
}

export interface StudioBatteriesSectionProps {
  form: FormState;
  updateField: (field: keyof FormState, value: string | number) => void;
  setForm: React.Dispatch<React.SetStateAction<FormState>>;
  hydratedBattery?: HydratedBatteryIdentity | null;
  computedSystemVoltage: number;
  /** DesignFormPanel.tsx:181 (`batteryDimsHidden`): picker, W/D/H and count hide in DC and equipment-only mode.
   *  EBATT-306 (D3/§4.5): DC enclosures ship empty — racks hold batteries; DC mode hides strictly more than rack mode. */
  dimsHidden: boolean;
  /** :363: the block voltage shows outside equipment mode, or while batteries are in the equipment rack
   *  (EBATT-606: the in-cabinet fit reads the nominal block voltage). */
  voltageShown: boolean;
  /** :409: the count × block-voltage line shows only outside equipment mode. */
  systemLineShown: boolean;
  Section: typeof DesignInputSection;
  NumberField: typeof DesignNumberField;
  /** UNIFIED Sprint 5: the Battery enclosure control (StudioBatteryLayout), rendered first. */
  layout?: React.ReactNode;
}

/** "Batteries". Null only without a `layout` when every row is hidden; in equipment mode without batteries the
 *  layout holds NO_BATTERIES_LINE (Sprint 5). The "Battery Dimensions" sub-label keeps its text:
 *  batteries-in-cabinet-form, dc-form-panel and equipment-form assert it by text. */
export default function StudioBatteriesSection(p: StudioBatteriesSectionProps): React.ReactElement | null {
  const { form, updateField, Section, NumberField } = p;
  // EBATT-816: hooks are unconditional — read the project before the early return below.
  const activeProject = useActiveProject();
  // Every row below is hidden (equipment mode without batteries in the rack) and no layout control is passed.
  if (p.layout == null && p.dimsHidden && !p.voltageShown && !p.systemLineShown) return null;
  const note = blockVoltageNote(form.batteryNominalVoltage, form.batteryVoltageSource);
  const identity = batteryIdentityLine(form);
  const voltageNotice = stringVoltageNotice(
    form.batteryCount, form.batteryNominalVoltage, activeProject?.systemVoltageV,
  );
  return (
    <Section title="Batteries" testId="studio-section-batteries">
      {p.layout}
      <BatteryReviewStatusLine batteryId={form.batteryId} />
      {!p.dimsHidden && (
        <>
          <p className="text-xs font-medium text-slate-400">Battery Dimensions</p>
          <BatteryPickerSection
            onDimensionsSelected={(dims) => {
              p.setForm((prev) => ({
                ...prev,
                batteryWidth: dims.batteryWidth,
                batteryDepth: dims.batteryDepth,
                batteryHeight: dims.batteryHeight,
                batteryNominalVoltage: dims.nominalVoltage,
                batteryVoltageSource: { kind: "catalog", catalogV: Number(dims.nominalVoltage) }, // EBATT-634: the pick's data
                batteryWeightKg: dims.batteryWeightKg,
                batteryId: dims.batteryId, batteryModel: dims.batteryModel, batteryManufacturer: dims.batteryManufacturer, // BATTID
                batteryChemistry: dims.chemistry, // EBATT-820: session-only chemistry carrier
              }));
            }}
            onCleared={() => p.setForm((prev) => ({ ...prev, ...NO_BATTERY_IDENTITY }))}
            hydratedBattery={p.hydratedBattery}
          />
          <NumberField label="Width (mm)" value={form.batteryWidth} onChange={(v) => updateField("batteryWidth", v)} step="1" />
          <NumberField label="Depth (mm)" value={form.batteryDepth} onChange={(v) => updateField("batteryDepth", v)} step="1" />
          <NumberField label="Height (mm)" value={form.batteryHeight} onChange={(v) => updateField("batteryHeight", v)} step="1" />
          <NumberField label="Battery Count" value={form.batteryCount} onChange={(v) => updateField("batteryCount", v)} step="1" min="1" max={String(MAX_DESIGN_BATTERY_COUNT)} />
        </>
      )}
      {p.voltageShown && (
        <>
          {identity && <p className="text-xs text-slate-300" data-testid="battery-identity-line">{identity}</p>}
          <NumberField label="Nominal Block Voltage (V)" value={form.batteryNominalVoltage} onChange={(v) => updateField("batteryNominalVoltage", v)}
            step="0.01" min="0.1" max={String(STUDIO_BATTERY_MAX_NOMINAL_V)} />
          <p className="text-xs text-slate-500">{BLOCK_VOLTAGE_HELPER}</p>
          {note && <p className="text-xs text-amber-300" data-testid="block-voltage-note">{note}</p>}
        </>
      )}
      {/* count × block voltage is the system voltage only for a single string; the in-cabinet fit splits the
          count into strings of voltageDc / block voltage (deriveStringSize), so the line is not shown there. */}
      {p.systemLineShown && (
        <>
          <div className="text-xs text-slate-400">
            System: {parseInt(form.batteryCount, 10) || 0} × {parseFloat(form.batteryNominalVoltage) || 0}V = <span className="text-slate-200 font-medium">{p.computedSystemVoltage}V</span>
          </div>
          {/* EBATT-816 (OD-5): informational, not a warning; no string is described in DC mode. */}
          {!p.dimsHidden && voltageNotice && (
            <p className="text-xs text-slate-400" data-testid="string-voltage-notice">{voltageNotice}</p>
          )}
        </>
      )}
    </Section>
  );
}
