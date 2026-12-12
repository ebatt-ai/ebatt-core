// @vitest-environment jsdom
/**
 * EBATT-548 Sprint 2 — /battery-search shows and uses the active project
 * (#1129, #1130), through the real BatterySearchClient and
 * DesignLifeRequirementField with fetch mocked. Spec §5 Sprint 2, cases 1-6.
 * Mocks and helpers are copied from design-life-requirement.test.tsx (not
 * exported); the project mock is the hoisted mutable pattern from
 * shortlist-attach.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { ProjectContext } from "@/lib/project-context/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const projectCtxMock = vi.hoisted(() => ({
  value: {
    project: null as unknown,
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(async () => {}),
    activate: vi.fn(async () => {}),
    listProjects: vi.fn(async () => [] as unknown[]),
  } as Record<string, unknown>,
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => projectCtxMock.value,
  useActiveProject: () => projectCtxMock.value.project,
}));

vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => {
    throw new Error(
      "useAdminAuth must not be imported by BatterySearchClient after EBATT-204-Sprint2",
    );
  },
}));

vi.mock("lucide-react", () => ({
  Loader2: (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": "loader", ...props }),
}));

import BatterySearchClient from "@/app/battery-search/BatterySearchClient";

const MIN_LABEL = "Minimum design life (years)";
const PENDING = "design-life-pending";

function card(id: number, ah: number, series: number, strings: number, margin: number) {
  return {
    battery: {
      id,
      model_name: `EBATT-548 12V${ah}`,
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: ah,
      manufacturer: "EBATT-548 Fixture Co",
      cell_count: 6,
      weight_kg: ah * 0.24,
      dimensions: { length_mm: 330, width_mm: 173, height_mm: 220 },
    },
    score: { composite: 80, capacityFit: 80, dischargeRateAdequacy: 80, weightEfficiency: 80 },
    configuration: {
      cellsInSeries: series,
      stringsInParallel: strings,
      totalUnits: series * strings,
      totalWeightKg: series * strings * ah * 0.24,
      providedCapacityAh: ah * strings,
      capacityMarginPercent: margin,
    },
    reasoning: [],
  };
}

const METADATA = { candidatesEvaluated: 3, candidatesFiltered: 0, processingTimeMs: 5 };
const RESULT_108 = {
  success: true,
  result: { recommendation: card(5480002, 200, 9, 2, 25), alternatives: [card(5480003, 340, 9, 1, 6.25)], metadata: METADATA },
};
const RESULT_100 = {
  success: true,
  result: { recommendation: card(5480001, 100, 10, 1, 0), alternatives: [], metadata: METADATA },
};

const ZR_108 = {
  id: "p-zr108",
  name: "ZR Remote Substation 108 VDC",
  stage: 4,
  stageStatuses: {},
  shortlistBatteryIds: [],
  application: "substation",
  systemVoltageV: 108,
  backupTimeMinutes: 480,
  temperatureRangeC: { min: 15, max: 30 },
  chemistryPreference: "VRLA",
  sizingInputs: {
    agingFactor: null, endOfDischargeVpc: null, designMarginFactor: null,
    designLifeYears: 10, sizingTemperatureC: null,
  },
  ieee485Result: { requiredCellCapacity: 320 },
} as unknown as ProjectContext;

function installFetchMock(searchResult: unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/check")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ authenticated: true, user: { role: "user" } }),
        } as Response;
      }
      if (url.includes("/api/v1/batteries/search")) {
        return { ok: true, status: 200, json: async () => searchResult } as Response;
      }
      return { ok: false, status: 404, json: async () => ({ error: "not mocked" }) } as Response;
    }),
  );
}

/** Waits for the auth probe: every form control is disabled until it resolves. */
async function renderAuthed(): Promise<ReturnType<typeof render>> {
  const view = render(<BatterySearchClient />);
  await waitFor(() => {
    expect(screen.getByLabelText(MIN_LABEL)).toBeEnabled();
  });
  return view;
}

/** Every captured search POST body, in order. */
function searchBodies(): Record<string, unknown>[] {
  return vi.mocked(fetch).mock.calls
    .filter(([input]) => String(input).includes("/api/v1/batteries/search"))
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
}

/** The latest captured search body; throws if no search was sent. */
function lastSearchBody(): Record<string, unknown> {
  const bodies = searchBodies();
  if (bodies.length === 0) throw new Error("no /api/v1/batteries/search request was captured");
  return bodies[bodies.length - 1];
}

async function searchAndWaitFor(modelName: string): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: /Search Batteries/i }));
  await waitFor(() => {
    expect(screen.getByText(modelName)).toBeInTheDocument();
  });
}

/** Hydration ran: the project's 108 V is selected (the pre-EBATT-548 default is 125). */
async function waitForProjectVoltage(): Promise<void> {
  await waitFor(() => {
    expect(screen.getByLabelText("System Voltage")).toHaveValue("108");
  });
}

describe("BatterySearchClient — the active project fills the form (EBATT-548)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projectCtxMock.value.project = null;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("should offer and select the project's 108 V and pre-fill backup time and a pending design life", async () => {
    projectCtxMock.value.project = ZR_108;
    installFetchMock(RESULT_108);
    await renderAuthed();
    await waitForProjectVoltage();

    expect((screen.getByRole("option", { name: "108V" }) as HTMLOptionElement).selected).toBe(true);
    for (const name of ["24V", "48V", "110V", "125V", "250V", "480V", "Any / not sure yet"]) {
      expect(screen.getByRole("option", { name })).toBeInTheDocument();
    }
    expect(screen.getByLabelText("Backup Time (minutes)")).toHaveValue(480);
    expect(screen.getByLabelText("Min Capacity (Ah)")).toHaveValue(320);
    expect(screen.getByLabelText(MIN_LABEL)).toHaveValue(10);
    expect(screen.getByRole("button", { name: "Preference" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Requirement" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId(PENDING)).toBeVisible();

    fireEvent.change(screen.getByLabelText("System Voltage"), { target: { value: "48" } });
    expect(screen.getByLabelText("System Voltage")).toHaveValue("48");
    expect(screen.getByRole("option", { name: "108V" })).toBeInTheDocument();
  });

  it("should send the project's values without a design-life requirement and state each bank against 320 Ah", async () => {
    projectCtxMock.value.project = ZR_108;
    installFetchMock(RESULT_108);
    await renderAuthed();
    await waitForProjectVoltage();

    await searchAndWaitFor("EBATT-548 12V200");

    const body = lastSearchBody();
    expect(body).toMatchObject({
      systemVoltage: 108, minCapacityAh: 320, dischargeTimeMinutes: 480, temperatureMin: 15, temperatureMax: 30,
    });
    expect("designLifeRequirement" in body).toBe(false);
    expect(screen.getAllByTestId("bank-capacity").map((el) => el.textContent)).toEqual([
      "2P × 200 Ah = 400 Ah · meets the 320 Ah minimum",
      "1P × 340 Ah = 340 Ah · meets the 320 Ah minimum",
    ]);
    expect(screen.getByText(/200 Ah per unit/)).toBeInTheDocument();
  });

  it.each([
    { how: "clicking Preference", act: () => fireEvent.click(screen.getByRole("button", { name: "Preference" })), expected: { minimumYears: 10, provenance: "user_confirmed_soft" } },
    { how: "clicking Requirement", act: () => fireEvent.click(screen.getByRole("button", { name: "Requirement" })), expected: { minimumYears: 10, provenance: "user_confirmed_hard" } },
    { how: "editing the minimum", act: () => fireEvent.change(screen.getByLabelText(MIN_LABEL), { target: { value: "12" } }), expected: { minimumYears: 12, provenance: "user_confirmed_soft" } },
  ])("should end pending and send the design life after $how", async ({ act, expected }) => {
    projectCtxMock.value.project = ZR_108;
    installFetchMock(RESULT_108);
    await renderAuthed();
    await waitFor(() => {
      expect(screen.getByTestId(PENDING)).toBeInTheDocument();
    });

    act();
    expect(screen.queryByTestId(PENDING)).not.toBeInTheDocument();

    await searchAndWaitFor("EBATT-548 12V200");
    expect(lastSearchBody().designLifeRequirement).toEqual(expected);
  });

  it("should keep a backup time and design life typed before the project arrived (J4c)", async () => {
    installFetchMock(RESULT_108);
    const { rerender } = await renderAuthed();

    fireEvent.change(screen.getByLabelText("Backup Time (minutes)"), { target: { value: "60" } });
    fireEvent.change(screen.getByLabelText(MIN_LABEL), { target: { value: "20" } });

    projectCtxMock.value.project = ZR_108;
    rerender(<BatterySearchClient />);
    // Hydration has run only once the project's voltage shows; the "kept" checks follow it.
    await waitForProjectVoltage();

    expect(screen.getByLabelText("Backup Time (minutes)")).toHaveValue(60);
    expect(screen.getByLabelText(MIN_LABEL)).toHaveValue(20);
    expect(screen.queryByTestId(PENDING)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preference" })).toHaveAttribute("aria-pressed", "true");
  });

  it("should show the bank with no minimum clause when there is no project and Min Capacity is blank (J4e)", async () => {
    installFetchMock(RESULT_100);
    await renderAuthed();

    await searchAndWaitFor("EBATT-548 12V100");

    expect(screen.getByTestId("bank-capacity").textContent).toBe("1P × 100 Ah = 100 Ah");
    expect(screen.queryByRole("option", { name: "108V" })).not.toBeInTheDocument();
  });

  it("should leave backup time and design life empty when the project holds neither", async () => {
    projectCtxMock.value.project = {
      ...ZR_108,
      backupTimeMinutes: null,
      sizingInputs: {
        agingFactor: null, endOfDischargeVpc: null, designMarginFactor: null,
        designLifeYears: null, sizingTemperatureC: null,
      },
    };
    installFetchMock(RESULT_108);
    await renderAuthed();
    await waitForProjectVoltage();

    expect(screen.getByLabelText("Backup Time (minutes)")).toHaveValue(null);
    expect(screen.getByLabelText(MIN_LABEL)).toHaveValue(null);
    expect(screen.queryByTestId(PENDING)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preference" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Requirement" })).toBeDisabled();
  });
});
