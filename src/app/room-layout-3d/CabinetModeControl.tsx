"use client";
/**
 * ENCLUI (EBATT-624) Sprint 4: the Enclosed-cabinet Library/Custom control, moved verbatim from DesignFormPanel.tsx
 * (lines 275–360 at 152a0669) with no behaviour change, so the Sprint 5 "Separate enclosed cabinets" option reuses it
 * (DP1). FormState and DesignNumberField are type-only: DesignFormPanel value-imports this file, so the number
 * field is passed in, never value-imported back (the EquipmentFormSection.tsx:3-5 cycle rule).
 */
import { CABINET_CATEGORY_LABELS, type CabinetCategory, type CabinetRow } from "@/lib/cabinets/types";
import CabinetPickerSection from "./CabinetPickerSection";
import type { DesignNumberField, FormState } from "./DesignFormPanel";

export interface CabinetModeControlProps {
  form: FormState;
  setForm: React.Dispatch<React.SetStateAction<FormState>>;
  updateField: (field: keyof FormState, value: string | number) => void;
  cabinets: CabinetRow[];
  getSelectedCabinet: () => CabinetRow | null;
  NumberField: typeof DesignNumberField;
}

/** The Library/Custom toggle plus the library picker or the five custom-dimension fields. Returns a fragment
 *  (no wrapper element), so the DOM is identical to the pre-extraction inline block. */
export default function CabinetModeControl({
  form, setForm, updateField, cabinets, getSelectedCabinet, NumberField,
}: CabinetModeControlProps): React.ReactElement {
  return (
    <>
      <div className="flex gap-1 mb-2">
        <button
          onClick={() => {
            if (form.cabinetMode === "custom") {
              setForm((prev) => ({ ...prev, cabinetMode: "library" }));
            }
          }}
          className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
            form.cabinetMode === "library" ? "bg-emerald-600 text-white" : "bg-slate-800 text-slate-400 hover:text-slate-200"
          }`}
        >
          Library
        </button>
        <button
          onClick={() => {
            if (form.cabinetMode === "library") {
              const cab = getSelectedCabinet();
              setForm((prev) => ({
                ...prev,
                cabinetMode: "custom",
                ...(cab ? {
                  customCabinetWidth: String(cab.width_mm),
                  customCabinetDepth: String(cab.depth_mm),
                  customCabinetHeight: String(cab.height_mm),
                  customWallThickness: "3",
                } : {}),
              }));
            }
          }}
          className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
            form.cabinetMode === "custom" ? "bg-emerald-600 text-white" : "bg-slate-800 text-slate-400 hover:text-slate-200"
          }`}
        >
          Custom
        </button>
      </div>
      {form.cabinetMode === "library" ? (
        <div className="space-y-2">
          <CabinetPickerSection
            onCabinetSelected={(cab) => {
              updateField("cabinetId", cab.id);
              setForm((prev) => ({
                ...prev,
                cabinetId: cab.id,
                customCompartments: String(cab.compartments),
              }));
            }}
          />
          <label className="block text-xs text-slate-400 mb-1">Cabinet Model</label>
          <select
            value={form.cabinetId}
            onChange={(e) => updateField("cabinetId", e.target.value)}
            className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            {cabinets.length === 0 && (
              <option value="">Auto-select by battery size</option>
            )}
            {(["telecom", "substation", "outdoor", "rack_mount"] as CabinetCategory[]).map((cat) => {
              const catCabs = cabinets.filter((c) => c.category === cat);
              if (catCabs.length === 0) return null;
              return (
                <optgroup key={cat} label={CABINET_CATEGORY_LABELS[cat]}>
                  {catCabs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — {c.width_mm}×{c.height_mm}×{c.depth_mm}mm{c.nema_rating ? ` (NEMA ${c.nema_rating})` : ""}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
          {getSelectedCabinet() && (
            <p className="text-xs text-slate-500 mt-1">
              {getSelectedCabinet()?.door_type} door{getSelectedCabinet()?.description ? ` — ${getSelectedCabinet()?.description}` : ""}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <NumberField label="Width (mm)" id="design-cabinet-width" value={form.customCabinetWidth} onChange={(v) => updateField("customCabinetWidth", v)} step="1" min="200" />
          <NumberField label="Depth (mm)" id="design-cabinet-depth" value={form.customCabinetDepth} onChange={(v) => updateField("customCabinetDepth", v)} step="1" min="200" />
          <NumberField label="Height (mm)" id="design-cabinet-height" value={form.customCabinetHeight} onChange={(v) => updateField("customCabinetHeight", v)} step="1" min="300" />
          <NumberField label="Wall Thickness (mm)" value={form.customWallThickness} onChange={(v) => updateField("customWallThickness", v)} step="0.5" min="1" max="20" />
          <NumberField label="Compartments" value={form.customCompartments} onChange={(v) => updateField("customCompartments", v)} step="1" min="1" max="4" />
        </div>
      )}
    </>
  );
}
