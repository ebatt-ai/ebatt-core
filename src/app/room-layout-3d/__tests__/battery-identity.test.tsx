// @vitest-environment jsdom
/**
 * EBATT-635 Sprint 1 (spec §5 Sprint 1, cases 1-7): the battery identity on FormState — the picker's identity payload
 * (J7), the card's X clearing it (J4), the sidebar identity line, and modeInputsKey keying batteryModel only (J8).
 * Real DesignInputSection/DesignNumberField; the modal is mocked (block-voltage-field.test.tsx:22-56).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";

import { DesignInputSection, DesignNumberField, INITIAL_FORM, type FormState } from "../DesignFormPanel";
import StudioBatteriesSection, { batteryIdentityLine } from "../StudioBatteriesSection";
import { modeInputsKey, type ModeKeyExtras } from "../mode-scene-cache";
import type { PickerBattery } from "@/lib/batteries/schemas";

const { PICK } = vi.hoisted(() => {
  const catalog: import("@/lib/batteries/schemas").PickerBattery = {
    id: 7, source: "catalog", manufacturer: "Axion", model_name: "AX-12V100", product_range: null,
    chemistry: "VRLA", nominal_voltage: 12, cell_count: 6, nominal_capacity_ah: 100, weight_kg: 30,
    dimensions: { length_mm: 330, width_mm: 173, height_mm: 220 }, design_life_years: 10,
  };
  return { PICK: { catalog, current: catalog } };
});

vi.mock("@/components/batteries/BatteryPickerModal", () => ({
  default: ({ isOpen, onSelect }: { isOpen: boolean; onSelect: (b: unknown, rates: unknown) => void }) =>
    isOpen ? <button onClick={() => onSelect(PICK.current, {})}>pick-mock</button> : null,
}));

const USER_BATTERY: PickerBattery = { ...PICK.catalog, id: "ub-1", source: "user", manufacturer: "Own", model_name: "MY-6V" };
const LINE = "battery-identity-line";
const REVIEW_LINE = "battery-review-status-line";
const REVIEW_TEXT = "Battery data review status: unreviewed";

/** EBATT-719 Sprint 4: the section mounts BatteryReviewStatusLine, so a catalogue pick reads
 *  GET /api/v1/batteries/{id}. Stub it file-wide; cases 4 and 6 keep their assertions. */
const batteryFetches: string[] = [];
function stubBatteryRead(): void {
  batteryFetches.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.startsWith("/api/v1/batteries/")) {
      batteryFetches.push(url);
      return new Response(JSON.stringify({ success: true, result: { battery: { review_status: "unreviewed" } } }), {
        status: 200,
      });
    }
    return new Response("{}", { status: 404 });
  }));
}

interface HarnessProps { seed?: FormState; dimsHidden?: boolean; voltageShown?: boolean; layout?: React.ReactNode }
let latest: FormState = INITIAL_FORM;

function Harness({ seed = INITIAL_FORM, dimsHidden = false, voltageShown = true, layout }: HarnessProps): React.ReactElement {
  const [form, setForm] = useState<FormState>(seed);
  latest = form;
  return (
    <StudioBatteriesSection
      form={form}
      updateField={(f, v) => setForm((p) => ({ ...p, [f]: v }))}
      setForm={setForm}
      computedSystemVoltage={0}
      dimsHidden={dimsHidden}
      voltageShown={voltageShown}
      systemLineShown={!dimsHidden}
      Section={DesignInputSection}
      NumberField={DesignNumberField}
      layout={layout}
    />
  );
}

function pick(battery: PickerBattery): void {
  PICK.current = battery;
  fireEvent.click(screen.getByText("Select Battery from Database"));
  fireEvent.click(screen.getByText("pick-mock"));
}

beforeEach(() => {
  stubBatteryRead();
});

afterEach(() => {
  cleanup();
  PICK.current = PICK.catalog;
  latest = INITIAL_FORM;
  vi.unstubAllGlobals();
});

describe("EBATT-635 batteryIdentityLine (case 1)", () => {
  it.each<[string, Pick<FormState, "batteryModel" | "batteryManufacturer">, string | null]>([
    ["model and manufacturer", { batteryModel: "M", batteryManufacturer: "Mf" }, "Battery: M (Mf)"],
    ["model only", { batteryModel: "M" }, "Battery: M"],
    ["neither", {}, null],
    ["manufacturer only", { batteryManufacturer: "Mf" }, null],
  ])("should return the right line for %s", (_name, form, want) => {
    expect(batteryIdentityLine(form)).toBe(want);
  });
});

describe("EBATT-635 sidebar identity line", () => {
  it("should show the line without the dimension inputs when DC mode hides the dims (case 2)", () => {
    render(<Harness seed={{ ...INITIAL_FORM, batteryModel: "M" }} dimsHidden voltageShown />);
    expect(screen.getByTestId(LINE)).toHaveTextContent("Battery: M");
    expect(screen.queryByLabelText("Width (mm)")).toBeNull();
  });

  it("should show no line when equipment mode hides the block voltage (case 3)", () => {
    render(<Harness seed={{ ...INITIAL_FORM, batteryModel: "M" }} dimsHidden voltageShown={false} layout={<p>layout</p>} />);
    expect(screen.getByText("layout")).toBeInTheDocument();
    expect(screen.queryByTestId(LINE)).toBeNull();
  });
});

describe("EBATT-635 picker identity payload and clear", () => {
  it("should set the catalogue id, model and manufacturer and keep the EBATT-634 fields when a catalogue battery is picked (case 4)", () => {
    render(<Harness />);
    pick(PICK.catalog);
    expect(latest).toMatchObject({
      batteryId: "7", batteryModel: "AX-12V100", batteryManufacturer: "Axion",
      batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryNominalVoltage: "12", batteryWeightKg: "30",
      batteryVoltageSource: { kind: "catalog", catalogV: 12 }, batteryChemistry: "VRLA",
    });
    expect(screen.getByTestId(LINE)).toHaveTextContent("Battery: AX-12V100 (Axion)");
  });

  it("should leave batteryId undefined and set the model and manufacturer when a user battery is picked (case 5)", () => {
    render(<Harness />);
    pick(USER_BATTERY);
    expect(latest.batteryId).toBeUndefined();
    expect(latest.batteryModel).toBe("MY-6V");
    expect(latest.batteryManufacturer).toBe("Own");
    expect(latest.batteryChemistry).toBe("VRLA"); // EBATT-820 T6: a user battery carries its chemistry too
  });

  it("should clear only the identity when the card's X is clicked (case 6)", () => {
    render(<Harness />);
    pick(PICK.catalog);
    const kept = (f: FormState): Partial<FormState> => ({
      batteryNominalVoltage: f.batteryNominalVoltage, batteryVoltageSource: f.batteryVoltageSource,
      batteryWidth: f.batteryWidth, batteryDepth: f.batteryDepth, batteryHeight: f.batteryHeight,
    });
    const afterPick = kept(latest);
    expect(latest.batteryChemistry).toBe("VRLA"); // EBATT-820 T5
    fireEvent.click(screen.getByTitle("Clear selection"));
    expect(latest.batteryId).toBeUndefined();
    expect(latest.batteryModel).toBeUndefined();
    expect(latest.batteryManufacturer).toBeUndefined();
    expect(latest.batteryChemistry).toBeUndefined(); // EBATT-820 T5: the X clears the carrier
    expect(screen.queryByTestId(LINE)).toBeNull();
    expect(kept(latest)).toEqual(afterPick);
    expect(afterPick.batteryNominalVoltage).toBe("12");
  });
});

describe("EBATT-719 studio battery review status line", () => {
  it("should show the review line for a form holding a catalogue battery, from one request", async () => {
    render(<Harness seed={{ ...INITIAL_FORM, batteryId: "812", batteryModel: "M" }} />);
    expect(await screen.findByTestId(REVIEW_LINE)).toHaveTextContent(REVIEW_TEXT);
    expect(batteryFetches).toEqual(["/api/v1/batteries/812"]);
  });

  it("should show no review line and make no request for a user battery", () => {
    render(<Harness />);
    pick(USER_BATTERY);
    expect(latest.batteryId).toBeUndefined();
    expect(screen.queryByTestId(REVIEW_LINE)).toBeNull();
    expect(batteryFetches).toEqual([]);
  });
});

describe("EBATT-635 modeInputsKey keys batteryModel only (case 7, J8)", () => {
  const X: ModeKeyExtras = { chargerEnvelope: null, dcSendSavedAt: null };
  const BASE: FormState = { ...INITIAL_FORM, batteryId: "7", batteryModel: "M", batteryManufacturer: "Mf" };
  it.each<[string, "cabinet" | "dc", Partial<FormState>, boolean]>([
    ["cabinet, model edit", "cabinet", { batteryModel: "N" }, true],
    ["cabinet, id edit", "cabinet", { batteryId: "8" }, false],
    ["cabinet, manufacturer edit", "cabinet", { batteryManufacturer: "Other" }, false],
    ["dc, model edit", "dc", { batteryModel: "N" }, false],
  ])("should change the key only when keyed: %s", (_name, mode, edit, changes) => {
    const before = modeInputsKey(BASE, mode, X);
    const after = modeInputsKey({ ...BASE, ...edit }, mode, X);
    expect(after !== before).toBe(changes);
  });
});
