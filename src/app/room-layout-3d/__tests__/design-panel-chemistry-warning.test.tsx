// @vitest-environment jsdom
/**
 * EBATT-820 Sprint 2 (operator amendment 7): the DesignFormPanel → StudioClearancesSection wiring.
 *
 * The section tests prove the component's `vrla`/`enclosure` contract; these cases prove the panel
 * computes those props from the form chemistry (picker / hand-off / URL carrier), the render-time
 * project-snapshot fallback (`hydratedBattery.chemistry`) and the cabinet-mode gate.
 *
 * A stateful harness passes the real `setForm` and the real `DesignInputSection` /
 * `DesignNumberField`, so the section renders exactly as it does in production.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";

import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import DesignFormPanel, { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../equipment-mode";
import type { HydratedBatteryIdentity } from "../use3DHydration";

const VRLA_SNAPSHOT: HydratedBatteryIdentity = {
  model: "RA-820 probe block",
  manufacturer: "RA-820",
  chemistry: "VRLA",
  capacityAh: 100,
  weightKg: null,
  widthMm: 170,
  depthMm: 400,
  heightMm: 220,
  nominalVoltageV: 12,
};

function Harness({ initialForm, hydratedBattery, rackModeEnabled, equipmentModeEnabled }: {
  initialForm: FormState;
  hydratedBattery?: HydratedBatteryIdentity | null;
  rackModeEnabled?: boolean;
  equipmentModeEnabled?: boolean;
}): React.ReactElement {
  const [form, setForm] = useState<FormState>(initialForm);
  return (
    <DesignFormPanel
      form={form}
      updateField={(field, value) => setForm((prev) => ({ ...prev, [field]: value }))}
      setForm={setForm}
      cabinets={[]}
      getSelectedCabinet={() => null}
      effectiveCabinet={null}
      batteryDims={null}
      currentClearances={DEFAULT_CLEARANCES}
      computedSystemVoltage={110}
      loading={false}
      handleGenerate={vi.fn(async () => {})}
      workflowPrePopulated={false}
      hydratedBattery={hydratedBattery}
      rackModeEnabled={rackModeEnabled}
      equipmentModeEnabled={equipmentModeEnabled}
    />
  );
}

const withGap = (over: Partial<FormState>): FormState => ({
  ...INITIAL_FORM,
  betweenBlocks: "4",
  ...over,
});

afterEach(() => cleanup());

describe("DesignFormPanel enclosure-VRLA gap warning (EBATT-820 amendment 7)", () => {
  it("D1: cabinet mode with a VRLA form chemistry shows the 5 mm warning", () => {
    const { getByTestId } = render(
      <Harness initialForm={withGap({ designMode: "cabinet", batteryChemistry: "VRLA" })} />,
    );
    expect(getByTestId("between-blocks-warning")).toHaveTextContent("5 mm");
    expect(getByTestId("between-blocks-warning")).toHaveTextContent("10.3.1");
  });

  it("D2: rack mode with the same chemistry shows no gap warning", () => {
    const { queryByTestId } = render(
      <Harness
        initialForm={withGap({ designMode: "rack", batteryChemistry: "VRLA" })}
        rackModeEnabled
      />,
    );
    expect(queryByTestId("between-blocks-warning")).toBeNull();
  });

  it("D3: cabinet mode falls back to the project snapshot's chemistry", () => {
    const { getByTestId } = render(
      <Harness
        initialForm={withGap({ designMode: "cabinet", batteryChemistry: undefined })}
        hydratedBattery={VRLA_SNAPSHOT}
      />,
    );
    expect(getByTestId("between-blocks-warning")).toHaveTextContent("5 mm");
  });

  it("D4: cabinet mode with no chemistry anywhere shows no gap warning", () => {
    const { queryByTestId } = render(
      <Harness
        initialForm={withGap({ designMode: "cabinet", batteryChemistry: undefined })}
        hydratedBattery={null}
      />,
    );
    expect(queryByTestId("between-blocks-warning")).toBeNull();
  });
});

const equipmentOf = (over: Partial<EquipmentFormState>): EquipmentFormState => ({
  ...INITIAL_EQUIPMENT_FORM,
  ...over,
});

describe("DesignFormPanel equipment-mode gap warning (EBATT-826)", () => {
  const vrlaForm = (over: Partial<EquipmentFormState> = {}, form: Partial<FormState> = {}): FormState =>
    withGap({
      designMode: "equipment",
      equipment: equipmentOf({ batteriesInCabinet: true, batteryChemistry: "VRLA", ...over }),
      ...form,
    });
  const harness = (initialForm: FormState): React.ReactElement =>
    <Harness initialForm={initialForm} equipmentModeEnabled />;

  it("T9: equipment mode, batteries in the cabinet, VRLA shows the 5 mm warning", () => {
    const { getByTestId } = render(harness(vrlaForm()));
    expect(getByTestId("between-blocks-warning")).toHaveTextContent("5 mm");
    expect(getByTestId("between-blocks-warning")).toHaveTextContent("10.3.1");
  });

  it.each(["VLA", ""] as const)(
    "T10: equipment mode with chemistry %s shows no gap warning",
    (chemistry) => {
      const { queryByTestId } = render(harness(vrlaForm({ batteryChemistry: chemistry })));
      expect(queryByTestId("between-blocks-warning")).toBeNull();
    },
  );

  it("T10b: batteriesInCabinet false closes both the warning and the gap field", () => {
    const { queryByTestId, container } = render(harness(vrlaForm({ batteriesInCabinet: false })));
    expect(queryByTestId("between-blocks-warning")).toBeNull();
    expect(container.querySelector("#design-field-between-blocks-mm")).toBeNull();
  });

  it("T11: equipment mode with separate open racks shows no gap warning", () => {
    const { queryByTestId } = render(harness(vrlaForm({ batteryEnclosure: "racks" })));
    expect(queryByTestId("between-blocks-warning")).toBeNull();
  });
});
