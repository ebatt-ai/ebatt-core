// @vitest-environment jsdom
/**
 * EBATT-328 Sprint 4 — Battery shortlist SaveChip + B1-safe attach/migrate, and
 * the "Use in this project" no-project → attach path.
 *
 * These are genuine attach→persist tests (NOT Sprint-3-M1-style false-greens):
 * every attach case drives the REAL AttachToProjectModal.pick() → activate() →
 * onAttached(=resolveAttach) → onClose() sequence and then asserts the DOWNSTREAM
 * persistence effect — an explicit fetch PATCH fired against the RESOLVED project
 * id, never patchContext (whose `project` closure is still null right after
 * attach — the Sprint-3 B1 hazard this sprint guards against).
 *
 * Cases (plan §3 Phase 3 File B):
 *   1. localShortlist=[42,43], no project → clicking "Save shortlist to project"
 *      opens the attach modal.
 *   2. (B1 guard) drive attach→resolve → fetch PATCH /api/v1/projects/{id} with
 *      body { shortlistBatteryIds: ["42","43"] } (ALL ids, single coalesced
 *      patch, not a per-id loop) → activate(id) called → local shortlist cleared.
 *   3. "Use in this project" with no project opens the attach modal (never the
 *      old "Start a project first" dead-end).
 *   4. (B1 guard) driving that attach persists the frozen selectedBattery via a
 *      PATCH carrying the resolved battery id — and the card then confirms it.
 *
 * EBATT-549 (#1140) — honest save feedback (spec §5 Sprint 2):
 *   1. active project, nothing saved yet → no shortlist chip, no "Saved ✓".
 *   2. shortlist toggle → chip "Saving…", then "Saved to Alpha ✓" once the
 *      debounced save reports success.
 *   3. the same save reporting failure → no chip, the shortlist banner.
 *   3b. an older shortlist save settling late cannot overwrite the newest outcome.
 *   4. "Use in this project" that saves → the card confirms, stage 5 advances.
 *   5. "Use in this project" that does not save → the model is named, no ✓, no
 *      stage advance, the CTA is usable again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("lucide-react", () => ({
  Loader2: (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": "loader", ...props }),
}));

// ── Project context (non-throwing so AttachToProjectModal mounts safely) ──
const activeProjectMock = vi.hoisted(
  () => ({ value: null as null | { id: string; name: string } }),
);
const projectCtxMock = vi.hoisted(() => ({
  value: {
    project: null as null | { id: string; name: string },
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(async () => {}),
    activate: vi.fn(async () => {}),
    listProjects: vi.fn(async () => [] as unknown[]),
  } as Record<string, unknown>,
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => projectCtxMock.value,
  useActiveProject: () => activeProjectMock.value,
}));

// Keep NextStepCard + create-project sub-modal inert (out of these cases' scope).
vi.mock("@/components/wizard/NextStepCard", () => ({
  default: () => <div data-testid="next-step-card" />,
}));
vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import BatterySearchClient from "@/app/battery-search/BatterySearchClient";

// Two full RankedBattery rows (recommendation id 42 + one alternative id 43),
// each carrying the frozen-snapshot fields the "Use in this project" path reads.
function ranked(id: number, model: string, composite: number) {
  return {
    battery: {
      id,
      model_name: model,
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
      manufacturer: "TestCo",
      cell_count: 6,
      weight_kg: 30,
      dimensions: { length_mm: 300, width_mm: 170, height_mm: 220 },
    },
    score: {
      composite,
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
  };
}

const RANKED_RESULT = {
  success: true,
  result: {
    recommendation: ranked(42, "TEST-100", 82),
    alternatives: [ranked(43, "ALT-200", 71)],
    metadata: { candidatesEvaluated: 50, candidatesFiltered: 2, processingTimeMs: 7 },
  },
};

// Captures every PATCH /api/v1/projects/{id} call so the B1 guards can assert the
// downstream persistence effect fired with the resolved id.
let patchCalls: Array<{ url: string; body: Record<string, unknown> | null }> = [];

function installFetch(): void {
  patchCalls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      if (url.includes("/api/auth/check")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ authenticated: true, user: { role: "user" } }),
        } as Response;
      }
      if (url.includes("/api/v1/batteries/search")) {
        return { ok: true, status: 200, json: async () => RANKED_RESULT } as Response;
      }
      if (url.includes("/api/v1/projects/") && method === "PATCH") {
        patchCalls.push({
          url,
          body: init?.body ? JSON.parse(init.body as string) : null,
        });
        return { ok: true, status: 200, json: async () => ({ success: true, result: {} }) } as Response;
      }
      return { ok: false, status: 404, json: async () => ({ error: "not mocked" }) } as Response;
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

/** Add both result rows to the (local) shortlist → localShortlist = ["42","43"]. */
function addBothToShortlist(): void {
  const add = screen.getAllByRole("button", { name: /Add to shortlist/i });
  expect(add).toHaveLength(2);
  fireEvent.click(add[0]); // 42
  fireEvent.click(screen.getByRole("button", { name: /Add to shortlist/i })); // 43 (only one left)
}

/** EBATT-549: a minimal active project (the hydration reads optional-chain every field). */
function withProject(): void {
  const project = { id: "p1", name: "Alpha", stage: 4, stageStatuses: {}, shortlistBatteryIds: [] };
  projectCtxMock.value.project = project as unknown as { id: string; name: string };
  activeProjectMock.value = project;
}

type SettledFn = (patch: unknown, onSettled?: (ok: boolean) => void) => void;
/** The `onSettled` callback of the latest call to a provider patch mock. */
const lastSettle = (fn: unknown): ((ok: boolean) => void) =>
  vi.mocked(fn as SettledFn).mock.calls.at(-1)![1]!;

beforeEach(() => {
  activeProjectMock.value = null;
  projectCtxMock.value.project = null;
  // Several cases reassign these; clearAllMocks does not restore a reassigned property.
  projectCtxMock.value.patchContext = vi.fn();
  projectCtxMock.value.patchContextDebounced = vi.fn();
  projectCtxMock.value.advanceStage = vi.fn(async () => {});
  projectCtxMock.value.activate = vi.fn(async () => {});
  projectCtxMock.value.listProjects = vi.fn(async () => [] as unknown[]);
  installFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Battery shortlist SaveChip + attach — EBATT-328 Sprint 4", () => {
  it("no project, non-empty local shortlist: clicking 'Save shortlist to project' opens the attach modal", async () => {
    await renderAndSearch();
    addBothToShortlist();

    const chip = screen.getByTestId("shortlist-save-chip");
    expect(chip).toHaveTextContent("Save shortlist to project");
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(async () => {
      fireEvent.click(chip);
    });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Save to a project")).toBeInTheDocument();
    expect(patchCalls).toHaveLength(0); // nothing persisted yet — modal only opened
  });

  it("B1 guard: real pick()→resolveAttach() migrates ALL local ids as one coalesced PATCH against the resolved id, then clears local state", async () => {
    projectCtxMock.value.listProjects = vi.fn(async () => [
      { id: "proj-9", name: "DC-NINE", projectCode: null },
    ]);

    await renderAndSearch();
    addBothToShortlist();

    await act(async () => {
      fireEvent.click(screen.getByTestId("shortlist-save-chip"));
    });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(patchCalls).toHaveLength(0);

    // Drive the REAL attach: click the recent-project row.
    const row = await screen.findByTestId("attach-project-row");
    await act(async () => {
      fireEvent.click(row);
    });

    // The migration fired ONE coalesced PATCH to the RESOLVED project id carrying
    // ALL local ids (proving it's not the spec's per-id overwrite loop).
    await waitFor(() => expect(patchCalls).toHaveLength(1));
    expect(patchCalls[0].url).toContain("/api/v1/projects/proj-9");
    expect(patchCalls[0].body).toEqual({ shortlistBatteryIds: ["42", "43"] });
    // Resolved id was threaded into activate (in-memory refresh), not a stale closure.
    expect(projectCtxMock.value.activate).toHaveBeenCalledWith("proj-9");
    // Local shortlist cleared → the chip (which needs project || localShortlist)
    // disappears (activate mock does not flip `project`).
    await waitFor(() =>
      expect(screen.queryByTestId("shortlist-save-chip")).toBeNull(),
    );
  });

  it("'Use in this project' with no project opens the attach modal, never the 'Start a project first' dead-end", async () => {
    await renderAndSearch();

    expect(
      screen.queryByRole("button", { name: /Start a project first/i }),
    ).not.toBeInTheDocument();

    const cta = screen.getAllByRole("button", { name: /Use in this project/i })[0];
    expect(cta).toBeEnabled();
    await act(async () => {
      fireEvent.click(cta);
    });

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Save to a project")).toBeInTheDocument();
  });

  it("B1 guard: 'Use in this project' attach persists the frozen selectedBattery via a PATCH carrying the resolved battery id", async () => {
    projectCtxMock.value.listProjects = vi.fn(async () => [
      { id: "proj-9", name: "DC-NINE", projectCode: null },
    ]);

    await renderAndSearch();

    const cta = screen.getAllByRole("button", { name: /Use in this project/i })[0]; // id 42
    await act(async () => {
      fireEvent.click(cta);
    });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(patchCalls).toHaveLength(0);

    const row = await screen.findByTestId("attach-project-row");
    await act(async () => {
      fireEvent.click(row);
    });

    await waitFor(() => expect(patchCalls).toHaveLength(1));
    expect(patchCalls[0].url).toContain("/api/v1/projects/proj-9");
    // The frozen battery selection was persisted (batteryId 42), and — by design
    // (R5) — WITHOUT a literal stage to avoid regressing an existing project.
    const body = patchCalls[0].body as { selectedBattery?: { batteryId?: string }; stage?: unknown };
    expect(body.selectedBattery?.batteryId).toBe("42");
    expect(body).not.toHaveProperty("stage");
    expect(projectCtxMock.value.activate).toHaveBeenCalledWith("proj-9");
    // EBATT-549: the persisted selection is confirmed on the card.
    expect(await screen.findByText("✓ Saved as this project's battery")).toBeInTheDocument();
  });
});

describe("Honest save feedback — EBATT-549", () => {
  it("should show no shortlist chip and no 'Saved ✓' when a project is active and nothing was saved yet", async () => {
    withProject();
    await renderAndSearch();

    expect(screen.queryByTestId("shortlist-save-chip")).toBeNull();
    expect(screen.queryByText(/Saved.*✓/)).toBeNull();
  });

  it("should show 'Saving…' then 'Saved to Alpha ✓' when the debounced shortlist save reports success", async () => {
    withProject();
    await renderAndSearch();

    fireEvent.click(screen.getAllByRole("button", { name: /Add to shortlist/i })[0]); // 42
    const chip = screen.getByTestId("shortlist-save-chip");
    expect(chip).toHaveTextContent("Saving…");
    expect(chip.tagName).toBe("BUTTON");
    expect(chip).toBeDisabled();
    expect(projectCtxMock.value.patchContextDebounced).toHaveBeenCalledWith(
      expect.objectContaining({ shortlistBatteryIds: ["42"] }),
      expect.any(Function),
    );

    act(() => lastSettle(projectCtxMock.value.patchContextDebounced)(true));

    const saved = screen.getByTestId("shortlist-save-chip");
    expect(saved).toHaveTextContent("Saved to Alpha ✓");
    expect(screen.getByRole("link", { name: "View in project" })).toHaveAttribute(
      "href",
      expect.stringContaining("/projects/p1"),
    );
  });

  it("should hide the chip and show the shortlist banner when the debounced shortlist save fails", async () => {
    withProject();
    await renderAndSearch();

    fireEvent.click(screen.getAllByRole("button", { name: /Add to shortlist/i })[0]);
    act(() => lastSettle(projectCtxMock.value.patchContextDebounced)(false));

    expect(screen.queryByTestId("shortlist-save-chip")).toBeNull();
    expect(
      screen.getByText("Couldn't save the shortlist to the project. Please try again."),
    ).toBeInTheDocument();
  });

  it("should keep the newest outcome when an older shortlist save settles late", async () => {
    withProject();
    await renderAndSearch();

    // The mocked project's shortlist stays [], so both "+ Add" buttons remain.
    const add = screen.getAllByRole("button", { name: /Add to shortlist/i });
    fireEvent.click(add[0]); // 42
    const older = lastSettle(projectCtxMock.value.patchContextDebounced);
    fireEvent.click(add[1]); // 43
    const newer = lastSettle(projectCtxMock.value.patchContextDebounced);

    act(() => newer(false));
    expect(screen.queryByTestId("shortlist-save-chip")).toBeNull();
    expect(
      screen.getByText("Couldn't save the shortlist to the project. Please try again."),
    ).toBeInTheDocument();

    act(() => older(true));
    expect(screen.queryByTestId("shortlist-save-chip")).toBeNull();
    expect(screen.queryByText("Saved to Alpha ✓")).toBeNull();
  });

  it("should confirm on the card and advance to stage 5 when 'Use in this project' saves", async () => {
    withProject();
    projectCtxMock.value.patchContext = vi.fn(
      async (_p: unknown, done?: (ok: boolean) => void) => done?.(true),
    );
    await renderAndSearch();

    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: /Use in this project/i })[0]);
    });

    const confirmed = await screen.findByText("✓ Saved as this project's battery");
    expect(confirmed).toHaveAttribute("role", "status");
    expect(projectCtxMock.value.advanceStage).toHaveBeenCalledWith(5);
  });

  it("should report the model and re-enable the CTA when 'Use in this project' does not save", async () => {
    withProject();
    projectCtxMock.value.patchContext = vi.fn(
      async (_p: unknown, done?: (ok: boolean) => void) => done?.(false),
    );
    await renderAndSearch();

    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: /Use in this project/i })[0]);
    });

    expect(
      await screen.findByText("TEST-100 was not saved to the project. Please try again."),
    ).toBeInTheDocument();
    expect(screen.queryByText("✓ Saved as this project's battery")).toBeNull();
    expect(projectCtxMock.value.advanceStage).not.toHaveBeenCalled();
    expect(screen.getAllByRole("button", { name: /Use in this project/i })[0]).toBeEnabled();
  });
});
