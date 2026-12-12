"use client";
/**
 * EBATT-593 Sprint 3 (spec §4.4): the equipment-mode form section and the Generate block rule
 * (the segment button was replaced by the sidebar's Equipment toggle, EBATT-628 Sprint 5).
 * FormState is type-only: DesignFormPanel value-imports this file, so the DesignNumberField classes are
 * repeated locally.
 */
import type { PowerComponentInput } from "@/lib/components/types";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import { RU_SLOTTING_LIMITS } from "@/lib/calculations/shared/ru-slotting-schemas";
import {
  ELEVATION_TEMPLATE_IDS, REDUNDANCIES, type ElevationTemplateId, type Redundancy,
} from "@/lib/calculations/shared/ru-slotting-types";
import type { FormState } from "./DesignFormPanel";
import {
  EQUIPMENT_VOLTAGES_DC, INITIAL_EQUIPMENT_FORM, compatibleSubracks, derivedModuleCount, modulesForVoltage,
  noModuleMessage, noSubrackMessage, panelRows, resolveEquipmentComponents, type EquipmentFormState,
} from "./equipment-mode";
import type { EquipmentCatalogue } from "./use-equipment-catalogue";

export interface EquipmentFormSectionProps {
  form: FormState;
  setForm: React.Dispatch<React.SetStateAction<FormState>>;
  catalogue: EquipmentCatalogue;
}
/** Rectification kW label, pinned verbatim (plan §R5; asserted in the test). */
export const RECTIFICATION_KW_LABEL = "Rectification (kW) — continuous DC load + battery recharge allowance";

const LABEL = "block text-xs text-slate-400 mb-1";
const FIELD = "w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-1.5 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none";
const STATUS = "text-xs text-slate-400";
const badge = (row: PowerComponentInput): string => `${row.name} (${row.review_status})`;
type Option = readonly [value: string, label: string];
type RowsProps = { eq: EquipmentFormState; setForm: EquipmentFormSectionProps["setForm"] };

/** The one updater every control writes through. It reads the previous equipment state,
 *  so a panel edit merges into the latest panelQuantities rather than a render-time copy. */
function updateEquipment(
  setForm: EquipmentFormSectionProps["setForm"], patch: (eq: EquipmentFormState) => Partial<EquipmentFormState>,
): void {
  setForm((prev) => {
    const eq = prev.equipment ?? INITIAL_EQUIPMENT_FORM;
    return { ...prev, equipment: { ...eq, ...patch(eq) } };
  });
}

function EqSelect({ id, label, value, onChange, options }: {
  id: string; label: string; value: string; onChange: (v: string) => void; options: readonly Option[];
}): React.ReactElement {
  return (
    <div>
      <label htmlFor={id} className={LABEL}>{label}</label>
      <select id={id} data-testid={id} value={value} onChange={(e) => onChange(e.target.value)} className={FIELD}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </div>
  );
}

/** True when equipment mode cannot Generate: no module rated for the selected voltage. */
export function equipmentGenerateBlocked(form: FormState, components: readonly PowerComponentInput[]): boolean {
  return modulesForVoltage(components, Number((form.equipment ?? INITIAL_EQUIPMENT_FORM).voltageDc)).length === 0;
}

/** Module and sub-rack selects, or the status line that replaces them. */
function CatalogueRows({ eq, setForm, catalogue }: RowsProps & { catalogue: EquipmentCatalogue }): React.ReactElement {
  if (catalogue.status === "error") {
    return <p role="status" className={STATUS}>Could not load the component catalogue. Reload the page to try again.</p>;
  }
  if (catalogue.status !== "ready") return <p role="status" className={STATUS}>Loading component catalogue…</p>;
  const v = Number(eq.voltageDc);
  const { module, subrack } = resolveEquipmentComponents(catalogue.components, eq);
  if (!module) return <p role="status" data-testid="equipment-no-module" className={STATUS}>{noModuleMessage(v)}</p>;
  const subracks = compatibleSubracks(catalogue.components, module, v, derivedModuleCount(module, Number(eq.rectificationKw), eq.redundancy));
  return (
    <>
      <EqSelect id="equipment-module" label="Rectifier module" value={module.id}
        onChange={(id) => updateEquipment(setForm, () => ({ moduleComponentId: id }))}
        options={modulesForVoltage(catalogue.components, v).map((m) => [m.id, badge(m)] as const)} />
      {subracks.length === 0 ? <p className={STATUS}>{noSubrackMessage(module, v)}</p> : (
        <EqSelect id="equipment-subrack" label="Sub-rack" value={eq.subrackComponentId === subrack?.id ? subrack.id : ""}
          onChange={(id) => updateEquipment(setForm, () => ({ subrackComponentId: id }))}
          options={[["", `Auto: ${badge(subracks[0])}`], ...subracks.map((s) => [s.id, badge(s)] as const)]} />
      )}
    </>
  );
}

/** Quantity inputs for every RU-occupying panel row, badged with its review status. */
function PanelChecklist({ eq, setForm, rows }: RowsProps & { rows: readonly PowerComponentInput[] }): React.ReactElement {
  return (
    <fieldset className="space-y-2">
      <legend className={LABEL}>Panels (quantity)</legend>
      {panelRows(rows).map((row) => (
        <div key={row.id} className="flex items-center gap-2">
          <label htmlFor={`equipment-panel-qty-${row.id}`} className="flex-1 text-xs text-slate-400">{badge(row)}</label>
          <input
            id={`equipment-panel-qty-${row.id}`} type="number" data-testid={`equipment-panel-qty-${row.id}`}
            min="0" max={String(RU_SLOTTING_LIMITS.MAX_QUANTITY)} step="1" value={eq.panelQuantities[row.id] ?? ""}
            onChange={(e) => {
              const qty = e.target.value;
              updateEquipment(setForm, (prev) => ({ panelQuantities: { ...prev.panelQuantities, [row.id]: qty } }));
            }}
            className="w-20 rounded-lg bg-slate-800 border border-slate-600 px-2 py-1 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
          />
        </div>
      ))}
    </fieldset>
  );
}

/** EBATT-606 checkbox label; ENCLUI (EBATT-624) S5 renamed it to "Include batteries", since the "Battery enclosure" select below now says where they go (asserted byte-exact in the test). */
export const BATTERIES_IN_CABINET_LABEL = "Include batteries";
const CHEMISTRY_OPTIONS: readonly Option[] = [
  ["", "Unknown"], ["VRLA", "VRLA (valve-regulated)"], ["VLA", "VLA (vented / flooded)"],
  ["NiCd", "NiCd (treated as vented)"], ["LiFePO4", "LiFePO4"],
];

/** EBATT-606: the checkbox and, while ticked, the two in-cabinet inputs DesignFormPanel does not re-show:
 *  the unit weight (FormState.batteryWeightKg, the carrier rack mode also shows) and the chemistry. */
function BatteriesInCabinetRows({ form, eq, setForm }: RowsProps & { form: FormState }): React.ReactElement {
  const on = eq.batteriesInCabinet === true;
  return (
    <>
      <div className="flex items-center gap-2">
        <input id="equipment-batteries-in-cabinet" data-testid="equipment-batteries-in-cabinet" type="checkbox" checked={on}
          onChange={(e) => { const v = e.target.checked; updateEquipment(setForm, () => ({ batteriesInCabinet: v })); }}
          className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-500 focus:ring-emerald-500 focus:ring-offset-slate-900" />
        <label htmlFor="equipment-batteries-in-cabinet" className="text-xs text-slate-400 select-none">{BATTERIES_IN_CABINET_LABEL}</label>
      </div>
      {on && (
        <>
          <div>
            <label htmlFor="equipment-battery-weight" className={LABEL}>Battery weight (kg) — empty if unknown</label>
            <input id="equipment-battery-weight" data-testid="equipment-battery-weight" type="number" step="0.1" min="0" max="1000"
              value={form.batteryWeightKg} className={FIELD}
              onChange={(e) => { const v = e.target.value; setForm((prev) => ({ ...prev, batteryWeightKg: v })); }} />
          </div>
          <EqSelect id="equipment-battery-chemistry" label="Battery chemistry" value={eq.batteryChemistry ?? ""}
            onChange={(v) => updateEquipment(setForm, () => ({ batteryChemistry: v as EquipmentFormState["batteryChemistry"] }))}
            options={CHEMISTRY_OPTIONS} />
        </>
      )}
    </>
  );
}

/** The equipment-mode replacement for the Library/Custom cabinet block (spec §4.4). */
export default function EquipmentFormSection({ form, setForm, catalogue }: EquipmentFormSectionProps): React.ReactElement {
  const eq = form.equipment ?? INITIAL_EQUIPMENT_FORM;
  const set = (patch: Partial<EquipmentFormState>): void => updateEquipment(setForm, () => patch);
  return (
    <div className="space-y-2">
      <EqSelect id="equipment-profile" label="Rack profile" value={eq.profileId} onChange={(v) => set({ profileId: v })}
        options={EQUIPMENT_RACK_PROFILES.map((p) => [p.id, p.name] as const)} />
      <div>
        <label htmlFor="equipment-kw-input" className={LABEL}>{RECTIFICATION_KW_LABEL}</label>
        <input id="equipment-kw-input" type="number" data-testid="equipment-kw" value={eq.rectificationKw}
          onChange={(e) => set({ rectificationKw: e.target.value })} step="0.1" min="0"
          max={String(RU_SLOTTING_LIMITS.MAX_RECTIFICATION_KW)} className={FIELD} />
      </div>
      <EqSelect id="equipment-voltage" label="DC voltage" value={eq.voltageDc} onChange={(v) => set({ voltageDc: v })}
        options={EQUIPMENT_VOLTAGES_DC.map((v) => [String(v), `${v} V DC`] as const)} />
      <EqSelect id="equipment-redundancy" label="Redundancy" value={eq.redundancy}
        onChange={(v) => set({ redundancy: v as Redundancy })} options={REDUNDANCIES.map((r) => [r, r] as const)} />
      <CatalogueRows eq={eq} setForm={setForm} catalogue={catalogue} />
      {catalogue.status === "ready" && <PanelChecklist eq={eq} setForm={setForm} rows={catalogue.components} />}
      <EqSelect id="equipment-template" label="Elevation template" value={eq.templatePreference}
        onChange={(v) => set({ templatePreference: v as "auto" | ElevationTemplateId })}
        options={[["auto", "Auto"], ...ELEVATION_TEMPLATE_IDS.map((t) => [t, t] as const)]} />
      <BatteriesInCabinetRows form={form} eq={eq} setForm={setForm} />
    </div>
  );
}
