// @vitest-environment jsdom
/**
 * EBATT-301 Sprint 4 — rack-mode form UI (spec §5-Sprint-4 tests #1–#5,
 * plan P2/P3/P9).
 *
 * Real `DesignFormPanel` renders (no module mocks — plan P4 keeps the
 * prop-recorder mock in rack-catalog-partition.test.tsx). The gate is
 * exercised via the `rackModeEnabled` prop override (plan P2: a module const
 * consumed in its own module cannot be flipped by a module mock). Sprint 5
 * flipped the shipped default to `true` alongside the generate path; T5a/T5b
 * pin the gate-OFF contract via the prop seam, T5c pins the shipped default.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState, useEffect } from "react";
import DesignFormPanel, { INITIAL_FORM, RACK_MODE_ENABLED, type FormState } from "../DesignFormPanel";
import { formatRackConfigLabel } from "../rack-mode";
import { SEISMIC_CLASSES } from "@/lib/calculations/shared/rack-config-schemas";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { CabinetRow } from "@/lib/cabinets/types";
import type { RackConfigCandidate } from "@/lib/calculations/shared/rack-config-types";
import { chooseStudioModeIn, studioModeControlIn } from "../../../../e2e/fixtures/studio-mode";

const makeFrame = (over: Partial<CabinetRow>): CabinetRow =>
  ({
    id: "frame-1",
    name: "Open Frame",
    category: "rack_mount",
    width_mm: 600,
    height_mm: 2000,
    depth_mm: 400,
    is_open_frame: 1,
    frame_material: null,
    ...over,
  }) as CabinetRow;

const makeConfig = (over: Partial<RackConfigCandidate>): RackConfigCandidate => ({
  id: "rack-config-1",
  frameId: "frame-1",
  frameName: "C&D",
  tierCount: 3,
  tierSpacingMm: 400,
  tierDepthPositions: [1, 1, 1],
  unitsAlongLength: 4,
  perTierCapacity: [8, 8, 8],
  rackCapacity: 24,
  racksNeeded: 2,
  totalCapacity: 48,
  unusedPositions: 8,
  perTierLoadKg: 320,
  totalWeightKg: 1720,
  footprint: { rackWidthM: 0.6, rackDepthM: 0.4, totalAreaM2: 0.48 },
  floorLoadingKgM2: 3583.3,
  seismicRating: "UBC Zone 4",
  reviewStatus: "verified",
  scores: { footprint: 0.8, accessibility: 0.9, compliance: 0.7, seismic: 1, composite: 0.87 },
  ...over,
});

const RACK_FORM: FormState = { ...INITIAL_FORM, designMode: "rack" };

interface HarnessProps {
  initialForm?: FormState;
  onFormChange?: (form: FormState) => void;
  rackModeEnabled?: boolean;
  rackFrames?: CabinetRow[];
  rackConfigs?: RackConfigCandidate[] | null;
  rackConfigIndex?: number;
  onRackConfigSwitch?: (i: number) => void;
}

/**
 * Stateful wrapper so toggle clicks re-render (a bare controlled render would
 * swallow updates). Base props mirror the plan's fixture list. Undefined rack
 * props are equivalent to omitting them (destructure defaults apply).
 */
function Harness({ initialForm, onFormChange, ...rackProps }: HarnessProps): React.ReactElement {
  const [form, setForm] = useState<FormState>(initialForm ?? INITIAL_FORM);
  useEffect(() => {
    onFormChange?.(form);
  }, [form, onFormChange]);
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
      {...rackProps}
    />
  );
}

afterEach(cleanup);

describe("DesignFormPanel rack mode (EBATT-301 Sprint 4)", () => {
  it("T1: gate-on toggle renders; entering rack mode shows rack fields and hides cabinet-geometry controls", () => {
    const { getByRole, queryByRole, getByLabelText, getByText, queryByText } = render(
      <Harness rackModeEnabled={true} rackFrames={[makeFrame({})]} />,
    );
    // Toggle renders in cabinet mode; cabinet controls still present.
    expect(studioModeControlIn(screen, "cabinet")).toBeInTheDocument();
    expect(getByRole("button", { name: "Library" })).toBeInTheDocument();
    expect(getByText("Layout Preview")).toBeInTheDocument();
    expect(getByText("Include charger cabinet")).toBeInTheDocument();

    chooseStudioModeIn(screen, "rack", fireEvent);

    // Rack fields visible.
    expect(getByLabelText("Rack family")).toBeInTheDocument();
    expect(getByLabelText("Seismic zone")).toBeInTheDocument();
    expect(getByText("Battery weight (kg) — required for rack mode")).toBeInTheDocument();
    // Cabinet-geometry controls hidden (plan P9).
    expect(queryByRole("button", { name: "Library" })).toBeNull();
    expect(queryByRole("button", { name: "Custom" })).toBeNull();
    expect(queryByText("Layout Preview")).toBeNull();
    expect(queryByText("Include charger cabinet")).toBeNull();
  });

  it("T2: family select lists rackFrames grouped by material; auto option maps to rackFrameId ''", () => {
    let lastForm: FormState = RACK_FORM;
    const frames = [
      makeFrame({ id: "fr-a", name: "SBS A", frame_material: "steel" }),
      makeFrame({ id: "fr-b", name: "SBS B", frame_material: null, width_mm: 800 }),
    ];
    const { getByLabelText } = render(
      <Harness
        rackModeEnabled={true}
        rackFrames={frames}
        initialForm={RACK_FORM}
        onFormChange={(f) => { lastForm = f; }}
      />,
    );
    const select = getByLabelText("Rack family") as HTMLSelectElement;
    const options = Array.from(select.options).map((o) => o.textContent);
    expect(options).toEqual([
      "Auto — best fit across all families",
      "SBS A — 600×2000×400mm",
      "SBS B — 800×2000×400mm",
    ]);
    const groups = Array.from(select.querySelectorAll("optgroup")).map((g) => g.label);
    expect(groups).toEqual(["steel", "Open frame"]);

    fireEvent.change(select, { target: { value: "fr-a" } });
    expect(lastForm.rackFrameId).toBe("fr-a");
    fireEvent.change(select, { target: { value: "" } });
    expect(lastForm.rackFrameId).toBe("");
  });

  it("T3: seismic select offers None + the 7 SEISMIC_CLASSES in order", () => {
    const { getByLabelText } = render(<Harness rackModeEnabled={true} initialForm={RACK_FORM} />);
    const select = getByLabelText("Seismic zone") as HTMLSelectElement;
    const options = Array.from(select.options).map((o) => o.textContent);
    expect(options).toEqual(["None", ...SEISMIC_CLASSES]);
    expect(options).toHaveLength(8);
  });

  it("T4a: config select renders formatRackConfigLabel options and fires onRackConfigSwitch(i)", () => {
    const configs = [
      makeConfig({}),
      makeConfig({ id: "rack-config-2", frameName: "Alt", reviewStatus: "unreviewed" }),
    ];
    const onSwitch = vi.fn();
    const { getByLabelText, getByTitle } = render(
      <Harness
        rackModeEnabled={true}
        initialForm={RACK_FORM}
        rackConfigs={configs}
        rackConfigIndex={0}
        onRackConfigSwitch={onSwitch}
      />,
    );
    const select = getByLabelText("Configuration") as HTMLSelectElement;
    const options = Array.from(select.options).map((o) => o.textContent);
    expect(options).toEqual(configs.map((c) => formatRackConfigLabel(c)));
    // kg/m² carries the EBATT-299 indicative framing (plan P8).
    expect(getByTitle("indicative — structural verification by others")).toHaveTextContent("3583 kg/m²");

    fireEvent.change(select, { target: { value: "1" } });
    expect(onSwitch).toHaveBeenCalledTimes(1);
    expect(onSwitch).toHaveBeenCalledWith(1);
  });

  it("T4b: amber 'unreviewed data' badge present iff the shown config is not verified", () => {
    const configs = [
      makeConfig({}), // verified
      makeConfig({ id: "rack-config-2", reviewStatus: "unreviewed" }),
    ];
    const view = render(
      <Harness rackModeEnabled={true} initialForm={RACK_FORM} rackConfigs={configs} rackConfigIndex={0} onRackConfigSwitch={vi.fn()} />,
    );
    expect(view.queryByText("unreviewed data")).toBeNull();
    view.rerender(
      <Harness rackModeEnabled={true} initialForm={RACK_FORM} rackConfigs={configs} rackConfigIndex={1} onRackConfigSwitch={vi.fn()} />,
    );
    expect(view.getByText("unreviewed data")).toBeInTheDocument();
  });

  it("T5a: gate-off DOM is byte-identical with and without rack props", () => {
    const bare = render(<Harness rackModeEnabled={false} />).container.innerHTML;
    cleanup();
    const withRackProps = render(
      <Harness
        rackModeEnabled={false}
        rackFrames={[makeFrame({})]}
        rackConfigs={[makeConfig({})]}
        rackConfigIndex={0}
        onRackConfigSwitch={vi.fn()}
      />,
    ).container.innerHTML;
    expect(withRackProps).toBe(bare);
  });

  it("T5b: gate-off DOM is invariant in designMode — stale persisted 'rack' cannot leak UI", () => {
    const cabinetMode = render(<Harness rackModeEnabled={false} />).container.innerHTML;
    cleanup();
    const rackMode = render(
      <Harness rackModeEnabled={false} initialForm={RACK_FORM} />,
    ).container.innerHTML;
    expect(rackMode).toBe(cabinetMode);
  });

  it("T5c: shipped default is enabled — toggle renders by default, rack anchors stay hidden in cabinet mode", () => {
    // Sprint 5 flipped this consciously alongside the generate path (plan P9);
    // Sprint 4 pinned `false` on this exact line while the UI shipped dark.
    expect(RACK_MODE_ENABLED).toBe(true);
    const { queryByText } = render(<Harness rackFrames={[makeFrame({})]} />);
    expect(studioModeControlIn(screen, "rack")).toBeInTheDocument();
    expect(studioModeControlIn(screen, "cabinet")).toBeInTheDocument();
    // Rack-mode fields render only after the user picks Open rack.
    expect(queryByText("Rack family")).toBeNull();
    expect(queryByText("Seismic zone")).toBeNull();
    expect(queryByText(/Battery weight/)).toBeNull();
  });
});
