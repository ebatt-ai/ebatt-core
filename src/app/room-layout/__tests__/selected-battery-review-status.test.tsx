// @vitest-environment jsdom
/**
 * EBATT-719 Sprint 5 (spec §4.6 / D39): the 2D "From selected battery" block prints the
 * battery review status, read per mount from GET /api/v1/batteries/{id}. Mocks follow
 * src/__tests__/components/room-layout-admin-gate-removed.test.tsx; this file asserts the
 * URL the block reads, so it stubs one body that serves both readers of that row.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({
    get: (_key: string): string | null => null,
  }),
}));

let mockProject:
  | {
      id: string;
      stage: number;
      stageStatuses: Record<number, string>;
      selectedBattery?: { batteryId?: string | null } | null;
    }
  | null = null;
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: mockProject,
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(),
  }),
}));

vi.mock("lucide-react", () => ({
  Loader2: (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": "loader", ...props }),
  AlertTriangle: (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": "alert-triangle", ...props }),
  ChevronDown: (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": "chevron-down", ...props }),
  ChevronUp: (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": "chevron-up", ...props }),
  X: (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": "x-icon", ...props }),
}));

/** One body serves both readers: the dimensions effect and the status hook. */
const BATTERY_BODY = {
  success: true,
  result: {
    battery: {
      manufacturer: "EBATT-719 Fixture Co",
      model_name: "S-812",
      dimensions: { length_mm: 300, width_mm: 170, height_mm: 220 },
      review_status: "unreviewed",
    },
    discharge_rates: {},
  },
};

/** 200 for the fixture battery, 404 for anything else; records every URL requested. */
function installFetchMock(urls: string[]): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/api/v1/batteries/812")) {
        return { ok: true, status: 200, json: async () => BATTERY_BODY } as unknown as Response;
      }
      return { ok: false, status: 404, json: async () => ({ error: "not mocked" }) } as Response;
    }),
  );
}

const batteryUrls = (urls: string[]): string[] => urls.filter((u) => u.includes("/api/v1/batteries/"));

import RoomLayoutClient from "@/app/room-layout/RoomLayoutClient";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RoomLayoutClient — 'From selected battery' review status (EBATT-719 Sprint 5)", () => {
  it("should print the status for the project's catalogue battery and read only that id", async () => {
    const urls: string[] = [];
    installFetchMock(urls);
    mockProject = { id: "proj-1", stage: 1, stageStatuses: { 1: "in-progress" }, selectedBattery: { batteryId: "812" } };
    render(<RoomLayoutClient />);

    const line = await screen.findByTestId("battery-review-status-line");
    expect(line).toHaveTextContent("Battery data review status: unreviewed");
    expect(screen.getByText("From selected battery")).toBeInTheDocument();
    expect(batteryUrls(urls).length).toBeGreaterThan(0);
    expect(new Set(batteryUrls(urls))).toEqual(new Set(["/api/v1/batteries/812"]));
  });

  it("should render no line and issue no battery read without a selected catalogue battery", async () => {
    const urls: string[] = [];
    installFetchMock(urls);
    mockProject = { id: "proj-1", stage: 1, stageStatuses: { 1: "in-progress" }, selectedBattery: null };
    const { rerender } = render(<RoomLayoutClient />);
    expect(screen.queryByTestId("battery-review-status-line")).toBeNull();

    // Second render: the selectedBattery key is absent altogether.
    mockProject = { id: "proj-1", stage: 1, stageStatuses: { 1: "in-progress" } };
    rerender(<RoomLayoutClient />);
    expect(screen.queryByTestId("battery-review-status-line")).toBeNull();
    expect(batteryUrls(urls)).toEqual([]);
  });

  it("should render no line when the battery row cannot be read (the block itself is absent)", async () => {
    const urls: string[] = [];
    installFetchMock(urls);
    mockProject = { id: "proj-1", stage: 1, stageStatuses: { 1: "in-progress" }, selectedBattery: { batteryId: "999" } };
    render(<RoomLayoutClient />);

    await screen.findByRole("heading", { name: "Room Layout Designer" });
    expect(await screen.findByText("Battery Rack Dimensions")).toBeInTheDocument();
    await vi.waitFor(() => expect(batteryUrls(urls)).toContain("/api/v1/batteries/999"));
    expect(batteryUrls(urls)).toHaveLength(1);
    expect(screen.queryByText("From selected battery")).toBeNull();
    expect(screen.queryByTestId("battery-review-status-line")).toBeNull();
  });
});
