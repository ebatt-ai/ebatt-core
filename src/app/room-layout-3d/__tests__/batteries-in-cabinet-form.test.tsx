// @vitest-environment jsdom
/** EBATT-606 Sprint 6 (spec §5 Sprint 6, cases 44–49b): the "Include batteries" checkbox, the battery
 *  inputs it re-shows in DesignFormPanel, and the BOM panel's in-cabinet sizing block. Real fit, real bridge.
 *  ENCLUI (EBATT-624) Sprint 5, cases 30–35: the label re-pin and the "Battery enclosure" control. */
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useEffect, useState } from "react";
import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { DEFAULT_CLEARANCES, type CabinetTemplate } from "@/lib/3d/cabinet-templates";
import { computeLayout } from "@/lib/3d/layout-calculator";
import { SEPARATE_COUNT_ERROR, SEPARATE_ENCLOSURE_PICK_ERROR } from "@/lib/3d/separate-enclosures";
import type { CabinetRow } from "@/lib/cabinets/types";
import {
  VENTED_IN_CABINET_WARNING, fitBatteriesBelowEquipment, vrlaH2Note, withBatteriesInCabinet, type InCabinetBattery,
} from "@/lib/3d/battery-in-cabinet";
import { BATTERY_WEIGHT_GAP_NOTE } from "@/lib/3d/bom-battery-in-cabinet";
import { bridgeEquipmentElevationToScene } from "@/lib/3d/equipment-scene-bridge";
import type { SceneData } from "@/lib/3d/scene-types";
import type { LayoutCandidate } from "@/lib/spatial/types";
import type { BatteryChemistry } from "@/lib/batteries/schemas";
import type { PowerComponentInput } from "@/lib/components/types";
import type { RackSlot } from "@/lib/calculations/shared/ru-slotting-types";
import BomPanel from "@/components/3d/BomPanel";
import { makeElevation, P } from "@/components/3d/__tests__/equipment-rack-fixtures";
import DesignFormPanel, { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import EquipmentFormSection, { BATTERIES_IN_CABINET_LABEL } from "../EquipmentFormSection";
import {
  BATTERY_ENCLOSURE_CHOICES, INITIAL_EQUIPMENT_FORM, IN_CABINET_DIMS_ERROR, type EquipmentFormState,
} from "../equipment-mode";
import { BATTERY_ENCLOSURE_OPTION_LABELS, fitChosenLine } from "../BatteryEnclosureSection";
import type { EquipmentCatalogue } from "../use-equipment-catalogue";

// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const READY: EquipmentCatalogue = { components: ROWS, status: "ready" };
const equipmentForm = (batteriesInCabinet?: boolean): FormState => ({
  ...INITIAL_FORM, designMode: "equipment", batteryWeightKg: "30",
  equipment: { ...INITIAL_EQUIPMENT_FORM, ...(batteriesInCabinet === undefined ? {} : { batteriesInCabinet }) },
});
const lastForm = (spy: Mock): FormState => spy.mock.lastCall?.[0] as FormState;

/** Stateful wrapper so control edits re-render; `panel` mounts the real DesignFormPanel instead. */
function Harness({
  initialForm, onFormChange, panel = false, systemVoltage = 48,
  effectiveCabinet = null, cabinets = [], getSelectedCabinet = () => null,
}: {
  initialForm: FormState; onFormChange?: (f: FormState) => void; panel?: boolean; systemVoltage?: number;
  effectiveCabinet?: CabinetTemplate | null; cabinets?: CabinetRow[]; getSelectedCabinet?: () => CabinetRow | null;
}): React.ReactElement {
  const [form, setForm] = useState<FormState>(initialForm);
  useEffect(() => { onFormChange?.(form); }, [form, onFormChange]);
  if (!panel) return <EquipmentFormSection form={form} setForm={setForm} catalogue={READY} />;
  return (
    <DesignFormPanel form={form} updateField={vi.fn()} setForm={setForm} cabinets={cabinets} getSelectedCabinet={getSelectedCabinet}
      effectiveCabinet={effectiveCabinet} batteryDims={null} currentClearances={DEFAULT_CLEARANCES} computedSystemVoltage={systemVoltage}
      loading={false} handleGenerate={vi.fn(async () => {})} workflowPrePopulated={false}
      equipmentModeEnabled equipmentCatalogue={READY} />
  );
}

// floor-42u-800 with a 1U meter panel at RU 42: a 41 RU zone, as the Sprint 4 render case (case 19 shape).
const METER_42: RackSlot[] = [
  { startRu: 42, ruHeight: 1, componentId: "generic-meter-panel-1u", componentType: "meter_panel", label: "meter", quantity: 1 },
];
const CANDIDATE: LayoutCandidate = {
  id: "layout-eq-1", arrangement: "LINEAR",
  positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
  rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
  scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
  effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
};
const bridgeScene = (): SceneData => bridgeEquipmentElevationToScene(
  CANDIDATE, { length: 8, width: 6, height: 3 }, makeElevation("floor-42u-800", METER_42, 41), P("floor-42u-800"), ROWS,
  { aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20 },
);
/** The real fit committed onto the real bridge scene; 173 × 330 × 220 mm blocks, 4 required, strings of 4 at 12 V. */
function inCabinetScene(chemistry: BatteryChemistry | null, weightKg: number | null): { scene: SceneData; perTier: number[] } {
  const battery: InCabinetBattery = { widthMm: 173, depthMm: 330, heightMm: 220, weightKg };
  const fit = fitBatteriesBelowEquipment({
    profile: P("floor-42u-800"), occupiedStartRus: [42], equipmentWeightKg: 0, battery, clearances: DEFAULT_CLEARANCES,
    required: 4, stringSize: 4, stringSizeSource: "voltage", chemistry,
  });
  return { scene: withBatteriesInCabinet(bridgeScene(), fit, battery, DEFAULT_CLEARANCES, 12), perTier: fit.perTier };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Batteries in this cabinet — form (EBATT-606 Sprint 6)", () => {
  it("should render the checkbox unchecked with the byte-exact label and no in-cabinet inputs (case 44 / ENCLUI case 30)", () => {
    const { getByLabelText, getByTestId, queryByTestId } = render(<Harness initialForm={equipmentForm()} />);
    const box = getByLabelText("Include batteries") as HTMLInputElement;
    expect(box).toBe(getByTestId("equipment-batteries-in-cabinet"));
    expect(BATTERIES_IN_CABINET_LABEL).toBe("Include batteries");
    expect(box.checked).toBe(false);
    expect(queryByTestId("equipment-battery-weight")).toBeNull();
    expect(queryByTestId("equipment-battery-chemistry")).toBeNull();
  });

  it("should write the tick, the weight and the chemistry, and hide the inputs again when unticked (case 45)", () => {
    const spy = vi.fn();
    const { getByTestId, queryByTestId } = render(<Harness initialForm={equipmentForm()} onFormChange={spy} />);
    fireEvent.click(getByTestId("equipment-batteries-in-cabinet"));
    expect(lastForm(spy).equipment?.batteriesInCabinet).toBe(true);
    const weight = getByTestId("equipment-battery-weight") as HTMLInputElement;
    expect(weight.value).toBe("30");
    fireEvent.change(weight, { target: { value: "31.5" } });
    expect(lastForm(spy).batteryWeightKg).toBe("31.5");
    const chem = getByTestId("equipment-battery-chemistry") as HTMLSelectElement;
    expect(Array.from(chem.options, (o) => o.text)).toEqual([
      "Unknown", "VRLA (valve-regulated)", "VLA (vented / flooded)", "NiCd (treated as vented)", "LiFePO4",
    ]);
    fireEvent.change(chem, { target: { value: "VLA" } });
    expect(lastForm(spy).equipment?.batteryChemistry).toBe("VLA");
    fireEvent.click(getByTestId("equipment-batteries-in-cabinet"));
    expect(lastForm(spy).equipment?.batteriesInCabinet).toBe(false);
    expect(queryByTestId("equipment-battery-weight")).toBeNull();
    expect(queryByTestId("equipment-battery-chemistry")).toBeNull();
  });

  it("should re-show dims, count, clearances and Nominal Block Voltage while ticked, but not the charger (case 46)", () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, result: [] }), { status: 200 })));
    const { getByText, container } = render(<Harness initialForm={equipmentForm(true)} panel />);
    expect(getByText("Battery Dimensions")).toBeInTheDocument();
    expect(getByText("Battery Count")).toBeInTheDocument();
    expect(getByText("Nominal Block Voltage (V)")).toBeInTheDocument();
    expect(container.querySelector("#clearance-preset-select")).not.toBeNull();
    expect(container.querySelector("#include-charger-checkbox")).toBeNull();
  });

  it("should keep the EBATT-601 equipment-mode hiding while unticked (case 47)", () => {
    const { queryByText, container } = render(<Harness initialForm={equipmentForm()} panel />);
    expect(queryByText("Battery Dimensions")).toBeNull();
    expect(queryByText("Battery Count")).toBeNull();
    expect(queryByText("Nominal Block Voltage (V)")).toBeNull();
    expect(container.querySelector("#clearance-preset-select")).toBeNull();
    expect(container.querySelector("#include-charger-checkbox")).toBeNull();
  });

  it("should not show the count × block voltage System line while ticked, since the fit splits it into strings (case 46b)", () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, result: [] }), { status: 200 })));
    // 48 V DC, 12 V blocks, count 8: the fit builds 2 strings of 4 at 48 V; count × block voltage would read 96 V.
    const ticked: FormState = { ...equipmentForm(true), batteryCount: "8", batteryNominalVoltage: "12" };
    ticked.equipment = { ...ticked.equipment!, voltageDc: "48" };
    const { getByText, queryByText, unmount } = render(<Harness initialForm={ticked} panel systemVoltage={96} />);
    expect(getByText("Nominal Block Voltage (V)")).toBeInTheDocument();
    expect(queryByText(/System:/)).toBeNull();
    expect(queryByText(/96V/)).toBeNull();
    unmount();
    // Battery mode keeps the line: there the count is a single string.
    const battery: FormState = { ...INITIAL_FORM, batteryCount: "24", batteryNominalVoltage: "2" };
    const { getByText: getInBattery } = render(<Harness initialForm={battery} panel />);
    expect(getInBattery(/System:/)).toBeInTheDocument();
  });
});

/** Byte-equal to separate-enclosures.test.ts's CUSTOM_600 (the case-4 Custom template). */
const CUSTOM_600: CabinetTemplate = {
  name: "Custom (600×600×1200)", type: "floor_standing", width: 600, depth: 600, height: 1200, wall_thickness: 3, compartments: 1,
};
/** 16 blocks of 173 × 330 × 220 mm, 30 kg, 12 V on a 48 V system. */
const sixteenBlocks = (over: Partial<EquipmentFormState> = {}): FormState => {
  const f = equipmentForm(true);
  return { ...f, batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryCount: "16",
    batteryWeightKg: "30", batteryNominalVoltage: "12", equipment: { ...f.equipment!, voltageDc: "48", ...over } };
};
/** The fit computed independently of the component. */
const F = computeLayout({
  cabinet: CUSTOM_600, totalBatteryCount: 16, clearances: DEFAULT_CLEARANCES,
  battery: { width: 173, height: 220, depth: 330, weight_kg: 30 },
}).cabinetsRequired;
const stubFetch = (): void => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, result: [] }), { status: 200 })));
};

describe("Battery enclosure control (ENCLUI EBATT-624 Sprint 5)", () => {
  it("should show the select only while ticked, with the three option labels in order and in-cabinet selected (case 31)", () => {
    stubFetch();
    const { queryByTestId, unmount } = render(<Harness initialForm={equipmentForm()} panel />);
    expect(queryByTestId("equipment-battery-enclosure")).toBeNull();
    unmount();
    const ticked = render(<Harness initialForm={equipmentForm(true)} panel />);
    const select = ticked.getByTestId("equipment-battery-enclosure") as HTMLSelectElement;
    const labels = BATTERY_ENCLOSURE_CHOICES.map((v) => BATTERY_ENCLOSURE_OPTION_LABELS[v]);
    expect(Array.from(select.options, (o) => o.text)).toEqual(labels);
    expect(labels).toEqual(["In this cabinet (space below the equipment)", "Separate enclosed cabinets", "Separate open racks"]);
    expect(select.value).toBe("in-cabinet");
    expect(ticked.getByLabelText("Battery enclosure")).toBe(select);
  });

  it("should write batteryEnclosure \"separate\" and render the Library and Custom buttons (case 32)", () => {
    stubFetch();
    const spy = vi.fn();
    const { getByTestId, queryAllByRole } = render(<Harness initialForm={equipmentForm(true)} onFormChange={spy} panel />);
    const q = (name: string): HTMLElement[] => queryAllByRole("button", { name });
    const [lib, custom] = [q("Library").length, q("Custom").length];
    fireEvent.change(getByTestId("equipment-battery-enclosure"), { target: { value: "separate" } });
    expect(lastForm(spy).equipment?.batteryEnclosure).toBe("separate");
    expect(q("Library").length).toBe(lib + 1);
    expect(q("Custom").length).toBe(custom + 1);
  });

  it("should read fit F, chosen C, raise but never lower the count, and set min to F (case 33, DP5)", () => {
    stubFetch();
    expect(F).toBe(3);
    expect(fitChosenLine(3, 4)).toBe("fit 3, chosen 4");
    const spy = vi.fn();
    const { getByTestId } = render(<Harness initialForm={sixteenBlocks({ batteryEnclosure: "separate" })}
      onFormChange={spy} panel effectiveCabinet={CUSTOM_600} />);
    const fit = getByTestId("equipment-enclosure-fit");
    const count = getByTestId("equipment-enclosure-count") as HTMLInputElement;
    expect(fit.textContent).toBe(`fit ${F}, chosen ${F}`);
    expect(count.min).toBe(String(F));
    fireEvent.change(count, { target: { value: String(F + 1) } });
    expect(fit.textContent).toBe(`fit ${F}, chosen ${F + 1}`);
    expect(lastForm(spy).equipment?.enclosureCount).toBe(String(F + 1));
    fireEvent.change(count, { target: { value: "1" } });
    expect(fit.textContent).toBe(`fit ${F}, chosen ${F}`);
  });

  it("should show the pick, dims and count errors in Generate's order, keeping the count input (case 34)", () => {
    stubFetch();
    const status = (form: FormState, cab: CabinetTemplate | null): { line: string | null; input: HTMLInputElement | null } => {
      const r = render(<Harness initialForm={form} panel effectiveCabinet={cab} />);
      const out = { line: r.getByTestId("equipment-enclosure-fit").textContent,
        input: r.queryByTestId("equipment-enclosure-count") as HTMLInputElement | null };
      r.unmount();
      return out;
    };
    const pick = status(sixteenBlocks({ batteryEnclosure: "separate" }), null);
    expect(pick.line).toBe(SEPARATE_ENCLOSURE_PICK_ERROR);
    expect(pick.input).not.toBeNull();
    const dims = status({ ...sixteenBlocks({ batteryEnclosure: "separate" }), batteryWidth: "" }, CUSTOM_600);
    expect(dims.line).toBe(IN_CABINET_DIMS_ERROR); // inCabinetBatteryInputs runs before separateCabinetsFit
    const bad = status(sixteenBlocks({ batteryEnclosure: "separate", enclosureCount: "abc" }), CUSTOM_600);
    expect(bad.line).toBe(SEPARATE_COUNT_ERROR);
    expect(bad.input).not.toBeNull();
    // jsdom sanitises an invalid type=number value to "", so the input shows "" while the form holds "abc".
    expect(bad.input?.value).toBe("");
  });

  it("should hide the cabinet control again for in-cabinet, keeping the case 46/47 assertions in both choices (case 35)", () => {
    stubFetch();
    const r = render(<Harness initialForm={sixteenBlocks({ batteryEnclosure: "separate" })} panel effectiveCabinet={CUSTOM_600} />);
    const reShown = (): void => {
      expect(r.getByText("Battery Dimensions")).toBeInTheDocument();
      expect(r.getByText("Battery Count")).toBeInTheDocument();
      expect(r.getByText("Nominal Block Voltage (V)")).toBeInTheDocument();
      expect(r.container.querySelector("#clearance-preset-select")).not.toBeNull();
      expect(r.container.querySelector("#include-charger-checkbox")).toBeNull();
    };
    const q = (name: string): HTMLElement[] => r.queryAllByRole("button", { name });
    reShown();
    const separateLib = q("Library").length;
    fireEvent.change(r.getByTestId("equipment-battery-enclosure"), { target: { value: "in-cabinet" } });
    expect(q("Library").length).toBe(separateLib - 1);
    expect(r.queryByTestId("equipment-enclosure-count")).toBeNull();
    expect(r.queryByTestId("equipment-enclosure-fit")).toBeNull();
    reShown();
  });
});

describe("BomPanel in-cabinet sizing block (EBATT-606 Sprint 6)", () => {
  it("should print the sizing sentence and the VRLA hydrogen note for a 2 × 2 fit (case 48)", () => {
    const { scene, perTier } = inCabinetScene("VRLA", 30);
    expect(perTier).toEqual([2, 2]);
    const { getByTestId, getAllByTestId, queryAllByTestId } = render(<BomPanel sceneData={scene} />);
    expect(getByTestId("bom-battery-in-cabinet-sizing").textContent).toBe("4 of 4 blocks fit in the cabinet: 2 tiers × 2 blocks");
    expect(getAllByTestId("bom-battery-in-cabinet-note").map((p) => p.textContent)).toEqual([vrlaH2Note(4)]);
    expect(queryAllByTestId("bom-data-gap").map((p) => p.textContent)).not.toContain(BATTERY_WEIGHT_GAP_NOTE);
  });

  it("should print the vented warning and the battery-weight gap for a VLA fit with no weight (case 49)", () => {
    const { getAllByTestId } = render(<BomPanel sceneData={inCabinetScene("VLA", null).scene} />);
    expect(getAllByTestId("bom-battery-in-cabinet-note").map((p) => p.textContent)).toContain(VENTED_IN_CABINET_WARNING);
    expect(getAllByTestId("bom-data-gap").map((p) => p.textContent)).toContain(BATTERY_WEIGHT_GAP_NOTE);
  });

  it("should render no in-cabinet block for an equipment scene without the summary (case 49b)", () => {
    const { getByTestId, queryByTestId, queryAllByTestId } = render(<BomPanel sceneData={bridgeScene()} />);
    expect(getByTestId("bom-equipment-sizing")).toBeInTheDocument();
    expect(queryByTestId("bom-battery-in-cabinet-sizing")).toBeNull();
    expect(queryAllByTestId("bom-battery-in-cabinet-note")).toHaveLength(0);
  });
});
