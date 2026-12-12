// @vitest-environment jsdom
/** ENCLRACK (EBATT-626) Sprint 5, cases 33–38: the "Separate open racks" choice in the Battery enclosure select,
 *  rack mode's family / seismic / weight controls passed in (DP-R5) with no Configuration select (DP-R3), and the
 *  racks status line in Generate's refusal order. Real DesignFormPanel, stateful updateField (rack-form.test.tsx). */
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { cleanup, fireEvent, render, type RenderResult } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useEffect, useState } from "react";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import { RACK_FRAME } from "@/lib/3d/__tests__/fixtures/scene-golden-inputs";
import DesignFormPanel, { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import {
  BATTERY_ENCLOSURE_CHOICES, INITIAL_EQUIPMENT_FORM, IN_CABINET_DIMS_ERROR, type EquipmentFormState,
} from "../equipment-mode";
import { BATTERY_ENCLOSURE_OPTION_LABELS, RACKS_SIZED_ON_GENERATE } from "../BatteryEnclosureSection";
import { validateRackDesignForm } from "../rack-mode";
import type { EquipmentCatalogue } from "../use-equipment-catalogue";

const READY: EquipmentCatalogue = { components: [], status: "ready" };
const RACK_WEIGHT_LABEL = "Battery weight (kg) — required for rack mode";
const equipmentForm = (over: Partial<EquipmentFormState> = {}): FormState => ({
  ...INITIAL_FORM, designMode: "equipment", batteryWeightKg: "30",
  equipment: { ...INITIAL_EQUIPMENT_FORM, batteriesInCabinet: true, ...over },
});
const racksForm = (over: Partial<FormState> = {}): FormState => ({ ...equipmentForm({ batteryEnclosure: "racks" }), ...over });
const lastForm = (spy: Mock): FormState => spy.mock.lastCall?.[0] as FormState;
const stubFetch = (): void => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, result: [] }), { status: 200 })));
};

/** batteries-in-cabinet-form.test.tsx's panel Harness, with rack-form.test.tsx's stateful updateField. */
function Harness({ initialForm, onFormChange }: { initialForm: FormState; onFormChange?: (f: FormState) => void }): React.ReactElement {
  const [form, setForm] = useState<FormState>(initialForm);
  useEffect(() => { onFormChange?.(form); }, [form, onFormChange]);
  return (
    <DesignFormPanel form={form} updateField={(field, value) => setForm((prev) => ({ ...prev, [field]: value }))}
      setForm={setForm} cabinets={[]} getSelectedCabinet={() => null} effectiveCabinet={null} batteryDims={null}
      currentClearances={DEFAULT_CLEARANCES} computedSystemVoltage={48} loading={false} handleGenerate={vi.fn(async () => {})}
      workflowPrePopulated={false} equipmentModeEnabled equipmentCatalogue={READY} rackFrames={[RACK_FRAME]} />
  );
}

const select = (r: RenderResult, sel: string): HTMLSelectElement | null => r.container.querySelector<HTMLSelectElement>(sel);
const optionTexts = (el: HTMLSelectElement | null): string[] => Array.from(el?.options ?? [], (o) => o.text);
const rackWeightInput = (r: RenderResult): HTMLInputElement =>
  r.getByText(RACK_WEIGHT_LABEL).parentElement?.querySelector("input") as HTMLInputElement;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Battery enclosure — separate open racks (ENCLRACK EBATT-626 Sprint 5)", () => {
  it("should offer the three choices in order, ending with Separate open racks (case 33)", () => {
    stubFetch();
    const r = render(<Harness initialForm={equipmentForm()} />);
    const texts = optionTexts(r.getByTestId("equipment-battery-enclosure") as HTMLSelectElement);
    expect(texts).toEqual(BATTERY_ENCLOSURE_CHOICES.map((v) => BATTERY_ENCLOSURE_OPTION_LABELS[v]));
    expect(texts.at(-1)).toBe("Separate open racks");
  });

  it("should write racks and show family, seismic and weight, with no configuration, Library/Custom or count (case 34)", () => {
    stubFetch();
    const spy = vi.fn();
    const r = render(<Harness initialForm={equipmentForm()} onFormChange={spy} />);
    fireEvent.change(r.getByTestId("equipment-battery-enclosure"), { target: { value: "racks" } });
    expect(lastForm(spy).equipment?.batteryEnclosure).toBe("racks");
    const family = optionTexts(select(r, "#rack-family-select"));
    expect(family).toContain("Auto — best fit across all families");
    expect(family).toContain(`${RACK_FRAME.name} — ${RACK_FRAME.width_mm}×${RACK_FRAME.height_mm}×${RACK_FRAME.depth_mm}mm`);
    expect(select(r, "#seismic-zone-select")).not.toBeNull();
    expect(r.getByText(RACK_WEIGHT_LABEL)).toBeInTheDocument();
    expect(select(r, "#rack-config-select")).toBeNull();
    expect(r.queryAllByRole("button", { name: "Library" })).toHaveLength(0);
    expect(r.queryAllByRole("button", { name: "Custom" })).toHaveLength(0);
    expect(r.queryByTestId("equipment-enclosure-count")).toBeNull();
  });

  it("should keep the equipment weight field and the rack-mode weight field on the same value while racks is chosen (case 34b)", () => {
    stubFetch();
    const spy = vi.fn();
    const r = render(<Harness initialForm={racksForm()} onFormChange={spy} />);
    const equipmentWeight = r.getByTestId("equipment-battery-weight") as HTMLInputElement;
    expect(equipmentWeight.value).toBe("30");
    expect(rackWeightInput(r).value).toBe("30");
    fireEvent.change(rackWeightInput(r), { target: { value: "42" } });
    expect(lastForm(spy).batteryWeightKg).toBe("42");
    expect((r.getByTestId("equipment-battery-weight") as HTMLInputElement).value).toBe("42");
    fireEvent.change(r.getByTestId("equipment-battery-weight"), { target: { value: "25.5" } });
    expect(rackWeightInput(r).value).toBe("25.5");
  });

  it("should write the top-level rackFrameId and seismicRequirement from the shared selects (case 35, DP-R1)", () => {
    stubFetch();
    const spy = vi.fn();
    const r = render(<Harness initialForm={racksForm()} onFormChange={spy} />);
    fireEvent.change(select(r, "#rack-family-select") as HTMLSelectElement, { target: { value: RACK_FRAME.id } });
    expect(lastForm(spy).rackFrameId).toBe(RACK_FRAME.id);
    fireEvent.change(select(r, "#seismic-zone-select") as HTMLSelectElement, { target: { value: "UBC Zone 4" } });
    expect(lastForm(spy).seismicRequirement).toBe("UBC Zone 4");
  });

  const noWeight = racksForm({ batteryWeightKg: "" });
  const noWeightError = ((v) => (v.ok ? undefined : v.error))(validateRackDesignForm(noWeight));
  it.each<[string, FormState, string | undefined]>([
    ["the in-cabinet dims error for bad dims", racksForm({ batteryWidth: "" }), IN_CABINET_DIMS_ERROR],
    ["rack mode's weight refusal for an empty weight", noWeight, noWeightError],
    ["the sized-on-generate line for a weight of 30", racksForm(), RACKS_SIZED_ON_GENERATE],
  ])("should show %s on the racks status line, in Generate's order (case 36)", (_name, form, expected) => {
    stubFetch();
    expect(expected).toBeTruthy();
    const r = render(<Harness initialForm={form} />);
    expect(r.getByTestId("equipment-racks-status").textContent).toBe(expected);
  });

  it("should render rack mode's own section and no Battery enclosure select in rack mode (case 37)", () => {
    stubFetch();
    const r = render(<Harness initialForm={{ ...racksForm(), designMode: "rack" }} />);
    expect(r.queryByTestId("equipment-battery-enclosure")).toBeNull();
    expect(select(r, "#rack-family-select")).not.toBeNull();
  });

  it("should hide the rack controls and the racks status again when switched back to in-cabinet (case 38)", () => {
    stubFetch();
    const r = render(<Harness initialForm={equipmentForm()} />);
    const enclosure = r.getByTestId("equipment-battery-enclosure");
    fireEvent.change(enclosure, { target: { value: "racks" } });
    expect(select(r, "#rack-family-select")).not.toBeNull();
    fireEvent.change(enclosure, { target: { value: "in-cabinet" } });
    expect(select(r, "#rack-family-select")).toBeNull();
    expect(select(r, "#seismic-zone-select")).toBeNull();
    expect(r.queryByTestId("equipment-racks-status")).toBeNull();
  });
});
