"use client";
/**
 * UNIFIED (EBATT-628) Sprint 3: the "Clearances" sidebar section — Sector Preset (moved from DesignFormPanel.tsx:311-344
 * at aaff1741), then Clearance Preset, Above Terminals and the Clearances (mm) details (:365-405). FormState,
 * CLEARANCE_PRESETS, DesignInputSection and DesignNumberField are type-only: DesignFormPanel value-imports this file,
 * so the presets, section box and number field are passed in, never value-imported back (the
 * EquipmentFormSection.tsx:3-5 cycle rule; precedent CabinetModeControl.tsx). The handlers are moved verbatim except
 * that they read `p.presets` where they read CLEARANCE_PRESETS.
 */
import { SECTOR_PRESETS, type SectorPresetId } from "@/lib/spatial/sector-presets";
import {
  AISLE_HELP, CLEARANCE_PRACTICE_NOTE, REAR_SIDE_DEFAULT_HELP, aisleWidthWarning, betweenBlocksWarning,
} from "@/lib/spatial/clearance-presets";
import type {
  CLEARANCE_PRESETS, ClearancePresetKey, DesignInputSection, DesignNumberField, FormState,
} from "./DesignFormPanel";

export interface StudioClearancesSectionProps {
  form: FormState;
  updateField: (field: keyof FormState, value: string | number) => void;
  setForm: React.Dispatch<React.SetStateAction<FormState>>;
  /** :363: the clearance inputs hide in equipment mode unless batteries are in the rack; Sector Preset always shows.
   *  EBATT-601: the equipment path sends no clearances and sizes from voltageDc (equipmentSpatialBody); EBATT-606:
   *  "Batteries in this cabinet" re-shows them because the in-cabinet fit reads them. DC mode keeps them:
   *  dc-generate passes currentClearances to its bridge. */
  clearancesShown: boolean;
  presets: typeof CLEARANCE_PRESETS;
  Section: typeof DesignInputSection;
  NumberField: typeof DesignNumberField;
  /** EBATT-820: the studio knows a VRLA battery (picker, hand-off, URL fetch or snapshot).
   *  EBATT-826: in equipment mode it is the equipment block's own chemistry select. */
  vrla: boolean;
  /** EBATT-820: the enclosed-cabinet surface (`mode === "cabinet"`); OD-3.
   *  EBATT-826: also equipment mode with batteries in the equipment cabinet (ADR-039). */
  enclosure: boolean;
}

/** "Clearances": Sector Preset, then Clearance Preset, Above Terminals and the Clearances details (handlers moved verbatim). */
export default function StudioClearancesSection(p: StudioClearancesSectionProps): React.ReactElement {
  const { form, updateField, setForm, Section, NumberField } = p;
  const num = (text: string | undefined): number | null => {
    const n = Number.parseFloat(text ?? "");
    return Number.isFinite(n) ? n : null;
  };
  const aisleWarning = aisleWidthWarning(num(form.aisleWidth), num(form.batteryDepth));
  const gapWarning = betweenBlocksWarning(num(form.betweenBlocks), p.vrla, p.enclosure);
  return (
    <Section title="Clearances" testId="studio-section-clearances">
      <div>
        <label htmlFor="sector-preset-select" className="block text-xs text-slate-400 mb-1">Sector Preset</label>
        <select
          id="sector-preset-select"
          value={form.sectorPreset}
          onChange={(e) => {
            const id = e.target.value as SectorPresetId;
            const clearanceKey = SECTOR_PRESETS[id].clearancePresetKey;
            const preset = p.presets[clearanceKey];
            // Mirror the clearance-select onChange: a "custom" clearance key
            // only switches the preset selector, leaving the mm values intact;
            // a concrete preset also applies its mm values.
            if (clearanceKey === "custom") {
              setForm((prev) => ({ ...prev, sectorPreset: id, clearancePreset: clearanceKey }));
            } else {
              setForm((prev) => ({
                ...prev,
                sectorPreset: id,
                clearancePreset: clearanceKey,
                rearClearance: String(preset.rear),
                sideClearance: String(preset.side),
                terminalClearance: String(preset.above_terminals),
                betweenBlocks: String(preset.between_blocks),
                shelfThickness: String(preset.shelf_thickness),
              }));
            }
          }}
          className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
        >
          {Object.values(SECTOR_PRESETS).map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
      </div>
      {p.clearancesShown && (
        <>
          <div>
            <label htmlFor="clearance-preset-select" className="block text-xs text-slate-400 mb-1">Clearance Preset</label>
            <select
              id="clearance-preset-select"
              value={form.clearancePreset}
              onChange={(e) => {
                const key = e.target.value as ClearancePresetKey;
                const preset = p.presets[key];
                if (key === "custom") {
                  updateField("clearancePreset", key);
                } else {
                  setForm((prev) => ({
                    ...prev,
                    clearancePreset: key,
                    rearClearance: String(preset.rear),
                    sideClearance: String(preset.side),
                    terminalClearance: String(preset.above_terminals),
                    betweenBlocks: String(preset.between_blocks),
                    shelfThickness: String(preset.shelf_thickness),
                  }));
                }
              }}
              className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              {(Object.keys(p.presets) as ClearancePresetKey[]).map((key) => (
                <option key={key} value={key}>{p.presets[key].label}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500" data-testid="clearance-practice-note">
              {p.presets[form.clearancePreset].note}
            </p>
          </div>
          <NumberField label="Above Terminals (mm)" value={form.terminalClearance} onChange={(v) => { setForm((prev) => ({ ...prev, terminalClearance: v, clearancePreset: "custom" })); }} step="1" min="0" max="500" />
          <details className="rounded-lg border border-slate-700 bg-slate-800/50">
            <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-slate-400 hover:text-slate-300 select-none">
              Clearances (mm)
            </summary>
            <div className="px-3 pb-3 space-y-2">
              <NumberField label="Rear (mm)" value={form.rearClearance} onChange={(v) => { setForm((prev) => ({ ...prev, rearClearance: v, clearancePreset: "custom" })); }} step="1" min="0" max="200" testId="studio-rear-clearance" />
              <NumberField label="Side (mm)" value={form.sideClearance} onChange={(v) => { setForm((prev) => ({ ...prev, sideClearance: v, clearancePreset: "custom" })); }} step="1" min="0" max="200" testId="studio-side-clearance" />
              <p className="text-[11px] text-slate-500" data-testid="rear-side-default-help">{REAR_SIDE_DEFAULT_HELP}</p>
              <NumberField label="Between Blocks (mm)" value={form.betweenBlocks} onChange={(v) => { setForm((prev) => ({ ...prev, betweenBlocks: v, clearancePreset: "custom" })); }} step="1" min="0" max="100" />
              {gapWarning && (
                <p role="status" className="text-xs text-amber-300" data-testid="between-blocks-warning">{gapWarning}</p>
              )}
              <NumberField label="Shelf Thickness (mm)" value={form.shelfThickness} onChange={(v) => { setForm((prev) => ({ ...prev, shelfThickness: v, clearancePreset: "custom" })); }} step="1" min="0" max="50" />
              <p className="text-[11px] text-slate-500" data-testid="clearance-values-practice-note">{CLEARANCE_PRACTICE_NOTE}</p>
            </div>
          </details>
          <NumberField label="Aisle Width (mm)" value={form.aisleWidth ?? ""}
            onChange={(v) => updateField("aisleWidth", v)} step="10" min="0" max="3000"
            testId="studio-aisle-width" />
          {aisleWarning && (
            <p role="status" className="text-xs text-amber-300" data-testid="aisle-width-warning">{aisleWarning}</p>
          )}
          <p className="text-[11px] text-slate-500" data-testid="aisle-help">{AISLE_HELP}</p>
        </>
      )}
    </Section>
  );
}
