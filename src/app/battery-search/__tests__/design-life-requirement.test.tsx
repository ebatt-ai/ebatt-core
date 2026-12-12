// @vitest-environment jsdom
/**
 * EBATT-526 — /battery-search and a design-life requirement, through
 * BatterySearchClient with fetch mocked. Spec §5 Sprint 5 (cases 6-7: the
 * notice) and Sprint 6 (cases 1-7: the minimum input and the body it sends).
 * Mocks and helpers are copied from battery-search-guidance.test.tsx (not exported).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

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
import {
  toDesignLifeRequirement,
  type DesignLifeStrength,
} from "@/components/batteries/DesignLifeRequirementField";

const MIN_LABEL = "Minimum design life (years)";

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
      score: { composite: 82, capacityFit: 90, dischargeRateAdequacy: 80, weightEfficiency: 70 },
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

// Strings copied from design-life-constraint.ts (formatDesignLifeExclusion, summariseDesignLife).
const SUMMARY =
  "Your 20-year design-life requirement: 3 of 4 candidates meet it (1 below, 0 with no published design life); 1 excluded.";
const BELOW_REASON = "Design life 12 years is below your 20-year design-life requirement.";

const DESIGN_LIFE_RESULT = {
  success: true,
  result: {
    ...RANKED_RESULT.result,
    excluded: [
      {
        manufacturer: "EBATT-522 Fixture Co",
        modelName: "EBATT522-SHORT-12Y",
        cause: "design_life_below_required",
        reason: BELOW_REASON,
      },
    ],
    designLifeAssessment: {
      requirement: { minimumYears: 20, provenance: "user_confirmed_hard" },
      severity: "excluded",
      meetsCount: 3,
      belowCount: 1,
      unpublishedCount: 0,
      summary: SUMMARY,
    },
  },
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

async function renderClient(): Promise<void> {
  render(<BatterySearchClient />);
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "Battery Search" })).toBeInTheDocument();
  });
}

/** Waits for the auth probe: every form control is disabled until it resolves. */
async function renderAuthed(): Promise<void> {
  await renderClient();
  await waitFor(() => {
    expect(screen.getByLabelText(MIN_LABEL)).toBeEnabled();
  });
}

/** The JSON body of the captured search POST; throws if no search was sent. */
function searchRequestBody(): Record<string, unknown> {
  const calls = vi.mocked(fetch).mock.calls;
  const call = calls.find(([input]) => String(input).includes("/api/v1/batteries/search"));
  if (!call) throw new Error("no /api/v1/batteries/search request was captured");
  return JSON.parse(String(call[1]?.body)) as Record<string, unknown>;
}

function typeMinimum(value: string): void {
  fireEvent.change(screen.getByLabelText(MIN_LABEL), { target: { value } });
}

async function searchAndWaitForResult(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: /Search Batteries/i }));
  await waitFor(() => {
    expect(screen.getByText("TEST-100")).toBeInTheDocument();
  });
}

describe("BatterySearchClient — design-life notice (EBATT-526 Sprint 5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("should show the engine summary and the excluded model's reason when the result carries an assessment", async () => {
    installFetchMock(DESIGN_LIFE_RESULT);
    await renderClient();
    await searchAndWaitForResult();

    const notice = within(screen.getByTestId("design-life-notice"));
    expect(notice.getByText(SUMMARY)).toBeInTheDocument();
    expect(notice.getByText(/EBATT522-SHORT-12Y/)).toBeInTheDocument();
    expect(notice.getByText(BELOW_REASON)).toBeInTheDocument();
    expect(screen.queryByText("Design life")).toBeNull();
  });

  it("should render no notice when the result carries no assessment", async () => {
    installFetchMock(RANKED_RESULT);
    await renderClient();
    await searchAndWaitForResult();

    expect(screen.queryByTestId("design-life-notice")).toBeNull();
  });
});

describe("BatterySearchClient — design-life input (EBATT-526 Sprint 6)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("should map a blank minimum to undefined and a typed one to a user-confirmed requirement, unrounded", () => {
    expect(toDesignLifeRequirement("", "hard")).toBeUndefined();
    expect(toDesignLifeRequirement("   ", "soft")).toBeUndefined();
    expect(toDesignLifeRequirement("20", "soft")).toEqual({ minimumYears: 20, provenance: "user_confirmed_soft" });
    expect(toDesignLifeRequirement("20", "hard")).toEqual({ minimumYears: 20, provenance: "user_confirmed_hard" });
    expect(toDesignLifeRequirement("12.5", "soft")?.minimumYears).toBe(12.5);
  });

  it("should never produce a template_seeded provenance for any strength", () => {
    const strengths: DesignLifeStrength[] = ["soft", "hard"];
    const provenances = strengths.map((s) => toDesignLifeRequirement("20", s)?.provenance);
    for (const provenance of provenances) {
      expect(provenance).toMatch(/^user_confirmed_(soft|hard)$/);
      expect(provenance).not.toBe("template_seeded");
    }
    expect(new Set(provenances).size).toBe(2);
  });

  it("should send no designLifeRequirement key when the minimum is blank", async () => {
    installFetchMock(RANKED_RESULT);
    await renderAuthed();
    await searchAndWaitForResult();

    expect("designLifeRequirement" in searchRequestBody()).toBe(false);
  });

  it("should send a soft user-confirmed requirement when 20 is typed", async () => {
    installFetchMock(RANKED_RESULT);
    await renderAuthed();
    typeMinimum("20");
    await searchAndWaitForResult();

    expect(searchRequestBody().designLifeRequirement).toEqual({
      minimumYears: 20,
      provenance: "user_confirmed_soft",
    });
  });

  it("should send a hard user-confirmed requirement when 20 is typed and Requirement is picked", async () => {
    installFetchMock(RANKED_RESULT);
    await renderAuthed();
    typeMinimum("20");
    const requirement = screen.getByRole("button", { name: "Requirement" });
    fireEvent.click(requirement);
    expect(requirement).toHaveAttribute("aria-pressed", "true");
    await searchAndWaitForResult();

    expect(searchRequestBody().designLifeRequirement).toEqual({
      minimumYears: 20,
      provenance: "user_confirmed_hard",
    });
  });

  it("should disable Preference and Requirement while the minimum is blank and enable them once typed", async () => {
    installFetchMock(RANKED_RESULT);
    await renderAuthed();
    const preference = screen.getByRole("button", { name: "Preference" });
    const requirement = screen.getByRole("button", { name: "Requirement" });
    expect(preference).toBeDisabled();
    expect(requirement).toBeDisabled();

    typeMinimum("20");
    expect(preference).toBeEnabled();
    expect(requirement).toBeEnabled();
  });

  it("should render no element reading exactly 'Design life' or starting 'Life:' in the new section", async () => {
    installFetchMock(RANKED_RESULT);
    await renderAuthed();
    typeMinimum("20");

    expect(screen.getByText("Design life requirement (optional)")).toBeInTheDocument();
    expect(screen.queryByText("Design life")).toBeNull();
    expect(screen.queryByText(/^Life:/)).toBeNull();
  });
});
