// @vitest-environment jsdom
/**
 * EBATT-634 Sprint 2 (spec §5 Sprint 2, cases 1-9): the block-voltage field's helper line, max 1500 and provenance
 * note (D1/D2), the picker's "catalog" source, and that the session-only batteryVoltageSource is never keyed by
 * modeInputsKey nor stored by buildStudioSelection. Real DesignInputSection/DesignNumberField; the modal is mocked.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";

import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import {
  DesignInputSection, DesignNumberField, INITIAL_FORM, type BlockVoltageSource, type FormState,
} from "../DesignFormPanel";
import StudioBatteriesSection, { BLOCK_VOLTAGE_HELPER, blockVoltageNote } from "../StudioBatteriesSection";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../equipment-mode";
import { modeInputsKey, type ModeKeyExtras } from "../mode-scene-cache";
import type { DesignMode } from "../rack-mode";
import { buildStudioSelection } from "../studio-selection";

const { PICKED } = vi.hoisted(() => {
  const picked: import("@/lib/batteries/schemas").PickerBattery = {
    id: 1, source: "catalog", manufacturer: "Axion", model_name: "AX-12V100", product_range: null,
    chemistry: "VRLA", nominal_voltage: 12, cell_count: 6, nominal_capacity_ah: 100, weight_kg: 30,
    dimensions: { length_mm: 330, width_mm: 173, height_mm: 220 }, design_life_years: 10,
  };
  return { PICKED: picked };
});

// Precedent: src/__tests__/tools/CosmicIEEE485SizingCalculator.test.tsx:158. BatteryPickerSection.tsx:5 imports this.
vi.mock("@/components/batteries/BatteryPickerModal", () => ({
  default: ({ isOpen, onSelect }: { isOpen: boolean; onSelect: (b: unknown, rates: unknown) => void }) =>
    isOpen ? <button onClick={() => onSelect(PICKED, {})}>pick-mock</button> : null,
}));

const LABEL = "Nominal Block Voltage (V)";
const CATALOGUE_NOTE = "Differs from the catalogue value for this battery (12 V).";
const DERIVED_108_18: BlockVoltageSource = { kind: "derived", systemVoltageV: 108, blockCount: 18 };

function Harness({ seed = INITIAL_FORM, voltageShown = true }: { seed?: FormState; voltageShown?: boolean }): React.ReactElement {
  const [form, setForm] = useState<FormState>(seed);
  return (
    <StudioBatteriesSection
      form={form}
      updateField={(f, v) => setForm((p) => ({ ...p, [f]: v }))}
      setForm={setForm}
      computedSystemVoltage={0}
      dimsHidden={false}
      voltageShown={voltageShown}
      systemLineShown
      Section={DesignInputSection}
      NumberField={DesignNumberField}
    />
  );
}

const field = (): HTMLInputElement => screen.getByLabelText(LABEL) as HTMLInputElement;
const type = (value: string): void => { fireEvent.change(field(), { target: { value } }); };
const note = (): HTMLElement | null => screen.queryByTestId("block-voltage-note");
function pick(): void {
  fireEvent.click(screen.getByText("Select Battery from Database"));
  fireEvent.click(screen.getByText("pick-mock"));
}

afterEach(cleanup);

describe("EBATT-634 block-voltage field (helper, max, provenance note)", () => {
  it("should render the block-voltage field with max 1500 and the helper line, never the old label (case 1)", () => {
    render(<Harness />);
    expect(field()).toHaveAttribute("max", "1500");
    expect(screen.getByText(BLOCK_VOLTAGE_HELPER)).toBeInTheDocument();
    expect(screen.queryByText("Nominal Cell Voltage (V)")).toBeNull();
  });

  it("should render neither the field nor the helper when voltageShown is false (case 2)", () => {
    render(<Harness voltageShown={false} />);
    expect(screen.queryByLabelText(LABEL)).toBeNull();
    expect(screen.queryByText(BLOCK_VOLTAGE_HELPER)).toBeNull();
  });

  it("should set the picked battery's 12 V with no note (case 3)", () => {
    render(<Harness />);
    pick();
    expect(field().value).toBe("12");
    expect(note()).toBeNull();
  });

  it("should note a hand edit off the catalogue value and keep the pick (case 4)", () => {
    render(<Harness />);
    pick();
    type("12.5");
    expect(note()).toHaveTextContent(CATALOGUE_NOTE);
    expect(screen.getByText("AX-12V100")).toBeInTheDocument();
    expect(screen.getByText("Change Battery")).toBeInTheDocument();
  });

  it("should remove the note when the value is edited back to the catalogue value (case 5)", () => {
    render(<Harness />);
    pick();
    type("12.5");
    type("12");
    expect(note()).toBeNull();
  });

  it("should show the derived hint while the field holds the quotient and drop it after a hand edit (case 6)", () => {
    render(<Harness seed={{ ...INITIAL_FORM, batteryNominalVoltage: "6", batteryVoltageSource: DERIVED_108_18 }} />);
    expect(note()).toHaveTextContent("Derived: 108 V ÷ 18 blocks. Pick a battery to use its data.");
    type("6.5");
    expect(note()).toBeNull();
  });
});

describe("EBATT-634 blockVoltageNote (case 7)", () => {
  const CAT: BlockVoltageSource = { kind: "catalog", catalogV: 12 };
  it.each<[string, string, BlockVoltageSource | undefined, string | null]>([
    ["catalog equal", "12", CAT, null],
    ["catalog differs", "12.5", CAT, CATALOGUE_NOTE],
    ["catalog with an empty field", "", CAT, null],
    ["catalog with a non-numeric field", "abc", CAT, null],
    ["derived equal", "6", DERIVED_108_18, "Derived: 108 V ÷ 18 blocks. Pick a battery to use its data."],
    ["derived with 1 block", "48", { kind: "derived", systemVoltageV: 48, blockCount: 1 },
      "Derived: 48 V ÷ 1 block. Pick a battery to use its data."],
    ["derived edited", "6.5", DERIVED_108_18, null],
    ["no source", "12", undefined, null],
  ])("should return the right line for %s", (_name, value, source, want) => {
    expect(blockVoltageNote(value, source)).toBe(want);
  });
});

/** Copied from studio-sidebar.test.ts:21-35 (itself from studio-selection-racks.test.ts): equipment mode with
 *  "Batteries in this cabinet" ticked keys and stores the battery fields, so cases 8 and 9 are not vacuous. */
const X: ModeKeyExtras = { chargerEnvelope: null, dcSendSavedAt: null };
const MODES: DesignMode[] = ["cabinet", "rack", "dc", "equipment"];
const EQ: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, rectificationKw: "6", voltageDc: "48",
  moduleComponentId: "eltek-flatpack2-48-2000-he", subrackComponentId: "eltek-flatpack2-shelf-1u-4pos",
  panelQuantities: { "generic-meter-panel-1u": "1", "generic-mccb-panel-2u-125a": "0", "x-blank": " " },
  templatePreference: "telecom-standard",
};
const BATTERY_FIELDS = {
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220",
  batteryCount: "4", batteryNominalVoltage: "12", batteryWeightKg: "30",
};
const BAT_EQ: EquipmentFormState = { ...EQ, batteriesInCabinet: true, batteryChemistry: "VRLA" };
const IN_CABINET_FORM: FormState = { ...INITIAL_FORM, ...BATTERY_FIELDS, designMode: "equipment", equipment: BAT_EQ };
const WITH_SOURCE: FormState = { ...IN_CABINET_FORM, batteryVoltageSource: { kind: "catalog", catalogV: 12 } };

describe("EBATT-634 batteryVoltageSource is session-only", () => {
  it.each(MODES)("should key %s mode the same with and without a source (case 8)", (m) => {
    expect(modeInputsKey(WITH_SOURCE, m, X)).toBe(modeInputsKey(IN_CABINET_FORM, m, X));
  });

  it("should store byte-identical selections with and without a source (case 9)", () => {
    const without = buildStudioSelection(IN_CABINET_FORM, DEFAULT_CLEARANCES);
    expect(without).not.toBeNull();
    expect(without?.equipment?.batteriesInCabinet).toBeDefined();
    expect(JSON.stringify(buildStudioSelection(WITH_SOURCE, DEFAULT_CLEARANCES))).toBe(JSON.stringify(without));
  });
});
