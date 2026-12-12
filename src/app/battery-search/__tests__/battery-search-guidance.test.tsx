// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// --- Mocks (mirrors battery-search-admin-gate-removed.test.tsx) ---

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: null,
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(),
    // EBATT-328 Sprint 4: BatterySearchClient now destructures `activate` and
    // consumes `usePendingSave` (which reads useActiveProject), so both must be
    // exported by this mock or render throws.
    activate: vi.fn(async () => {}),
    listProjects: vi.fn(async () => []),
  }),
  useActiveProject: () => null,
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

// EBATT-261 Sprint 1: the under-specified (no-systemVoltage) branch returns a
// 200 success envelope carrying a `guidance` object instead of a ranked result.
const GUIDANCE_RESULT = {
  success: true,
  result: {
    recommendation: null,
    alternatives: [],
    metadata: { candidatesEvaluated: 0, candidatesFiltered: 0, processingTimeMs: 0 },
    guidance: {
      needsCriteria: true,
      missing: ["systemVoltage"],
      message:
        "Add a system voltage (e.g. 48 V or 125 V) to rank batteries. " +
        "Chemistry and application context alone can't size a battery bank.",
    },
  },
};

const RANKED_RESULT = {
  success: true,
  result: {
    recommendation: {
      battery: {
        id: 42,
        model_name: "TEST-100",
        chemistry: "VRLA",
        nominal_voltage: 12,
        nominal_capacity_ah: 100,
        manufacturer: "TestCo",
      },
      score: {
        composite: 82,
        capacityFit: 90,
        dischargeRateAdequacy: 80,
        weightEfficiency: 70,
      },
      configuration: {
        cellsInSeries: 10,
        stringsInParallel: 1,
        totalUnits: 10,
        totalWeightKg: 320,
        providedCapacityAh: 100,
        capacityMarginPercent: 10,
      },
      reasoning: ["Good capacity fit"],
    },
    alternatives: [],
    metadata: { candidatesEvaluated: 50, candidatesFiltered: 12, processingTimeMs: 7 },
  },
};

// Captures the request body of the last call to the advanced search endpoint.
let lastSearchBody: Record<string, unknown> | null = null;

function installFetchMock(searchResult: unknown): void {
  lastSearchBody = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/check")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ authenticated: true, user: { role: "user" } }),
        } as Response;
      }
      if (url.includes("/api/v1/batteries/search")) {
        if (init?.body) lastSearchBody = JSON.parse(init.body as string);
        return {
          ok: true,
          status: 200,
          json: async () => searchResult,
        } as Response;
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: "not mocked" }),
      } as Response;
    }),
  );
}

async function renderClient(): Promise<void> {
  render(<BatterySearchClient />);
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "Battery Search" })).toBeInTheDocument();
  });
}

describe("BatterySearchClient — guidance hint for under-specified queries (EBATT-261)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders the guidance payload as an amber hint, not the red error box", async () => {
    installFetchMock(GUIDANCE_RESULT);
    await renderClient();

    fireEvent.click(screen.getByRole("button", { name: /Search Batteries/i }));

    await waitFor(() => {
      expect(screen.getByText(/can't size a battery bank/i)).toBeInTheDocument();
    });

    // Amber inline hint with role="status" is shown.
    const hint = screen.getByRole("status");
    expect(hint).toHaveTextContent(/Add a system voltage/i);

    // The red error box is NOT present.
    expect(screen.queryByText(/Search failed/i)).not.toBeInTheDocument();
    expect(document.querySelector(".text-red-300")).toBeNull();
  });

  it("the System Voltage select contains an 'Any / not sure yet' option", async () => {
    installFetchMock(GUIDANCE_RESULT);
    await renderClient();

    expect(
      screen.getByRole("option", { name: "Any / not sure yet" }),
    ).toBeInTheDocument();
  });

  it("with voltage '', the request body omits systemVoltage", async () => {
    installFetchMock(GUIDANCE_RESULT);
    await renderClient();

    // Select the 'Any / not sure yet' (value="") voltage option. The select has
    // no associated label, so locate it via its own option element.
    const anyOption = screen.getByRole("option", { name: "Any / not sure yet" });
    const voltageSelect = anyOption.closest("select");
    expect(voltageSelect).not.toBeNull();
    fireEvent.change(voltageSelect as HTMLSelectElement, { target: { value: "" } });

    fireEvent.click(screen.getByRole("button", { name: /Search Batteries/i }));

    await waitFor(() => {
      expect(lastSearchBody).not.toBeNull();
    });

    expect(lastSearchBody).not.toHaveProperty("systemVoltage");
  });

  it("a normal ranked result still renders a result card (regression guard)", async () => {
    installFetchMock(RANKED_RESULT);
    await renderClient();

    fireEvent.click(screen.getByRole("button", { name: /Search Batteries/i }));

    await waitFor(() => {
      expect(screen.getByText("TEST-100")).toBeInTheDocument();
    });

    // No guidance hint on the ranked path.
    expect(screen.queryByText(/can't size a battery bank/i)).not.toBeInTheDocument();
  });
});

// EBATT-524 Sprint 1: a ranked result with a Weight Profile, in the current
// (four-key score, no weight key) or legacy (designLife on both) shape.
function rankedWithWeights(legacy: boolean): unknown {
  const score = { composite: 82, capacityFit: 90, dischargeRateAdequacy: 80, weightEfficiency: 70 };
  const weights = { capacityFit: 7 / 16, dischargeRate: 5 / 16, weightEfficiency: 4 / 16, source: "default" };
  return {
    success: true,
    result: {
      ...RANKED_RESULT.result,
      recommendation: {
        ...RANKED_RESULT.result.recommendation,
        score: legacy ? { ...score, designLife: 85 } : score,
        reasoning: ["Good capacity fit", "Design life: 12 years."],
      },
      metadata: {
        ...RANKED_RESULT.result.metadata,
        appliedWeights: legacy ? { ...weights, designLife: 0 } : weights,
      },
    },
  };
}

describe("BatterySearchClient — retired design-life score (EBATT-524)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each([
    { shape: "current", legacy: false },
    { shape: "legacy", legacy: true },
  ])("a ranked result draws no design-life bar or Life: weight ($shape shape)", async ({ legacy }) => {
    installFetchMock(rankedWithWeights(legacy));
    await renderClient();

    fireEvent.click(screen.getByRole("button", { name: /Search Batteries/i }));

    await waitFor(() => {
      expect(screen.getByText("TEST-100")).toBeInTheDocument();
    });

    expect(screen.getByText("Capacity fit")).toBeInTheDocument();
    expect(screen.queryByText("Design life")).toBeNull();
    expect(screen.queryByText(/^Life:/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/NaN/);
    expect(document.body.textContent).toContain("Capacity: 44%");
    expect(screen.getByText(/Design life: 12 years\./)).toBeInTheDocument();
  });
});
