// @vitest-environment jsdom
/**
 * EBATT-628: the mode-control contract of `e2e/fixtures/studio-mode.ts` (Sprint 1, tests 4–5) and the sidebar controls
 * that replaced the mode row (Sprint 5, spec §5 Sprint 5 tests 1–8). The real DesignFormPanel renders through a
 * stateful Harness (rack-form.test.tsx pattern); the DC payload is the summary-only cast of dc-form-panel.test.tsx.
 */
import { describe, it, expect, vi, afterEach, type Mock } from "vitest";
import { render, cleanup, fireEvent, within, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState, useEffect } from "react";
import DesignFormPanel, { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import {
  BATTERY_LAYOUT_LABEL, BATTERY_LAYOUT_OPTION_LABELS, EQUIPMENT_SECTION_TITLE, EQUIPMENT_TOGGLE_LABEL, NO_BATTERIES_LINE,
} from "../StudioModeSections";
import type { DesignMode } from "../rack-mode";
import { CABINET_TEMPLATES, DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import ComparisonPanel from "../ComparisonPanel";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../equipment-mode";
import type { DcSendToStudioPayload } from "@/lib/dc-systems/send-to-studio";
import type { DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import {
  chooseStudioModeIn, studioModeControlIn, studioModeMarker, type StudioFire, type StudioMode,
} from "../../../../e2e/fixtures/studio-mode";

/** Summary-surface fields only (cast, as in dc-form-panel.test.tsx — the panel reads nothing else). */
const rec = {
  system: {
    id: 12956, batteryVoltage: 108,
    chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 1800, chargerEnclosureDepthMm: 600,
    batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200, batteryEnclosureDepthMm: 600,
    vendorDescription: "Eaton",
  },
  genericSystemId: "GEN-108V-750AH",
  estimatedLandedCost: 40425,
  landedCostCurrency: "AUD",
  typicalHeatLoadW: 1234,
  reviewStatus: "unreviewed",
  dataVintage: "2019-2020",
  priceIndicative: true,
} as unknown as DcRecommendedSystemPayload;
const SEND: DcSendToStudioPayload = { version: 1, savedAt: 0, choice: "cheapest", recommendation: rec };

const MODES: StudioMode[] = ["cabinet", "rack", "dc", "equipment"];
/** The deleted mode row's button labels (Sprint 4 and before). */
const ROW_LABELS = ["Enclosed cabinet", "Open rack", "Equipment rack", "DC system"];
const at = (designMode: DesignMode, extra: Partial<FormState> = {}): FormState => ({ ...INITIAL_FORM, designMode, ...extra });
const lastForm = (spy: Mock): FormState => spy.mock.lastCall?.[0] as FormState;
const follows = (a: Node, b: Node): boolean => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
const charger = (view: ReturnType<typeof render>): HTMLInputElement | null =>
  view.container.querySelector<HTMLInputElement>("#include-charger-checkbox");

interface HarnessProps {
  initialForm?: FormState;
  onFormChange?: (form: FormState) => void;
  rackModeEnabled?: boolean;
  equipmentModeEnabled?: boolean;
  dcSend?: DcSendToStudioPayload | null;
}

/** Stateful wrapper so mode clicks re-render; `onFormChange` reads the form back. */
function Harness({ initialForm, onFormChange, ...gates }: HarnessProps): React.ReactElement {
  const [form, setForm] = useState<FormState>(initialForm ?? INITIAL_FORM);
  useEffect(() => { onFormChange?.(form); }, [form, onFormChange]);
  return (
    <DesignFormPanel form={form} updateField={(field, value) => setForm((prev) => ({ ...prev, [field]: value }))}
      setForm={setForm} cabinets={[]} getSelectedCabinet={() => null} effectiveCabinet={null} batteryDims={null}
      currentClearances={DEFAULT_CLEARANCES} computedSystemVoltage={110} loading={false}
      handleGenerate={vi.fn(async () => {})} workflowPrePopulated={false}
      equipmentCatalogue={{ components: [], status: "idle" }} {...gates} />
  );
}

const OPEN = { rackModeEnabled: true, equipmentModeEnabled: true, dcSend: SEND } as const;
const PAIRS = MODES.flatMap((from) => MODES.filter((to) => to !== from).map((to) => [from, to] as const));

afterEach(cleanup);

describe("sidebar mode controls (EBATT-628 Sprint 5)", () => {
  it("1: should order Room, Equipment, Batteries, Clearances", () => {
    const view = render(<Harness {...OPEN} />);
    const ids = ["design-room-length", "studio-section-equipment", "studio-section-batteries", "studio-section-clearances"];
    const els = ids.map((id) => view.getByTestId(id));
    for (let i = 1; i < els.length; i++) expect(follows(els[i - 1], els[i])).toBe(true);
  });

  it.each(MODES)("2: should render no mode-row button in %s mode", (m) => {
    const view = render(<Harness {...OPEN} initialForm={at(m)} />);
    for (const name of ROW_LABELS) expect(view.queryByRole("button", { name })).toBeNull();
  });

  it("3: should show the Equipment toggle iff both gates are open, and return to the remembered mode", () => {
    for (const [r, e] of [[true, true], [true, false], [false, true], [false, false]] as const) {
      const view = render(<Harness {...OPEN} rackModeEnabled={r} equipmentModeEnabled={e} />);
      const toggle = studioModeControlIn(view, "equipment");
      if (r && e) expect(toggle instanceof HTMLInputElement && toggle.type === "checkbox").toBe(true);
      else expect(toggle).toBeNull();
      cleanup();
    }
    const spy = vi.fn();
    const view = render(<Harness {...OPEN} initialForm={at("rack")} onFormChange={spy} />);
    fireEvent.click(view.getByTestId("studio-equipment-toggle"));
    expect(lastForm(spy).designMode).toBe("equipment");
    fireEvent.click(view.getByTestId("studio-equipment-toggle"));
    expect(lastForm(spy).designMode).toBe("rack");
  });

  it("4: should offer cabinet, rack and (with a held payload) dc, and keep the payload reachable after leaving dc", () => {
    const values = (v: ReturnType<typeof render>): string[] =>
      Array.from((v.getByTestId("studio-battery-layout") as HTMLSelectElement).options).map((o) => o.value);
    const spy = vi.fn();
    const open = render(<Harness {...OPEN} onFormChange={spy} />);
    expect(values(open)).toEqual(["cabinet", "rack", "dc"]);
    fireEvent.change(open.getByTestId("studio-battery-layout"), { target: { value: "rack" } });
    expect(lastForm(spy).designMode).toBe("rack");
    cleanup();
    expect(values(render(<Harness {...OPEN} dcSend={null} />))).toEqual(["cabinet", "rack"]);
    cleanup();
    const dc = render(<Harness {...OPEN} initialForm={at("dc")} onFormChange={spy} />);
    fireEvent.change(dc.getByTestId("studio-battery-layout"), { target: { value: "cabinet" } });
    expect(lastForm(spy).designMode).toBe("cabinet");
    expect(studioModeControlIn(dc, "dc")).toBeInTheDocument();
    fireEvent.change(dc.getByTestId("studio-battery-layout"), { target: { value: "dc" } });
    expect(dc.getByRole("button", { name: "Remove DC system" })).toBeInTheDocument();
  });

  it("5: should show the no-batteries line in Batteries until Include batteries is ticked", () => {
    const view = render(<Harness {...OPEN} initialForm={at("equipment")} />);
    const batteries = (): ReturnType<typeof within> => within(view.getByTestId("studio-section-batteries"));
    expect(batteries().getByTestId("studio-no-batteries")).toHaveTextContent(NO_BATTERIES_LINE);
    fireEvent.click(view.getByTestId("equipment-batteries-in-cabinet"));
    expect(batteries().getByTestId("equipment-battery-enclosure")).toBeInTheDocument();
    expect(view.queryByTestId("studio-no-batteries")).toBeNull();
  });

  it("6: should render CHG-1 in cabinet mode only and keep it ticked across Equipment on and off", () => {
    for (const m of MODES) {
      const view = render(<Harness {...OPEN} initialForm={at(m)} />);
      expect(charger(view) !== null).toBe(m === "cabinet");
      cleanup();
    }
    const spy = vi.fn();
    const view = render(<Harness {...OPEN} onFormChange={spy} />);
    fireEvent.click(charger(view) as HTMLInputElement);
    fireEvent.click(view.getByTestId("studio-equipment-toggle"));
    expect(charger(view)).toBeNull();
    fireEvent.click(view.getByTestId("studio-equipment-toggle"));
    expect(charger(view)).toBeChecked();
    expect(lastForm(spy)).toMatchObject({ designMode: "cabinet", includeCharger: true });
  });

  it.each(PAIRS)("7: should reach %s -> %s through chooseStudioModeIn", (from, to) => {
    const spy = vi.fn();
    const view = render(<Harness {...OPEN} initialForm={at(from)} onFormChange={spy} />);
    chooseStudioModeIn(view, to, fireEvent);
    expect(lastForm(spy).designMode).toBe(to);
  });

  it("8: should pin the sidebar strings byte-exact", () => {
    expect(EQUIPMENT_SECTION_TITLE).toBe("Equipment");
    expect(EQUIPMENT_TOGGLE_LABEL).toBe("Include an equipment rack");
    expect(BATTERY_LAYOUT_LABEL).toBe("Battery enclosure");
    expect(BATTERY_LAYOUT_OPTION_LABELS).toEqual({
      cabinet: "Enclosed cabinets", rack: "Open racks", dc: "DC system (sent from the configurator)",
    });
    expect(NO_BATTERIES_LINE).toBe("No batteries in this design. Tick \u201cInclude batteries\u201d under Equipment to add them.");
  });

  it("should render no mode control with the gate shut, and still show a held DC summary", () => {
    const shut = render(<Harness {...OPEN} rackModeEnabled={false} />);
    for (const m of ["cabinet", "rack", "equipment"] as const) expect(studioModeControlIn(shut, m)).toBeNull();
    cleanup();
    const dc = render(<Harness {...OPEN} rackModeEnabled={false} initialForm={at("dc")} />);
    expect(dc.getByRole("button", { name: "Remove DC system" })).toBeInTheDocument();
    expect(studioModeControlIn(dc, "dc")).toBeNull();
  });
});

describe("studio-mode helper contract (EBATT-628 Sprint 1)", () => {
  it("4: unticks a checkbox toggle before selecting an option, and ticks it only when unticked", () => {
    const calls: unknown[][] = [];
    const fire: StudioFire = {
      click: (el) => { calls.push(["click", el]); return fireEvent.click(el); },
      change: (el, init) => { calls.push(["change", el, init]); return fireEvent.change(el, init); },
    };
    const view = render(
      <div>
        <input type="checkbox" data-testid="studio-equipment-toggle" defaultChecked />
        <select data-testid="enclosure" defaultValue="rack">
          {(["cabinet", "rack", "dc"] as const).map((m) => <option key={m} value={m} data-testid={`studio-layout-${m}`}>{m}</option>)}
        </select>
      </div>,
    );
    const box = view.getByTestId("studio-equipment-toggle") as HTMLInputElement;
    const select = view.getByTestId("enclosure") as HTMLSelectElement;

    chooseStudioModeIn(view, "cabinet", fire);
    expect(calls).toEqual([["click", box], ["change", select, { target: { value: "cabinet" } }]]);
    expect(box.checked).toBe(false);
    expect(select.value).toBe("cabinet");

    calls.length = 0;
    chooseStudioModeIn(view, "equipment", fire);
    expect(calls).toEqual([["click", box]]);
    expect(box.checked).toBe(true);
    calls.length = 0;
    chooseStudioModeIn(view, "equipment", fire);
    expect(calls).toEqual([]);
  });

  it("5: names each control's SSR marker by its test id", () => {
    expect(studioModeMarker("equipment")).toBe('data-testid="studio-equipment-toggle"');
    expect(studioModeMarker("cabinet")).toBe('data-testid="studio-layout-cabinet"');
    expect(studioModeMarker("rack")).toBe('data-testid="studio-layout-rack"');
    expect(studioModeMarker("dc")).toBe('data-testid="studio-layout-dc"');
  });
});

/** Every number input is reachable through its own `<label for>`, and no two share an id. */
function expectNamedAndUnique(container: HTMLElement): string[] {
  const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="number"]'));
  expect(inputs.length).toBeGreaterThan(0);
  const ids = inputs.map((input) => {
    expect(input.id, input.outerHTML).not.toBe("");
    const label = container.querySelector(`label[for="${input.id}"]`);
    expect(label, `no <label for="${input.id}">`).not.toBeNull();
    expect(screen.getAllByLabelText(label?.textContent ?? "")).toContain(input);
    return input.id;
  });
  expect(new Set(ids).size).toBe(ids.length);
  return ids;
}

const withEquipment = (extra: Partial<EquipmentFormState>): FormState =>
  at("equipment", { equipment: { ...INITIAL_EQUIPMENT_FORM, batteriesInCabinet: true, ...extra } });

describe("EBATT-BUGFIX-1582: Design-tab number fields are named", () => {
  it.each([
    ["cabinet mode, custom cabinet", at("cabinet", { cabinetMode: "custom" }), ["design-cabinet-width", "design-field-width-mm"]],
    ["equipment, batteries in cabinet", withEquipment({}), ["design-field-nominal-block-voltage-v"]],
    ["equipment, separate custom cabinets", { ...withEquipment({ batteryEnclosure: "separate" }), cabinetMode: "custom" as const },
      ["design-cabinet-depth", "design-field-depth-mm"]],
    ["equipment, separate open racks", withEquipment({ batteryEnclosure: "racks" }), []],
    ["rack mode", at("rack"), ["design-field-battery-weight-kg-required-for-rack-mode"]],
  ])("should name every number input with a unique id: %s", (_name, form, expected) => {
    const view = render(<Harness {...OPEN} initialForm={form} />);
    const ids = expectNamedAndUnique(view.container);
    for (const id of ["design-room-length-input", ...expected]) expect(ids).toContain(id);
  });

  it("should resolve the voltage and room fields by label and keep their test ids", () => {
    render(<Harness {...OPEN} initialForm={withEquipment({})} />);
    expect(screen.getByLabelText("Nominal Block Voltage (V)")).toHaveAttribute("type", "number");
    const length = screen.getByLabelText("Length (m)");
    expect(length).toHaveAttribute("id", "design-room-length-input");
    expect(length).toHaveAttribute("data-testid", "design-room-length");
  });

  it("should name the five Config B clearance inputs in ComparisonPanel", () => {
    render(<ComparisonPanel cabinet={CABINET_TEMPLATES[0]} battery={{ width: 125, height: 230, depth: 170 }}
      batteryCount={20} baseClearances={DEFAULT_CLEARANCES} nominalVoltage={2} />);
    expect(screen.getAllByRole("spinbutton")).toHaveLength(5);
    for (const name of ["Rear", "Side", "Terminals", "Blocks gap", "Shelf"]) {
      expect(screen.getByLabelText(`${name} (mm), Config B`)).toHaveAttribute("type", "number");
    }
  });
});
