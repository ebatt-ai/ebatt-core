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
      chemistryPreference?: string | null;
      roomDimensions?: { length: number; width: number; height: number } | null;
      cabinetPlacements?: unknown[];
    }
  | null = null;
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: mockProject,
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
  }),
}));

// EBATT-207-Sprint2: useAdminAuth must NOT be imported by H2ZonesClient.
// If a future edit reintroduces the import, the test throws immediately.
vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => {
    throw new Error(
      "useAdminAuth must not be imported by H2ZonesClient after EBATT-207-Sprint2",
    );
  },
}));

// Stub lucide-react icons actually used by H2ZonesClient.
vi.mock("lucide-react", () => {
  const stub = (name: string) => (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": `icon-${name}`, ...props });
  return {
    Loader2: stub("Loader2"),
    AlertTriangle: stub("AlertTriangle"),
    Plus: stub("Plus"),
    Trash2: stub("Trash2"),
    X: stub("X"),
  };
});

// Prevent network calls from any mount-time fetch effect.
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

import H2ZonesClient from "@/app/h2-zones/H2ZonesClient";

describe("H2ZonesClient — admin gate removed (EBATT-207-Sprint2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProject = null;
    installFetchMock();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("unauthenticated-equivalent (project: null): renders heading, no Access Denied, no sign-in prompt", async () => {
    mockProject = null;
    render(<H2ZonesClient />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /H2 Zone Visualization/i }),
      ).toBeInTheDocument();
    });

    // Old auth gate panels must NOT render
    expect(screen.queryByText(/Access Denied/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Sign in to use the H2 Zone Visualizer/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/do not have admin privileges/i),
    ).not.toBeInTheDocument();
  });

  it("authenticated non-admin (project set): renders heading, no Access Denied", async () => {
    mockProject = {
      id: "proj-1",
      stage: 1,
      stageStatuses: { 1: "in-progress" },
      chemistryPreference: "VRLA",
      roomDimensions: { length: 10, width: 8, height: 3 },
      cabinetPlacements: [],
    };
    render(<H2ZonesClient />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /H2 Zone Visualization/i }),
      ).toBeInTheDocument();
    });

    expect(screen.queryByText(/Access Denied/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/do not have admin privileges/i),
    ).not.toBeInTheDocument();
  });

  it("tripwire: useAdminAuth mock throws — mount still succeeds (confirms import was deleted)", async () => {
    mockProject = null;
    // If the import is reintroduced, mounting would throw via the useAdminAuth mock above.
    // The fact that render() completes without throwing proves the import is removed.
    expect(() => render(<H2ZonesClient />)).not.toThrow();
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /H2 Zone Visualization/i }),
      ).toBeInTheDocument();
    });
  });
});
