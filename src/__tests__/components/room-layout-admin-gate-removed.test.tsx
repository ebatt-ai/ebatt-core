// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// --- Mocks ---

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({
    get: (_key: string): string | null => null,
  }),
}));

// Minimal ProjectContext stub — covers both unauthenticated (project: null)
// and authenticated-non-admin (project: {...}) code paths.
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
  }),
}));

// EBATT-205-Sprint2: useAdminAuth must NOT be imported by RoomLayoutClient.
// If a future edit reintroduces the import, the test throws immediately.
vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => {
    throw new Error(
      "useAdminAuth must not be imported by RoomLayoutClient after EBATT-205-Sprint2",
    );
  },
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

// Prevent network calls from the battery-row fetch effect.
function installFetchMock(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: "not mocked" }),
      } as Response;
    }),
  );
}

import RoomLayoutClient from "@/app/room-layout/RoomLayoutClient";

describe("RoomLayoutClient — admin gate removed (EBATT-205-Sprint2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProject = null;
    installFetchMock();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("unauthenticated-equivalent (project: null): renders form, no Access Denied, no sign-in prompt", async () => {
    mockProject = null;
    render(<RoomLayoutClient />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Room Layout Designer" }),
      ).toBeInTheDocument();
    });

    // Form fields present (Room Dimensions section)
    expect(screen.getByText("Room Dimensions")).toBeInTheDocument();
    expect(screen.getByText("Battery Rack Dimensions")).toBeInTheDocument();
    expect(screen.getByText("Configuration")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Optimize Layout/i }),
    ).toBeInTheDocument();

    // Old auth gate panels must NOT render
    expect(screen.queryByText(/Access Denied/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Sign in to use the Room Layout Designer/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/do not have admin privileges/i),
    ).not.toBeInTheDocument();
  });

  it("authenticated non-admin (project set): renders form, no Access Denied", async () => {
    mockProject = {
      id: "proj-1",
      stage: 1,
      stageStatuses: { 1: "in-progress" },
      selectedBattery: null,
    };
    render(<RoomLayoutClient />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Room Layout Designer" }),
      ).toBeInTheDocument();
    });

    expect(
      screen.getByRole("button", { name: /Optimize Layout/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Access Denied/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/do not have admin privileges/i),
    ).not.toBeInTheDocument();
  });

  it("tripwire: useAdminAuth mock throws — mount still succeeds (confirms import was deleted)", async () => {
    mockProject = null;
    // If the import is reintroduced, mounting would throw via the useAdminAuth mock above.
    // The fact that this test's render() completes without throwing proves the import
    // is removed. We assert a stable DOM marker as the success signal.
    expect(() => render(<RoomLayoutClient />)).not.toThrow();
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Room Layout Designer" }),
      ).toBeInTheDocument();
    });
  });
});
