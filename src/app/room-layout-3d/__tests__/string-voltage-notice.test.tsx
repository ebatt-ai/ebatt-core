// @vitest-environment jsdom
/**
 * EBATT-816 (walkthrough PRD D2, OD-5): the Batteries section's informational line.
 *
 * Cases 8-13 of the spec's §5 test list. Harness copied from `block-voltage-field.test.tsx`
 * (real `DesignInputSection` / `DesignNumberField`, the picker modal mocked) plus the
 * `studio-design-life-warning.test.tsx` mutable `useActiveProject` mock. The sentence is compared
 * with `textContent`/`toBe`, not `toHaveTextContent`, so its U+00D7 and single spaces are pinned.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState, type ReactElement } from "react";

import type { ProjectContext } from "@/lib/project-context/types";
import {
  DesignInputSection, DesignNumberField, INITIAL_FORM, type FormState,
} from "../DesignFormPanel";
import StudioBatteriesSection, { BLOCK_VOLTAGE_HELPER } from "../StudioBatteriesSection";

const activeProjectMock = vi.hoisted(() => ({ value: null as null | ProjectContext }));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => {
    throw new Error("StudioBatteriesSection must use the null-safe useActiveProject");
  },
  useActiveProject: () => activeProjectMock.value,
}));

vi.mock("@/components/batteries/BatteryPickerModal", () => ({ default: () => null }));

/** Only `systemVoltageV` is read by the notice; the rest of ProjectContext is irrelevant here. */
const project = (systemVoltageV: number | null): ProjectContext => ({ systemVoltageV } as unknown as ProjectContext);

const PINNED = "String: 10 × 12 V = 120 V nominal. Project system voltage: 125 V. Clearances are assessed at 120 V.";
const TEN_BY_TWELVE: FormState = { ...INITIAL_FORM, batteryCount: "10", batteryNominalVoltage: "12" };

interface HarnessProps {
  seed?: FormState;
  computedSystemVoltage?: number;
  dimsHidden?: boolean;
  voltageShown?: boolean;
  systemLineShown?: boolean;
  /** DesignFormPanel always passes the enclosure control; equipment mode can hide every row without it. */
  withLayout?: boolean;
}

function Harness({
  seed = TEN_BY_TWELVE,
  computedSystemVoltage = 120,
  dimsHidden = false,
  voltageShown = true,
  systemLineShown = true,
  withLayout = false,
}: HarnessProps): ReactElement {
  const [form, setForm] = useState<FormState>(seed);
  return (
    <StudioBatteriesSection
      form={form}
      updateField={(f, v) => setForm((p) => ({ ...p, [f]: v }))}
      setForm={setForm}
      computedSystemVoltage={computedSystemVoltage}
      dimsHidden={dimsHidden}
      voltageShown={voltageShown}
      systemLineShown={systemLineShown}
      Section={DesignInputSection}
      NumberField={DesignNumberField}
      layout={withLayout ? <p data-testid="batteries-layout-stub" /> : undefined}
    />
  );
}

const notice = (): HTMLElement | null => screen.queryByTestId("string-voltage-notice");
const sectionText = (): string => screen.getByTestId("studio-section-batteries").textContent ?? "";

afterEach(() => {
  cleanup();
  activeProjectMock.value = null;
});

describe("EBATT-816 the Studio's string-voltage notice", () => {
  it("should render the exact OD-5 sentence under the System line for a 125 V project (case 8)", () => {
    activeProjectMock.value = project(125);
    render(<Harness />);
    expect(notice()).not.toBeNull();
    expect(notice()?.textContent).toBe(PINNED);
    expect(sectionText()).toContain("System: 10 × 12V = 120V");
  });

  it("should render no notice when the project voltage equals the string voltage (case 9)", () => {
    activeProjectMock.value = project(120);
    render(<Harness />);
    expect(notice()).toBeNull();
    expect(sectionText()).toContain("System: 10 × 12V = 120V");
  });

  it("should render no notice in an anonymous Studio or with no project voltage (case 10)", () => {
    render(<Harness />);
    expect(notice()).toBeNull();
    cleanup();
    activeProjectMock.value = project(null);
    render(<Harness />);
    expect(notice()).toBeNull();
  });

  it("should render no notice in DC mode while the System line still renders (case 11)", () => {
    activeProjectMock.value = project(125);
    render(<Harness dimsHidden />);
    expect(notice()).toBeNull();
    expect(sectionText()).toContain("System: 10 × 12V = 120V");
  });

  it("should render no notice in equipment mode, where the System line is hidden (case 12)", () => {
    activeProjectMock.value = project(125);
    render(<Harness dimsHidden voltageShown={false} systemLineShown={false} withLayout />);
    expect(notice()).toBeNull();
    expect(sectionText()).not.toContain("System: 10 × 12V");
  });

  it("should leave the provenance note, identity line and helper text unchanged (case 13)", () => {
    activeProjectMock.value = project(125);
    const seeded: FormState = {
      ...INITIAL_FORM,
      batteryCount: "4",
      batteryNominalVoltage: "12.5",
      batteryVoltageSource: { kind: "catalog", catalogV: 12 },
      batteryModel: "AX-12V100",
      batteryManufacturer: "Axion",
    };
    render(<Harness seed={seeded} computedSystemVoltage={50} />);
    expect(screen.getByTestId("block-voltage-note").textContent).toBe(
      "Differs from the catalogue value for this battery (12 V).",
    );
    expect(screen.getByTestId("battery-identity-line").textContent).toBe("Battery: AX-12V100 (Axion)");
    expect(screen.getByText(BLOCK_VOLTAGE_HELPER)).toBeInTheDocument();
    expect(notice()?.textContent).toBe(
      "String: 4 × 12.5 V = 50 V nominal. Project system voltage: 125 V. Clearances are assessed at 50 V.",
    );
  });
});
