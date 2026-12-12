// @vitest-environment jsdom
/**
 * EBATT-815 Sprint 1: the Clearances section renders the owner's practice-value note, the cited
 * 100 mm rear/side default and its citation (spec §4.3; plan P5 cases 6-8).
 *
 * A stateful harness passes the real `setForm`/`updateField` and the real `DesignInputSection` /
 * `DesignNumberField` so selecting a preset exercises the shipped handlers, not a stub.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";

import { AISLE_HELP, CLEARANCE_PRACTICE_NOTE, CLEARANCE_PRESETS } from "@/lib/spatial/clearance-presets";
import { DesignInputSection, DesignNumberField, INITIAL_FORM, type FormState } from "../DesignFormPanel";
import StudioClearancesSection from "../StudioClearancesSection";

function Harness({ initialForm = INITIAL_FORM, clearancesShown = true, vrla = false, enclosure = false }: {
  initialForm?: FormState; clearancesShown?: boolean; vrla?: boolean; enclosure?: boolean;
}): React.ReactElement {
  const [form, setForm] = useState<FormState>(initialForm);
  const updateField = (field: keyof FormState, value: string | number): void => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };
  return (
    <StudioClearancesSection form={form} updateField={updateField} setForm={setForm}
      clearancesShown={clearancesShown} presets={CLEARANCE_PRESETS}
      Section={DesignInputSection} NumberField={DesignNumberField} vrla={vrla} enclosure={enclosure} />
  );
}

afterEach(() => cleanup());

describe("StudioClearancesSection (EBATT-815 Sprint 1)", () => {
  it("should render the practice note, the citation and the 100 mm rear/side defaults (case 6)", () => {
    const { getByTestId, getByLabelText } = render(<Harness />);
    expect(getByTestId("clearance-practice-note")).toHaveTextContent(CLEARANCE_PRACTICE_NOTE);
    expect(getByTestId("rear-side-default-help")).toHaveTextContent("Battery to wall 100 mm");
    expect(getByTestId("clearance-values-practice-note")).toHaveTextContent(CLEARANCE_PRACTICE_NOTE);
    expect((getByTestId("studio-rear-clearance") as HTMLInputElement).value).toBe("100");
    expect((getByTestId("studio-side-clearance") as HTMLInputElement).value).toBe("100");
    // The ids the Sprint 2 §8.A probe asserts (DesignNumberField derives `${testId}-input`).
    expect(getByLabelText("Rear (mm)").id).toBe("studio-rear-clearance-input");
    expect(getByLabelText("Side (mm)").id).toBe("studio-side-clearance-input");
  });

  it("should apply a named preset's five values and keep the note rendered (case 7)", () => {
    const { getByLabelText, getByTestId } = render(<Harness />);
    fireEvent.change(getByLabelText("Clearance Preset"), { target: { value: "telecom_indoor" } });

    expect((getByTestId("studio-rear-clearance") as HTMLInputElement).value).toBe("25");
    expect((getByTestId("studio-side-clearance") as HTMLInputElement).value).toBe("25");
    expect((getByLabelText("Above Terminals (mm)") as HTMLInputElement).value).toBe("280");
    expect((getByLabelText("Between Blocks (mm)") as HTMLInputElement).value).toBe("10");
    expect((getByLabelText("Shelf Thickness (mm)") as HTMLInputElement).value).toBe("10");
    expect(getByTestId("clearance-practice-note")).toHaveTextContent(CLEARANCE_PRACTICE_NOTE);
  });

  it("should keep only the Sector Preset select when clearancesShown is false (case 8)", () => {
    const { getByLabelText, queryByLabelText, queryByTestId } = render(<Harness clearancesShown={false} />);
    expect(getByLabelText("Sector Preset")).toBeInTheDocument();
    expect(queryByLabelText("Clearance Preset")).toBeNull();
    expect(queryByTestId("clearance-practice-note")).toBeNull();
    expect(queryByTestId("rear-side-default-help")).toBeNull();
  });

  it("should warn below 1.5 x the cell depth and ship the aisle help (Sprint 2 case 5)", () => {
    const { getByLabelText, getByTestId } = render(
      <Harness initialForm={{ ...INITIAL_FORM, batteryDepth: "500", aisleWidth: "700" }} />,
    );
    expect(getByTestId("aisle-width-warning")).toHaveTextContent("750");
    expect(getByTestId("aisle-help")).toHaveTextContent(AISLE_HELP);
    const aisle = getByLabelText("Aisle Width (mm)") as HTMLInputElement;
    expect(aisle.id).toBe("studio-aisle-width-input");
    expect(aisle.value).toBe("700");
  });

  it("should drop the warning at the 750 mm requirement (Sprint 2 case 6)", () => {
    const { queryByTestId } = render(
      <Harness initialForm={{ ...INITIAL_FORM, batteryDepth: "500", aisleWidth: "750" }} />,
    );
    expect(queryByTestId("aisle-width-warning")).toBeNull();
  });

  it("should not warn without a battery depth above the 600 mm minimum (Sprint 2 case 7)", () => {
    const { queryByTestId } = render(
      <Harness initialForm={{ ...INITIAL_FORM, batteryDepth: "", aisleWidth: "700" }} />,
    );
    expect(queryByTestId("aisle-width-warning")).toBeNull();
  });

  it("should warn on a between-blocks gap of 4 mm with VRLA in an enclosure (T13)", () => {
    const warn = render(
      <Harness vrla enclosure initialForm={{ ...INITIAL_FORM, betweenBlocks: "4" }} />,
    );
    expect(warn.getByTestId("between-blocks-warning")).toHaveTextContent("5 mm");
    expect(warn.getByTestId("between-blocks-warning")).toHaveTextContent("10.3.1");
    cleanup();
    const silent = render(
      <Harness vrla enclosure initialForm={{ ...INITIAL_FORM, betweenBlocks: "5" }} />,
    );
    expect(silent.queryByTestId("between-blocks-warning")).toBeNull();
  });

  it("should keep the gap warning scoped to VRLA in an enclosure (T14)", () => {
    const noVrla = render(<Harness enclosure initialForm={{ ...INITIAL_FORM, betweenBlocks: "4" }} />);
    expect(noVrla.queryByTestId("between-blocks-warning")).toBeNull();
    cleanup();
    const noEnclosure = render(<Harness vrla initialForm={{ ...INITIAL_FORM, betweenBlocks: "4" }} />);
    expect(noEnclosure.queryByTestId("between-blocks-warning")).toBeNull();
    cleanup();
    const aisleOnly = render(
      <Harness initialForm={{ ...INITIAL_FORM, aisleWidth: "590", betweenBlocks: "10" }} />,
    );
    expect(aisleOnly.getByTestId("aisle-width-warning")).toBeInTheDocument();
  });

  it("should pin the EN aisle minimum and the 1.5 x message (T15)", () => {
    const warn = render(
      <Harness initialForm={{ ...INITIAL_FORM, batteryDepth: "500", aisleWidth: "700" }} />,
    );
    expect(warn.getByTestId("aisle-width-warning")).toHaveTextContent("750");
    cleanup();
    const atRequirement = render(
      <Harness initialForm={{ ...INITIAL_FORM, batteryDepth: "500", aisleWidth: "750" }} />,
    );
    expect(atRequirement.queryByTestId("aisle-width-warning")).toBeNull();
  });

  it("should render the aisle field empty and un-warned from INITIAL_FORM (Sprint 2 case 8)", () => {
    const { getByTestId, queryByTestId } = render(<Harness />);
    expect((getByTestId("studio-aisle-width") as HTMLInputElement).value).toBe("");
    expect(queryByTestId("aisle-width-warning")).toBeNull();
  });

  it("should hide the aisle field and its help when clearancesShown is false (Sprint 2 case 9)", () => {
    const { getByLabelText, queryByTestId } = render(<Harness clearancesShown={false} />);
    expect(getByLabelText("Sector Preset")).toBeInTheDocument();
    expect(queryByTestId("studio-aisle-width")).toBeNull();
    expect(queryByTestId("aisle-help")).toBeNull();
  });
});
