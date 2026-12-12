// @vitest-environment jsdom
/**
 * EBATT-546 (#1132): the DC system configurator opens with the active project's
 * voltage, battery temperature, design margin and load profile, names them in a
 * note, keeps a form the user already edited, and writes nothing to the project.
 *
 * The REAL useDcConfiguratorState, DcConfiguratorStack, DcEnvironmentForm and
 * DcLoadProfileTable run. Only leaf boundaries are stubbed (scaffold copied from
 * dcsc-request-quote-race.test.tsx, without its section-form stubs). Real timers:
 * waitFor's 2 s timeout covers the 400 ms calculate debounce.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { DcSystemNumericOutputs } from "@/lib/calculations/shared/dc-system-types";
import type { ProjectContext, SizingInputs } from "@/lib/project-context/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

// The module wraps its default export in next/dynamic; the NAMED export is imported here.
vi.mock("next/dynamic", () => ({
  default: () => {
    function MockedDynamic(): React.ReactElement {
      return <div data-testid="mocked-dynamic" />;
    }
    return MockedDynamic;
  },
}));

vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () =>
      Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/DcSystemConfigReportPDF", () => ({ default: () => null }));

// Authenticated synchronously, so the debounced calculate effect is armed.
vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({
    state: "authenticated",
    user: { id: "u1", email: "u1@ebatt.ai", role: "user" },
    isAuthenticated: true,
  }),
}));

const projectCtxMock = vi.hoisted(() => ({
  value: {
    project: null as unknown,
    listProjects: vi.fn(async () => [] as unknown[]),
    activate: vi.fn(async () => {}),
    createProject: vi.fn(),
  } as Record<string, unknown>,
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => projectCtxMock.value,
  useActiveProject: () => (projectCtxMock.value.project as unknown) ?? null,
}));

vi.mock("@/hooks/useSaveToProject", () => ({
  useSaveToProject: () => ({
    save: vi.fn(async () => ({ docRegisterId: "reg" })),
    isSaving: false,
    error: null,
  }),
}));

vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import { CosmicDcSystemConfigurator } from "@/components/tools/CosmicDcSystemConfigurator";

// ── Fixtures ────────────────────────────────────────────────────────────────

const REQUIREMENT: DcSystemNumericOutputs & { warnings: string[] } = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.37,
  batteryTemperatureCorrectionFactor: 1.11,
  totalLoadWatts: 23_700,
  totalEnergyDemandWh: 20_270,
  designEnergyDemandWh: 34_000,
  optimumBatteryCapacityAh: 400,
  continuousLoadCurrentA: 23.1,
  optimumChargerContinuousRatingA: 60,
  warnings: [],
};

const CALCULATE_URL = "/api/v1/dc-systems/calculate";
const DEBOUNCE_WAIT = { timeout: 2000 };

const sizing = (s: Partial<SizingInputs>): SizingInputs => ({
  agingFactor: null, endOfDischargeVpc: null, designMarginFactor: null,
  designLifeYears: null, sizingTemperatureC: null, ...s,
});
/** Only the fields the helper reads; the rest of the record is irrelevant here. */
const project = (fields: Partial<ProjectContext>): ProjectContext =>
  ({ id: "zr", ...fields }) as ProjectContext;
/** The #1141 seed's steps (scripts/seed-zero-reentry-e2e.ts). */
const STEPS = [
  { durationMinutes: 1, loadKw: 7.9, label: "Standing + breaker trip" },
  { durationMinutes: 478, loadKw: 2.5, label: "Standing load" },
  { durationMinutes: 1, loadKw: 13.3, label: "Standing + breaker close" },
];
const ZR_108 = project({
  name: "ZR Remote Substation 108 VDC",
  systemVoltageV: 108,
  temperatureRangeC: { min: 15, max: 30 },
  loadProfile: { presetId: null, steps: STEPS },
  sizingInputs: sizing({ designMarginFactor: 1.15 }),
});
const ZR_SNAP = project({
  name: "ZR Snap",
  systemVoltageV: 110,
  temperatureRangeC: { min: 10, max: 30 },
  sizingInputs: sizing({ sizingTemperatureC: 17 }),
  ieee485Result: { designMargin: 1.2 },
  loadProfile: { presetId: null, steps: STEPS },
});

let fetchSpy: ReturnType<typeof vi.spyOn>;

function urlOf(input: unknown): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
}

function calculateCalls(): [unknown, RequestInit | undefined][] {
  return (fetchSpy.mock.calls as [unknown, RequestInit | undefined][]).filter(
    ([input]) => urlOf(input).includes(CALCULATE_URL),
  );
}

beforeEach(() => {
  projectCtxMock.value.project = null;
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (urlOf(input).includes(CALCULATE_URL)) {
      return new Response(JSON.stringify({ success: true, result: REQUIREMENT }), { status: 200 });
    }
    return new Response(JSON.stringify({ success: false }), { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CosmicDcSystemConfigurator — project pre-fill (EBATT-546)", () => {
  it("should open with the project's voltage, temperature, margin and load rows and name them in the note", async () => {
    projectCtxMock.value.project = ZR_108;
    render(<CosmicDcSystemConfigurator />);

    expect(await screen.findByTestId("dcsc-prefill-note")).toBeInTheDocument();
    expect(screen.getByLabelText("Nominal battery voltage")).toHaveValue("108");
    expect(screen.getByLabelText("Battery temperature")).toHaveValue("15");
    expect(screen.getByLabelText("Design margin")).toHaveValue(15);
    expect(screen.getByRole("row", { name: "Load 1: momentary, 7900 watts, 1 minutes" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Load 2: continuous, 2500 watts, 478 minutes" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Load 3: momentary, 13300 watts, 1 minutes" })).toBeInTheDocument();
    expect(screen.getByTestId("dcsc-prefill-note")).toHaveTextContent(
      "Pre-filled from ZR Remote Substation 108 VDC: nominal battery voltage, battery temperature, design margin, load profile.",
    );
  });

  it("should calculate the pre-filled form once and write nothing to the project", async () => {
    projectCtxMock.value.project = ZR_108;
    render(<CosmicDcSystemConfigurator />);

    await waitFor(() => expect(calculateCalls()).toHaveLength(1), DEBOUNCE_WAIT);
    const [, init] = calculateCalls()[0];
    expect(init?.method).toBe("POST");
    const body = JSON.parse(String(init?.body)) as {
      nominalBatteryVoltage: number;
      batteryTemperatureDegreesC: number;
      designMarginPercent: number;
      loads: { isContinuous: boolean; durationMinutes: number }[];
    };
    expect(body.nominalBatteryVoltage).toBe(108);
    expect(body.batteryTemperatureDegreesC).toBe(15);
    expect(body.designMarginPercent).toBe(15);
    expect(body.loads).toHaveLength(3);
    const continuous = body.loads.filter((l) => l.isContinuous);
    expect(continuous).toHaveLength(1);
    expect(continuous[0].durationMinutes).toBe(478);
    const urls = (fetchSpy.mock.calls as [unknown][]).map(([input]) => urlOf(input));
    expect(urls.some((u) => u.includes("/api/v1/projects"))).toBe(false);
  });

  it("should keep a form the user edited before the project arrived", async () => {
    const { rerender } = render(<CosmicDcSystemConfigurator />);
    fireEvent.change(screen.getByLabelText("Design margin"), { target: { value: "12" } });

    projectCtxMock.value.project = ZR_108;
    rerender(<CosmicDcSystemConfigurator />);

    await waitFor(() => expect(screen.getByLabelText("Design margin")).toHaveValue(12));
    expect(screen.getByLabelText("Nominal battery voltage")).toHaveValue("48");
    expect(screen.getAllByRole("row", { name: /^Load \d+:/ })).toHaveLength(1);
    expect(screen.queryByTestId("dcsc-prefill-note")).toBeNull();
  });

  it("should snap a non-catalog voltage and a non-tabulated temperature and say so", async () => {
    projectCtxMock.value.project = ZR_SNAP;
    render(<CosmicDcSystemConfigurator />);

    const note = await screen.findByTestId("dcsc-prefill-note");
    expect(screen.getByLabelText("Nominal battery voltage")).toHaveValue("108");
    expect(screen.getByLabelText("Battery temperature")).toHaveValue("15");
    expect(screen.getByLabelText("Design margin")).toHaveValue(20);
    expect(note).toHaveTextContent("design margin (IEEE 485 result)");
    expect(note).toHaveTextContent("Project voltage 110 V snapped to the nearest catalog voltage 108 V");
    expect(note).toHaveTextContent("Project temperature 17 °C is not a tabulated value; 15 °C is selected.");
  });

  it("should keep the defaults and show no note for a project holding none of the fields", async () => {
    projectCtxMock.value.project = { id: "p0", name: "Empty" };
    render(<CosmicDcSystemConfigurator />);

    expect(screen.getByLabelText("Nominal battery voltage")).toHaveValue("48");
    expect(screen.getByLabelText("Battery temperature")).toHaveValue("25");
    expect(screen.getByLabelText("Design margin")).toHaveValue(10);
    expect(
      screen.getByRole("row", { name: "Load 1: continuous, power not set, duration not set" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("row", { name: /^Load \d+:/ })).toHaveLength(1);
    expect(screen.queryByTestId("dcsc-prefill-note")).toBeNull();
  });
});
