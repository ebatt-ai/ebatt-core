// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render as rtlRender,
  screen,
  waitFor,
  cleanup,
  fireEvent,
  type RenderOptions,
  type RenderResult,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { ToastProvider } from "@/components/ui/ToastProvider";

// EBATT-498 Sprint 1: BatterySearchClient statically mounts AttachToProjectModal,
// which in turn statically mounts ProjectCreateModal — and that modal now calls
// useToast(), which throws outside a provider (ToastProvider.tsx:54). Production
// always has one: src/app/layout.tsx:123 wraps the whole app in
// ToastProviderClient. So the suite wraps its renders the same way production
// composes them, rather than stubbing the hook. Same reasoning as the
// useProjectContext mock below.
function render(ui: React.ReactElement, options?: RenderOptions): RenderResult {
  return rtlRender(<ToastProvider>{ui}</ToastProvider>, options);
}

// --- Mocks ---

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

let mockProject:
  | {
      id: string;
      stage: number;
      stageStatuses: Record<number, string>;
      shortlistBatteryIds: string[];
    }
  | null = null;
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: mockProject,
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(async () => {}),
    // EBATT-328 Sprint 4: BatterySearchClient now destructures `activate` and
    // consumes `usePendingSave` (reads useActiveProject) + AttachToProjectModal
    // (reads listProjects/activate). All must be exported or render/attach throws.
    activate: vi.fn(async () => {}),
    listProjects: vi.fn(async () => []),
  }),
  useActiveProject: () => mockProject,
}));

// EBATT-204-Sprint2: useAdminAuth must NOT be imported. If a future edit
// reintroduces the import, the test throws immediately.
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

interface AuthResponse {
  authenticated: boolean;
  user?: { role?: string } | null;
}

const SAMPLE_RESULT = {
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
        // EBATT-328 Sprint 4: the now-clickable "Use in this project" CTA builds
        // a BatterySnapshot from these frozen catalog fields, so the fixture must
        // carry them (RankedBattery guarantees them in production).
        cell_count: 6,
        weight_kg: 30,
        dimensions: { length_mm: 300, width_mm: 170, height_mm: 220 },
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

function installFetchMock(authResponse: AuthResponse): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/auth/check")) {
        return {
          ok: true,
          status: 200,
          json: async () => authResponse,
        } as Response;
      }
      if (url.includes("/api/v1/batteries/search")) {
        return {
          ok: true,
          status: 200,
          json: async () => SAMPLE_RESULT,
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

async function renderAndSearch(): Promise<void> {
  render(<BatterySearchClient />);
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "Battery Search" })).toBeInTheDocument();
  });
  fireEvent.click(screen.getByRole("button", { name: /Search Batteries/i }));
  await waitFor(() => {
    expect(screen.getByText("TEST-100")).toBeInTheDocument();
  });
}

describe("BatterySearchClient — admin gate removed (EBATT-204-Sprint2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProject = null;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("authenticated user: renders search form and never shows Access Denied", async () => {
    installFetchMock({ authenticated: true, user: { role: "user" } });
    render(<BatterySearchClient />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Battery Search" })).toBeInTheDocument();
    });

    expect(screen.queryByText(/Access Denied/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Sign in to use Battery Search/i)).not.toBeInTheDocument();
  });

  it("non-admin user (role: user) — form + search button render (regression)", async () => {
    installFetchMock({ authenticated: true, user: { role: "user" } });
    render(<BatterySearchClient />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Search Batteries/i })).toBeInTheDocument();
    });

    expect(screen.queryByText(/Access Denied/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/do not have admin privileges/i)).not.toBeInTheDocument();
  });

  it("unauthenticated user: CTA on result card is 'Sign in to save' and disabled", async () => {
    installFetchMock({ authenticated: false });
    mockProject = null;
    await renderAndSearch();

    const cta = screen.getByRole("button", { name: /Sign in to save/i });
    expect(cta).toBeDisabled();
    expect(cta).toHaveAttribute("title", "Sign in to save to a project");
  });

  it("authenticated + no project: CTA is 'Use in this project', enabled; the old 'Start a project first' dead-end is gone (EBATT-328 Sprint 4)", async () => {
    installFetchMock({ authenticated: true, user: { role: "user" } });
    mockProject = null;
    await renderAndSearch();

    // The dead-end disabled CTA is replaced by an enabled "Use in this project"
    // button that opens the attach modal (asserted in the next case).
    const cta = screen.getByRole("button", { name: /Use in this project/i });
    expect(cta).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: /Start a project first/i }),
    ).not.toBeInTheDocument();
    // Before clicking: no banner, no modal.
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("authenticated + no project: clicking 'Use in this project' opens the attach modal, never a banner or alert()", async () => {
    installFetchMock({ authenticated: true, user: { role: "user" } });
    mockProject = null;
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});

    await renderAndSearch();

    const cta = screen.getByRole("button", { name: /Use in this project/i });
    fireEvent.click(cta);

    // No-project click now opens the shared attach modal (the dead-end is gone).
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Save to a project")).toBeInTheDocument();
    // No amber "Start a project first" banner, and never the removed alert().
    expect(screen.queryByText(/Start a project first/i)).not.toBeInTheDocument();
    expect(alertSpy).not.toHaveBeenCalled();

    alertSpy.mockRestore();
  });
});
