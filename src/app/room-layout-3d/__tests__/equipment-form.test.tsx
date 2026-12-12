// @vitest-environment jsdom
/** EBATT-593 Sprint 3: equipment form section, dark mount and lazy catalogue hook (spec §5 Sprint 3,
 *  tests 1–8) on the P2 hermetic fixture. Real DesignFormPanel renders, gate opened via the prop seam. */
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useEffect, useState } from "react";
import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { PowerComponentInput } from "@/lib/components/types";
import DesignFormPanel, { EQUIPMENT_MODE_ENABLED, INITIAL_FORM, type FormState } from "../DesignFormPanel";
import EquipmentFormSection, { RECTIFICATION_KW_LABEL, equipmentGenerateBlocked } from "../EquipmentFormSection";
import { INITIAL_EQUIPMENT_FORM } from "../equipment-mode";
import { useEquipmentCatalogue, type EquipmentCatalogue } from "../use-equipment-catalogue";
import { chooseStudioModeIn, studioModeControlIn } from "../../../../e2e/fixtures/studio-mode";

// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const READY: EquipmentCatalogue = { components: ROWS, status: "ready" };
const at = (voltageDc: string): FormState =>
  ({ ...INITIAL_FORM, designMode: "equipment", equipment: { ...INITIAL_EQUIPMENT_FORM, voltageDc } });
const lastForm = (spy: Mock): FormState => spy.mock.lastCall?.[0] as FormState;
const MCCB = "generic-mccb-panel-2u-125a";
const METER = "generic-meter-panel-1u";

/** Stateful wrapper so control edits re-render; `panel` mounts the real DesignFormPanel instead. */
function Harness({ initialForm = at("48"), onFormChange, catalogue = READY, panel = false, enabled }: {
  initialForm?: FormState; onFormChange?: (f: FormState) => void; catalogue?: EquipmentCatalogue;
  panel?: boolean; enabled?: boolean;
}): React.ReactElement {
  const [form, setForm] = useState<FormState>(initialForm);
  useEffect(() => { onFormChange?.(form); }, [form, onFormChange]);
  if (!panel) return <EquipmentFormSection form={form} setForm={setForm} catalogue={catalogue} />;
  return (
    <DesignFormPanel form={form} updateField={vi.fn()} setForm={setForm} cabinets={[]} getSelectedCabinet={() => null}
      effectiveCabinet={null} batteryDims={null} currentClearances={DEFAULT_CLEARANCES} computedSystemVoltage={48}
      loading={false} handleGenerate={vi.fn(async () => {})} workflowPrePopulated={false}
      equipmentModeEnabled={enabled} equipmentCatalogue={catalogue} />
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EquipmentFormSection (EBATT-593 Sprint 3)", () => {
  it("should list the 48 V modules with review badges, select the first, and label the kW field verbatim", () => {
    const { getByTestId, getByLabelText } = render(<Harness />);
    const select = getByTestId("equipment-module") as HTMLSelectElement;
    expect(Array.from(select.options, (o) => o.text)).toEqual(
      ["eltek-flatpack2-48-2000-he (unreviewed)", "test-other-series-48-2000 (unreviewed)"]);
    expect(select.value).toBe("eltek-flatpack2-48-2000-he");
    expect(getByLabelText(RECTIFICATION_KW_LABEL)).toBe(getByTestId("equipment-kw"));
  });

  it("should write voltageDc, show the no-module state and block Generate when 110 V has no module", () => {
    const spy = vi.fn();
    const { getByTestId, queryByTestId } = render(<Harness onFormChange={spy} />);
    fireEvent.change(getByTestId("equipment-voltage"), { target: { value: "110" } });
    expect(lastForm(spy).equipment?.voltageDc).toBe("110");
    expect(getByTestId("equipment-no-module")).toHaveTextContent("No rectifier module in the catalogue for 110 V DC");
    expect(queryByTestId("equipment-module")).toBeNull();
    expect(equipmentGenerateBlocked(lastForm(spy), ROWS)).toBe(true);
    expect(equipmentGenerateBlocked(at("48"), ROWS)).toBe(false);
  });

  it("should offer the auto sub-rack first and write an explicit sub-rack choice", () => {
    const spy = vi.fn();
    const { getByTestId } = render(<Harness onFormChange={spy} />);
    const subrack = getByTestId("equipment-subrack") as HTMLSelectElement;
    expect(subrack.options[0].text).toBe("Auto: test-shelf-agnostic-1u-6pos (unreviewed)");
    expect(subrack.value).toBe("");
    fireEvent.change(subrack, { target: { value: "eltek-flatpack2-shelf-1u-4pos" } });
    expect(lastForm(spy).equipment?.subrackComponentId).toBe("eltek-flatpack2-shelf-1u-4pos");
    expect(subrack.value).toBe("eltek-flatpack2-shelf-1u-4pos");
  });

  it("should list every panel row with its review status and merge successive quantity edits", () => {
    const spy = vi.fn();
    const { getByLabelText, getByTestId, container } = render(<Harness onFormChange={spy} />);
    const labels = [`${MCCB} (unreviewed)`, `${METER} (unreviewed)`, "test-dist-gaps-1u (verified)",
      "test-bms-no-uheight (unreviewed)", "test-changeover-1-5u (flagged)"];
    for (const label of labels) {
      expect(getByLabelText(label)).toHaveAttribute("data-testid", `equipment-panel-qty-${label.split(" ")[0]}`);
    }
    expect(container.querySelectorAll('[data-testid^="equipment-panel-qty-"]')).toHaveLength(labels.length);
    fireEvent.change(getByTestId(`equipment-panel-qty-${MCCB}`), { target: { value: "2" } });
    expect(lastForm(spy).equipment?.panelQuantities).toEqual({ [MCCB]: "2" });
    fireEvent.change(getByTestId(`equipment-panel-qty-${METER}`), { target: { value: "1" } });
    expect(lastForm(spy).equipment?.panelQuantities).toEqual({ [MCCB]: "2", [METER]: "1" });
  });

  it.each([
    ["loading", "Loading component catalogue…"],
    ["error", "Could not load the component catalogue. Reload the page to try again."],
  ] as const)("should show the %s status line and no module select", (status, text) => {
    const { getByRole, queryByTestId } = render(<Harness catalogue={{ components: [], status }} />);
    expect(getByRole("status")).toHaveTextContent(text);
    expect(queryByTestId("equipment-module")).toBeNull();
    expect(queryByTestId(`equipment-panel-qty-${MCCB}`)).toBeNull();
  });
});

describe("DesignFormPanel equipment mount (EBATT-593 Sprint 3)", () => {
  it("should stay dark by default, even on a stale equipment designMode", () => {
    expect(EQUIPMENT_MODE_ENABLED).toBe(false);
    const { queryByRole, queryByTestId, getByText } = render(<Harness panel initialForm={at("110")} />);
    expect(studioModeControlIn(screen, "equipment")).toBeNull();
    expect(queryByTestId("equipment-profile")).toBeNull();
    expect(getByText("Battery Dimensions")).toBeInTheDocument();
    expect(queryByRole("button", { name: "Generate Layout" })).toBeEnabled();
  });

  it("should render the section, hide battery inputs and disable Generate only when no module matches", () => {
    const blocked = render(<Harness panel enabled initialForm={at("110")} />);
    expect(studioModeControlIn(blocked, "equipment")).toBeInTheDocument();
    expect(blocked.getByTestId("equipment-profile")).toBeInTheDocument();
    expect(blocked.queryByText("Battery Dimensions")).toBeNull();
    expect(blocked.getByRole("button", { name: "Generate Layout" })).toBeDisabled();
    cleanup();
    const ok = render(<Harness panel enabled initialForm={at("48")} />);
    expect(ok.getByRole("button", { name: "Generate Layout" })).toBeEnabled();
  });
});

const BATTERY_ONLY = ["Clearance Preset", "Above Terminals (mm)", "Clearances (mm)", "Nominal Block Voltage (V)"];
const SYSTEM_LINE = /^System: /;
// Tag check keeps the matcher on the System-line <div> itself, never an ancestor.
const systemLine = (_: string, el: Element | null): boolean =>
  el?.tagName === "DIV" && SYSTEM_LINE.test(el.textContent ?? "");

describe("DesignFormPanel equipment-mode Clearances hygiene (EBATT-601 Sprint 3)", () => {
  const expectBatteryInputsShown = (view: ReturnType<typeof render>): void => {
    for (const label of BATTERY_ONLY) expect(view.queryByText(label)).toBeInTheDocument();
    expect(view.queryByText(systemLine)).toBeInTheDocument();
  };

  it("should hide the battery-only Clearances inputs in equipment mode and keep Sector Preset", () => {
    const view = render(<Harness panel enabled />);
    for (const label of BATTERY_ONLY) expect(view.queryByText(label)).toBeNull();
    expect(view.queryByText(systemLine)).toBeNull();
    expect(view.getByText("Sector Preset")).toBeInTheDocument();
    expect(view.getByRole("heading", { name: "Clearances" })).toBeInTheDocument();
    // EBATT-628 Sprint 5: with every battery row hidden the Batteries section holds only the no-batteries line.
    expect(within(view.getByTestId("studio-section-batteries")).getByTestId("studio-no-batteries")).toBeInTheDocument();
    expect(view.getByTestId("studio-section-clearances")).toBeInTheDocument();
  });

  it("should order Room, Batteries, Clearances in the sidebar (EBATT-628 Sprint 3)", () => {
    const follows = (a: Node, b: Node): boolean => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const inRack: FormState = { ...INITIAL_FORM, designMode: "equipment",
      equipment: { ...INITIAL_EQUIPMENT_FORM, voltageDc: "48", batteriesInCabinet: true } };
    for (const initialForm of [INITIAL_FORM, inRack]) {
      const view = render(<Harness panel enabled initialForm={initialForm} />);
      const batteries = view.getByTestId("studio-section-batteries");
      expect(follows(view.getByTestId("design-room-length"), batteries)).toBe(true);
      expect(follows(batteries, view.getByTestId("studio-section-clearances"))).toBe(true);
      // CHG-1 sits inside the Batteries section (cabinet mode only).
      const charger = view.container.querySelector("#include-charger-checkbox");
      if (initialForm === INITIAL_FORM) expect(charger !== null && batteries.contains(charger)).toBe(true);
      else expect(charger).toBeNull();
      cleanup();
    }
  });

  it("should show every battery-only input in battery mode", () => {
    expectBatteryInputsShown(render(<Harness panel enabled initialForm={INITIAL_FORM} />));
  });

  it("should keep the battery-only inputs when the gate is off on a stale equipment mode", () => {
    expectBatteryInputsShown(render(<Harness panel initialForm={at("48")} />));
  });

  it("should restore the battery-only inputs after switching back to Enclosed cabinet", () => {
    const view = render(<Harness panel enabled />);
    expect(view.queryByText("Nominal Block Voltage (V)")).toBeNull();
    chooseStudioModeIn(view, "cabinet", fireEvent);
    expect(view.getByText("Nominal Block Voltage (V)")).toBeInTheDocument();
    expect(view.getByText("Clearance Preset")).toBeInTheDocument();
  });
});

describe("useEquipmentCatalogue (EBATT-593 Sprint 3)", () => {
  it("should fetch nothing while disabled, then exactly once on first enable", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ success: true, result: { components: ROWS, total: 10 } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { result, rerender } = renderHook(({ on }) => useEquipmentCatalogue(on), { initialProps: { on: false } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current).toEqual({ components: [], status: "idle" });
    rerender({ on: true });
    await waitFor(() => expect(result.current).toEqual(READY));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/components?review_status=all", expect.anything());
    rerender({ on: true });
    rerender({ on: false });
    rerender({ on: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("should end in the error state with no rows when the fetch rejects", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("network down"); }));
    const { result } = renderHook(() => useEquipmentCatalogue(true));
    await waitFor(() => expect(result.current).toEqual({ components: [], status: "error" }));
  });
});
