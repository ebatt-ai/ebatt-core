"use client";

import { useState, useCallback } from "react";
import { Loader2 } from "lucide-react";
import { DEFAULT_CLEARANCES, type CabinetTemplate } from "@/lib/3d/cabinet-templates";
import { CLEARANCE_PRESETS, STUDIO_DEFAULT_REAR_MM, STUDIO_DEFAULT_SIDE_MM } from "@/lib/spatial/clearance-presets";
import type { CabinetRow } from "@/lib/cabinets/types";
import { resolveWeights, type SectorPresetId } from "@/lib/spatial/sector-presets";
import type { HydratedBatteryIdentity } from "./use3DHydration";
import { formatRackConfigLabel, type DesignMode } from "./rack-mode";
import type { EquipmentFormState } from "./equipment-mode";
import { equipmentGenerateBlocked } from "./EquipmentFormSection";
import type { EquipmentCatalogue } from "./use-equipment-catalogue";
import { SEISMIC_CLASSES } from "@/lib/calculations/shared/rack-config-schemas";
import type { RackConfigCandidate } from "@/lib/calculations/shared/rack-config-types";
import StudioBatteriesSection from "./StudioBatteriesSection";
import StudioClearancesSection from "./StudioClearancesSection";
import { StudioBatteryLayout, StudioEquipmentSection } from "./StudioModeSections";
import { clearanceWarningProps, renderedMode, type StudioGates } from "./studio-sidebar";
import LayoutPreview from "./LayoutPreview";
import ComparisonPanel from "./ComparisonPanel";
import { Button } from "@/components/ui/Button";
import { createLazyPanel } from "./StudioLazyPanel";
import type { DcSendToStudioPayload } from "@/lib/dc-systems/send-to-studio";

// EBATT-989 Sprint 2: the price line is not needed for the summary's first paint,
// so its chunk loads on demand. Named export: map it to the loader's default.
const LazyDcPickPrice = createLazyPanel(
  async () => ({ default: (await import("@/components/tools/DcPickPrice")).DcPickPrice }),
  "price line",
);

/**
 * EBATT-301 §2.4b dark gate — the rack-mode UI shipped dark in Sprint 4 and
 * was enabled here in Sprint 5, when the generate path landed. A visible
 * toggle with no generate path would have been the misleading state
 * Decision 3 forbids.
 */
export const RACK_MODE_ENABLED = true;

/** EBATT-593 Sprint 3 / EBATT-599: the default when the caller passes no gate — dark.
 *  /design-studio passes the server-decided catalogue gate (design-studio/page.tsx). */
export const EQUIPMENT_MODE_ENABLED = false;

/** EBATT-815: moved to a pure module (this file is over the 300-line cap); re-exported so every importer is unchanged. */
export { CLEARANCE_PRESETS };
export type ClearancePresetKey = keyof typeof CLEARANCE_PRESETS;

/** EBATT-634 (#1119): where `batteryNominalVoltage` came from. "catalog": a battery's data set it (picker pick,
 *  project snapshot, IEEE 485 hand-off; BATTID adds the URL batteryId) and `catalogV` is that battery's nominal
 *  voltage. A hand edit keeps it, so the field can say the value differs. "derived": a URL or prefill gave only a
 *  system voltage and its own block count. Absent: the default, or a restored value with no battery behind it. */
export type BlockVoltageSource =
  | { kind: "catalog"; catalogV: number }
  | { kind: "derived"; systemVoltageV: number; blockCount: number };

export interface FormState {
  roomLength: string;
  roomWidth: string;
  roomHeight: string;
  cabinetId: string;
  batteryWidth: string;
  batteryDepth: string;
  batteryHeight: string;
  batteryCount: string;
  terminalClearance: string;
  /** EBATT-634: the BLOCK voltage (one monobloc; a 2 V cell is one block). The name predates #1118 and is kept. */
  batteryNominalVoltage: string;
  /** EBATT-634: provenance of batteryNominalVoltage. Session-only, like batteryOnlyMode: never stored
   *  (buildStudioSelection picks fields) and never keyed (modeInputsKey ignores it). */
  batteryVoltageSource?: BlockVoltageSource;
  /** BATTID (D3, #1120): the battery the block fields describe — set by the picker, the project snapshot, the IEEE 485
   *  hand-off and the URL batteryId; a hand edit keeps them. batteryId is a catalogue row id only. Stored only in the
   *  studio battery block. EBATT-820: batteryChemistry is session-only (picker/hand-off/URL), never stored. */
  batteryId?: string;
  batteryModel?: string;
  batteryManufacturer?: string; batteryChemistry?: string;
  /** EBATT-299: weight of one battery block (kg), "" = unknown. Carrier field only — no visible input. */
  batteryWeightKg: string;
  cabinetMode: "library" | "custom";
  customCabinetWidth: string;
  customCabinetDepth: string;
  customCabinetHeight: string;
  customWallThickness: string;
  customCompartments: string;
  clearancePreset: ClearancePresetKey;
  sectorPreset: SectorPresetId;
  /** EBATT-301: which optimize path Generate runs. Default "cabinet". */
  designMode: DesignMode;
  /** EBATT-593: equipment-mode inputs; absent ⇒ INITIAL_EQUIPMENT_FORM. Optional so no
   *  existing FormState literal changes. Persisted as studioSelection.equipment (EBATT-608). */
  equipment?: EquipmentFormState;
  /** EBATT-301: open-frame family filter for rack mode; "" = all families (auto). */
  rackFrameId: string;
  /** EBATT-301: seismic demand class sent to the rack engine; "" = none.
   *  Non-"" values are members of SEISMIC_CLASSES (rack-config-schemas.ts L18). */
  seismicRequirement: string;
  /** EBATT-253 Sprint 4: place one extra cabinet tagged as the charger (CHG-1). */
  includeCharger: boolean;
  /** UNIFIED (EBATT-628): the battery-only mode Equipment off returns to; absent ⇒ "cabinet".
   *  Session-only: never stored (buildStudioSelection picks fields) and never keyed (modeInputsKey ignores it). */
  batteryOnlyMode?: "cabinet" | "rack";
  /** EBATT-815 P09: maintenance aisle width in mm. Session-only — no generate path reads it,
   *  it is never stored in studioSelection and modeInputsKey ignores it (the batteryOnlyMode rule). */
  aisleWidth?: string;
  rearClearance: string;
  sideClearance: string;
  betweenBlocks: string;
  shelfThickness: string;
}

export const INITIAL_FORM: FormState = {
  roomLength: "5",
  roomWidth: "4",
  roomHeight: "3",
  cabinetId: "",
  batteryWidth: "137",
  batteryDepth: "228",
  batteryHeight: "213",
  batteryCount: "8",
  terminalClearance: "180",
  batteryNominalVoltage: "2",
  batteryWeightKg: "",
  cabinetMode: "library",
  customCabinetWidth: "800",
  customCabinetDepth: "600",
  customCabinetHeight: "2000",
  customWallThickness: "3",
  customCompartments: "1",
  clearancePreset: "custom",
  aisleWidth: "",
  sectorPreset: "balanced",
  designMode: "cabinet",
  rackFrameId: "",
  seismicRequirement: "",
  includeCharger: false,
  rearClearance: String(STUDIO_DEFAULT_REAR_MM),
  sideClearance: String(STUDIO_DEFAULT_SIDE_MM),
  betweenBlocks: String(DEFAULT_CLEARANCES.between_blocks),
  shelfThickness: String(DEFAULT_CLEARANCES.shelf_thickness),
};

interface DesignFormPanelProps {
  form: FormState;
  updateField: (field: keyof FormState, value: string | number) => void;
  setForm: React.Dispatch<React.SetStateAction<FormState>>;
  cabinets: CabinetRow[];
  getSelectedCabinet: () => CabinetRow | null;
  effectiveCabinet: CabinetTemplate | null;
  batteryDims: { width: number; height: number; depth: number } | null;
  currentClearances: typeof DEFAULT_CLEARANCES;
  computedSystemVoltage: number;
  loading: boolean;
  handleGenerate: () => Promise<void>;
  workflowPrePopulated: boolean;
  /** EBATT-270 Sprint 3: read-only battery identity from project hydration. */
  hydratedBattery?: HydratedBatteryIdentity | null;
  /** EBATT-301 Sprint 4 (§4.6): open-frame rows for the rack-family select. */
  rackFrames?: CabinetRow[];
  /** EBATT-301 §4.6: ranked configs from the rack generate path (Sprint 5 wires values). */
  rackConfigs?: RackConfigCandidate[] | null;
  rackConfigIndex?: number;
  onRackConfigSwitch?: (i: number) => void;
  /** EBATT-301 Sprint 4 (plan P2): test-only override of the module dark gate.
   *  Production call sites omit it, so the shipped default is RACK_MODE_ENABLED. */
  rackModeEnabled?: boolean;
  /** EBATT-306 Sprint 5 (§4.5): the held one-shot DC send payload. Absent/null
   *  ⇒ the "dc" enclosure option and summary never render, even on a stale
   *  designMode "dc" (the both-conditions rule). */
  dcSend?: DcSendToStudioPayload | null;
  /** EBATT-306 Sprint 5: Remove action — the client drops the payload and
   *  returns designMode to "cabinet". */
  onClearDcSystem?: () => void;
  /** EBATT-386 Sprint 3: free-layout allowance note shown directly beneath the
   *  Generate button, so a signed-out visitor sees the limit at the point of
   *  action. Null/absent ⇒ nothing renders (signed-in visitors, and every
   *  pre-existing call site). */
  anonFreeUsesNote?: string | null;
  /** EBATT-593 Sprint 3: the lazily fetched equipment catalogue (absent ⇒ idle). */
  equipmentCatalogue?: EquipmentCatalogue;
  /** EBATT-599: server-decided by /design-studio (≥ 1 rectifier_module row visible to the tenant).
   *  Absent ⇒ EQUIPMENT_MODE_ENABLED (dark). */
  equipmentModeEnabled?: boolean;
  /** EBATT-BUGFIX-1622 (#1622): true while the client's cabinet catalogue fetch is in flight. Its callback
   *  auto-selects the first enclosed cabinet; a Generate before then draws a cabinet-less layout that the
   *  auto-select immediately makes stale, so the EBATT-605 mode keep (rightly) clears it. Absent ⇒ false. */
  cabinetCataloguePending?: boolean;
}

export default function DesignFormPanel({
  form, updateField, setForm, cabinets, getSelectedCabinet,
  effectiveCabinet, batteryDims, currentClearances, computedSystemVoltage,
  loading, handleGenerate, workflowPrePopulated, hydratedBattery,
  rackFrames, rackConfigs, rackConfigIndex, onRackConfigSwitch,
  dcSend, onClearDcSystem, anonFreeUsesNote, equipmentCatalogue, cabinetCataloguePending = false,
  rackModeEnabled = RACK_MODE_ENABLED, equipmentModeEnabled = EQUIPMENT_MODE_ENABLED,
}: DesignFormPanelProps): React.ReactElement {
  const [showCompare, setShowCompare] = useState(false);
  // The both-conditions rules (a gate off ⇒ a stale designMode renders nothing) live in renderedMode (studio-sidebar.ts).
  const gates: StudioGates = { modeControls: rackModeEnabled, equipment: equipmentModeEnabled, dcHeld: dcSend != null };
  const mode = renderedMode(form, gates);
  const rackModeActive = mode === "rack";
  const dcModeActive = mode === "dc";
  const equipmentModeActive = mode === "equipment";
  const batteryInputsHidden = dcModeActive || equipmentModeActive;
  // EBATT-606: "Batteries in this cabinet" re-shows the inputs the in-cabinet fit reads (dims, count,
  // clearances); every other battery-only control (charger toggle, preview, Compare) stays hidden.
  const batteriesInCabinet = equipmentModeActive && form.equipment?.batteriesInCabinet === true;
  const batteryDimsHidden = batteryInputsHidden && !batteriesInCabinet;

  const handleApplyRotation = useCallback(() => {
    const w = form.batteryWidth;
    const d = form.batteryDepth;
    setForm((prev) => ({ ...prev, batteryWidth: d, batteryDepth: w }));
  }, [form.batteryWidth, form.batteryDepth, setForm]);

  return (
    <>
      {workflowPrePopulated && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2">
          <p className="text-xs text-amber-200">
            Pre-loaded from AI workflow — verify and adjust before generating
          </p>
        </div>
      )}

      <DesignInputSection title="Room Dimensions">
        {/* EBATT-379 Sprint 5 (Arm A): stable test ids on the three room fields. EBATT-BUGFIX-1582: they also
            derive the inputs' ids (`design-room-length-input`), which each `<label htmlFor>` references. */}
        <DesignNumberField label="Length (m)" value={form.roomLength} onChange={(v) => updateField("roomLength", v)} step="0.1" testId="design-room-length" />
        <DesignNumberField label="Width (m)" value={form.roomWidth} onChange={(v) => updateField("roomWidth", v)} step="0.1" testId="design-room-width" />
        <DesignNumberField label="Height (m)" value={form.roomHeight} onChange={(v) => updateField("roomHeight", v)} step="0.1" testId="design-room-height" />
      </DesignInputSection>

      <StudioEquipmentSection form={form} setForm={setForm} gates={gates} Section={DesignInputSection}
        catalogue={equipmentCatalogue ?? { components: [], status: "idle" }} />

      <StudioBatteriesSection form={form} updateField={updateField} setForm={setForm} hydratedBattery={hydratedBattery}
        computedSystemVoltage={computedSystemVoltage} dimsHidden={batteryDimsHidden}
        voltageShown={!equipmentModeActive || batteriesInCabinet} systemLineShown={!equipmentModeActive}
        Section={DesignInputSection} NumberField={DesignNumberField}
        layout={<StudioBatteryLayout form={form} setForm={setForm} gates={gates} Section={DesignInputSection} updateField={updateField}
          cabinets={cabinets} getSelectedCabinet={getSelectedCabinet} effectiveCabinet={effectiveCabinet} currentClearances={currentClearances}
          rackFrames={rackFrames} rackConfigs={rackConfigs} rackConfigIndex={rackConfigIndex} onRackConfigSwitch={onRackConfigSwitch}
          NumberField={DesignNumberField} RackControl={RackModeSection}
          dcSummary={dcSend ? <DcSummarySection send={dcSend} onClearDcSystem={onClearDcSystem} /> : null} />} />
      <StudioClearancesSection form={form} updateField={updateField} setForm={setForm}
        clearancesShown={!equipmentModeActive || batteriesInCabinet} presets={CLEARANCE_PRESETS}
        Section={DesignInputSection} NumberField={DesignNumberField} {...clearanceWarningProps(form, gates, hydratedBattery?.chemistry)} />

      {!rackModeActive && !batteryInputsHidden && (
      <LayoutPreview
        cabinet={effectiveCabinet}
        battery={batteryDims}
        batteryCount={parseInt(form.batteryCount, 10) || 0}
        clearances={currentClearances}
        nominalVoltage={parseFloat(form.batteryNominalVoltage) || 0}
        onApplyRotation={handleApplyRotation}
      />
      )}

      {!rackModeActive && !batteryInputsHidden && effectiveCabinet && batteryDims && (
        <button
          onClick={() => setShowCompare((v) => !v)}
          className={`w-full rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            showCompare ? "bg-amber-600 text-white" : "bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-700"
          }`}
        >
          {showCompare ? "Hide Comparison" : "Compare Clearances"}
        </button>
      )}

      {!rackModeActive && !batteryInputsHidden && showCompare && effectiveCabinet && batteryDims && (
        <ComparisonPanel
          cabinet={effectiveCabinet}
          battery={batteryDims}
          batteryCount={parseInt(form.batteryCount, 10) || 0}
          baseClearances={currentClearances}
          nominalVoltage={parseFloat(form.batteryNominalVoltage) || 0}
          weights={resolveWeights(form.sectorPreset)}
        />
      )}

      <button
        onClick={handleGenerate}
        disabled={loading || cabinetCataloguePending
          || (equipmentModeActive && equipmentGenerateBlocked(form, equipmentCatalogue?.components ?? []))}
        className="w-full rounded-lg bg-emerald-600 px-4 py-3 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
      >
        {loading ? (
          <><Loader2 className="h-4 w-4 animate-spin" />Generating...</>
        ) : (
          "Generate Layout"
        )}
      </button>

      {/* EBATT-386 Sprint 3: free-layout allowance, visible BEFORE the click. */}
      {anonFreeUsesNote && (
        <p className="mt-2 text-center text-xs text-slate-400">{anonFreeUsesNote}</p>
      )}
    </>
  );
}

/**
 * EBATT-301 Sprint 4 (§4.6): the rack-mode replacement for the Library/Custom
 * block — family select, seismic select, the batteryWeightKg carrier field
 * made visible, and (once Sprint 5 wires `rackConfigs`) the configuration
 * select with its summary block. Reachable only when the dark gate is open
 * AND `form.designMode === "rack"`.
 */
export function RackModeSection({
  form, updateField, rackFrames, rackConfigs, rackConfigIndex, onRackConfigSwitch,
}: {
  form: FormState;
  updateField: (field: keyof FormState, value: string | number) => void;
  rackFrames?: CabinetRow[];
  rackConfigs?: RackConfigCandidate[] | null;
  rackConfigIndex?: number;
  onRackConfigSwitch?: (i: number) => void;
}): React.ReactElement {
  // Group open-frame rows for the <optgroup> structure (cabinet-select idiom).
  const byMaterial = new Map<string, CabinetRow[]>();
  for (const f of rackFrames ?? []) {
    const key = f.frame_material ?? "Open frame";
    const group = byMaterial.get(key);
    if (group) group.push(f);
    else byMaterial.set(key, [f]);
  }

  const configs = Array.isArray(rackConfigs) ? rackConfigs : [];
  const shownIndex = rackConfigIndex ?? 0;
  const shownConfig = configs.length > 0 ? configs[shownIndex] ?? configs[0] : undefined;

  return (
    <div className="space-y-2">
      <div>
        <label htmlFor="rack-family-select" className="block text-xs text-slate-400 mb-1">Rack family</label>
        <select
          id="rack-family-select"
          value={form.rackFrameId}
          onChange={(e) => updateField("rackFrameId", e.target.value)}
          className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
        >
          <option value="">Auto — best fit across all families</option>
          {[...byMaterial.entries()].map(([material, frames]) => (
            <optgroup key={material} label={material}>
              {frames.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} — {f.width_mm}×{f.height_mm}×{f.depth_mm}mm
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="seismic-zone-select" className="block text-xs text-slate-400 mb-1">Seismic zone</label>
        <select
          id="seismic-zone-select"
          value={form.seismicRequirement}
          onChange={(e) => updateField("seismicRequirement", e.target.value)}
          className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
        >
          <option value="">None</option>
          {SEISMIC_CLASSES.map((cls) => (
            <option key={cls} value={cls}>{cls}</option>
          ))}
        </select>
      </div>
      <DesignNumberField
        label="Battery weight (kg) — required for rack mode"
        value={form.batteryWeightKg}
        onChange={(v) => updateField("batteryWeightKg", v)}
        step="0.1"
        max="1000"
      />
      {shownConfig && (
        <div>
          <label htmlFor="rack-config-select" className="block text-xs text-slate-400 mb-1">Configuration</label>
          <select
            id="rack-config-select"
            value={shownIndex}
            onChange={(e) => onRackConfigSwitch?.(Number(e.target.value))}
            className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            {configs.map((c, i) => (
              <option key={c.id} value={i}>{formatRackConfigLabel(c)}</option>
            ))}
          </select>
          <div className="mt-2 rounded-lg border border-slate-700 bg-slate-800/50 px-3 py-2 space-y-1 text-xs text-slate-400">
            <div className="flex items-center justify-between">
              <span>{shownConfig.tierCount} tiers</span>
              <span>capacity {shownConfig.totalCapacity}</span>
            </div>
            <div className="flex items-center justify-between">
              <span title="indicative — structural verification by others">
                {Math.round(shownConfig.floorLoadingKgM2)} kg/m²
              </span>
              <span>seismic: {shownConfig.seismicRating ?? "—"}</span>
            </div>
            {shownConfig.reviewStatus !== "verified" && (
              <span className="inline-block rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-amber-200">
                unreviewed data
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * EBATT-306 Sprint 5 (§4.5): the DC-mode replacement for the Library/Custom
 * block — a read-only summary of the sent system plus the Remove action.
 * Field accesses and formatting mirror `RecommendationCard` in DcRecommendationCard.tsx (the
 * phase-gate surface: indicative price Pill, review status, the
 * "No battery cabinet" 0×0×0 variant). Values render as-received from the
 * payload, except the price — withheld at read time when its vintage has aged
 * (OD-37, EBATT-709). Reachable only when a payload is held AND form.designMode === "dc".
 */
function DcSummarySection({
  send, onClearDcSystem,
}: {
  send: DcSendToStudioPayload;
  onClearDcSystem?: () => void;
}): React.ReactElement {
  const rec = send.recommendation;
  const sys = rec.system;
  const dims = (h: number, w: number, d: number): string => `${h} × ${w} × ${d} mm`;
  // 207 catalog rows have 0×0×0 battery enclosures — real data, rendered as
  // text, never "0 × 0 × 0 mm" (the EBATT-305 §2.6 copy).
  const batteryEnclosure =
    sys.batteryEnclosureHeightMm === 0 &&
    sys.batteryEnclosureWidthMm === 0 &&
    sys.batteryEnclosureDepthMm === 0
      ? "No battery cabinet"
      : dims(sys.batteryEnclosureHeightMm, sys.batteryEnclosureWidthMm, sys.batteryEnclosureDepthMm);
  return (
    <div className="space-y-2">
      <div>
        <p className="text-sm text-slate-200">{sys.vendorDescription}</p>
        <p className="font-mono text-xs text-slate-500">{rec.genericSystemId}</p>
      </div>
      <LazyDcPickPrice rec={rec} tone="studio" asOf={new Date()} />
      <div className="space-y-1 text-xs">
        <DcSummaryRow label="Charger enclosure" value={dims(sys.chargerEnclosureHeightMm, sys.chargerEnclosureWidthMm, sys.chargerEnclosureDepthMm)} />
        <DcSummaryRow label="Battery enclosure" value={batteryEnclosure} />
        <DcSummaryRow label="Review status" value={rec.reviewStatus} />
        <DcSummaryRow label="Typical heat load" value={`${rec.typicalHeatLoadW.toLocaleString("en-US", { maximumFractionDigits: 1 })} W`} />
      </div>
      <Button variant="ghost" onClick={onClearDcSystem}>Remove DC system</Button>
    </div>
  );
}

function DcSummaryRow({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-slate-400">{label}</span>
      <span className="text-slate-200">{value}</span>
    </div>
  );
}

/** Was module-private; exported so the section components can take it as a prop (type-only import). `testId` is
 *  optional and attribute-only: React omits `data-testid` when it is undefined, so the Room and Cabinet boxes render
 *  the same DOM as before (UNIFIED EBATT-628 Sprint 3). */
export function DesignInputSection({ title, children, testId }: {
  title: string; children: React.ReactNode; testId?: string;
}): React.ReactElement {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3" data-testid={testId}>
      <h3 className="text-xs font-medium text-slate-300 mb-2">{title}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

/** EBATT-379 Sprint 5 (Arm A): `testId` is OPTIONAL and attribute-only (React omits an undefined `data-testid`).
 *  EBATT-BUGFIX-1582: `<label htmlFor>` names the input; `id` defaults to `${testId}-input`, else `design-field-<slug>`.
 *  Pass `id` where two rendered labels collide (CabinetModeControl W/D/H). No state, no effect, no handler change. */
export function DesignNumberField({
  label, value, onChange, step, min, max, testId, id: idProp,
}: {
  label: string; value: string; onChange: (v: string) => void; step: string; min?: string; max?: string; testId?: string; id?: string;
}): React.ReactElement {
  const id = idProp ?? (testId ? `${testId}-input` : `design-field-${slugify(label)}`);
  return (
    <div>
      <label htmlFor={id} className="block text-xs text-slate-400 mb-1">{label}</label>
      <input
        id={id}
        type="number"
        data-testid={testId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        step={step}
        min={min ?? "0"}
        max={max}
        className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-1.5 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
      />
    </div>
  );
}

/** Lowercase, runs of non-alphanumerics → "-", trimmed of "-": a stable DOM id fragment from a field label. */
function slugify(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** EBATT-BUGFIX-1582: Generate error-panel ref; module-level ⇒ mount-only, `key={error}` remounts. jsdom lacks it. */
export function scrollErrorIntoView(el: HTMLDivElement | null): void {
  el?.scrollIntoView?.({ block: "nearest" });
}
