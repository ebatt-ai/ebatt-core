// @vitest-environment jsdom
/**
 * EBATT-992 Sprint 3 — /battery-search offers no NiCd chemistry choice.
 *
 * The options list loses NiCd; a saved project whose chemistryPreference is
 * "NiCd" hydrates the form to a single disabled "NiCd (no longer offered)"
 * option, selected, and the search body still sends chemistry: "NiCd" so the
 * API answers zero rows rather than a different chemistry.
 *
 * Mocks and helpers are copied from project-prefill.test.tsx (the hoisted
 * mutable useProjectContext pattern and the fetch/auth mock shape).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent, within } from "@testing-library/react";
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

import BatterySearchClient, { CHEMISTRY_OPTIONS } from "@/app/battery-search/BatterySearchClient";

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

function card(id: number, ah: number, series: number, strings: number, margin: number) {
  return {
    battery: {
      id,
      model_name: `EBATT-992 12V${ah}`,
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: ah,
      manufacturer: "EBATT-992 Fixture Co",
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
const RESULT_100 = {
  success: true,
  result: { recommendation: card(9920001, 100, 10, 1, 0), alternatives: [], metadata: METADATA },
};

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

/** Every captured search POST body, in order. */
function searchBodies(): Record<string, unknown>[] {
  return vi.mocked(fetch).mock.calls
    .filter(([input]) => String(input).includes("/api/v1/batteries/search"))
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
}

/** The search form's Chemistry select, found through one of its options. */
function chemistrySelect(): HTMLSelectElement {
  const select = screen
    .getByRole("option", { name: "VRLA (Sealed Lead-Acid)" })
    .closest("select");
  if (!select) throw new Error("the Chemistry select was not found");
  return select as HTMLSelectElement;
}

describe("BatterySearchClient — NiCd is no longer offered (EBATT-992)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projectCtxMock.value.project = null;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("should export no NiCd option and render none when there is no project", async () => {
    expect(CHEMISTRY_OPTIONS.map((o) => o.value)).toEqual(["VRLA", "VLA", "LiFePO4"]);
    installFetchMock(RESULT_100);
    render(<BatterySearchClient />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Battery Search" })).toBeInTheDocument();
    });

    expect(screen.queryAllByRole("option", { name: /NiCd/ })).toHaveLength(0);
    const options = within(chemistrySelect())
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual([
      "VRLA (Sealed Lead-Acid)",
      "VLA (Flooded Lead-Acid)",
      "LiFePO4 (Lithium)",
    ]);
  });

  it("should show one disabled selected NiCd option for a stored project and still send NiCd", async () => {
    projectCtxMock.value.project = { ...ZR_108, chemistryPreference: "NiCd" };
    installFetchMock(RESULT_100);
    render(<BatterySearchClient />);

    const option = await screen.findByRole("option", { name: "NiCd (no longer offered)" });
    expect(option).toBeDisabled();
    expect((option as HTMLOptionElement).selected).toBe(true);
    expect(chemistrySelect()).toHaveValue("NiCd");
    expect(within(chemistrySelect()).queryAllByRole("option", { name: /NiCd/ })).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: /Search Batteries/i }));
    await waitFor(() => {
      expect(searchBodies()).toHaveLength(1);
    });
    expect(searchBodies()[0].chemistry).toBe("NiCd");
  });
});
