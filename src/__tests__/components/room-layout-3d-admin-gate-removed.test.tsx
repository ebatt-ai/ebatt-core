// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import fs from "fs";
import path from "path";

// --- Mocks ---

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({
    get: (_key: string): string | null => null,
  }),
}));

// Stub next/dynamic so BatterySceneCanvas (three.js) doesn't load in jsdom.
vi.mock("next/dynamic", () => ({
  default: () => {
    const Stub = (): React.ReactElement =>
      React.createElement("div", { "data-testid": "scene-canvas-stub" });
    return Stub;
  },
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
  // EBATT-328 Sprint 5: RoomLayout3DClient now consumes usePendingSave, which
  // reads useActiveProject() at mount. It must be exported here or vitest's
  // strict-mock-export guard throws "No useActiveProject export is defined on
  // the mock" during render (mirrors the Sprint-4 battery-search sibling fix).
  useActiveProject: () => mockProject,
}));

// EBATT-386 Sprint 3 (cf073671) legitimately re-imports useAdminAuth here purely to
// answer "is this visitor signed out?" (RoomLayout3DClient.tsx:652-656 — role is
// explicitly irrelevant there). The EBATT-206-Sprint3 invariant is that no ROLE GATE
// exists, which the source assertion below pins directly. The component destructures
// only { state, user }, so this shape is sufficient.
vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => ({
    state: "unauthenticated",
    user: null,
    isAdmin: false,
  }),
}));

// Workflow state hook — return null state to avoid WorkflowProgressBar render.
vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({
    state: null,
    updateState: vi.fn(),
    clearState: vi.fn(),
  }),
}));

// Stub WorkflowProgressBar to no-op (belt-and-suspenders — gated by wfState.workflowId).
vi.mock("@/components/workflow/WorkflowProgressBar", () => ({
  WorkflowProgressBar: () => null,
}));

// Stub BomPanel (only renders when bomOpen=true, default false — safety net).
vi.mock("@/components/3d/BomPanel", () => ({
  default: () => null,
}));

// Stub all lucide-react icons used transitively by RoomLayout3DClient.
vi.mock("lucide-react", () => {
  const stub = (name: string) => (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": `icon-${name}`, ...props });
  return {
    AlertTriangle: stub("AlertTriangle"),
    Battery: stub("Battery"),
    Box: stub("Box"),
    Camera: stub("Camera"),
    ChevronDown: stub("ChevronDown"),
    ChevronUp: stub("ChevronUp"),
    Copy: stub("Copy"),
    Download: stub("Download"),
    Loader2: stub("Loader2"),
    Ruler: stub("Ruler"),
    Scissors: stub("Scissors"),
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

import RoomLayout3DClient from "@/app/room-layout-3d/RoomLayout3DClient";

describe("RoomLayout3DClient — admin gate removed (EBATT-206-Sprint3)", () => {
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
    render(<RoomLayout3DClient />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /3D Battery Room/i }),
      ).toBeInTheDocument();
    });

    // Old auth gate panels must NOT render
    expect(screen.queryByText(/Access Denied/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Authentication Required/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/do not have admin privileges/i),
    ).not.toBeInTheDocument();
  });

  it("no admin gate when a project is set: renders heading, no Access Denied", async () => {
    mockProject = {
      id: "proj-1",
      stage: 1,
      stageStatuses: { 1: "in-progress" },
      selectedBattery: null,
    };
    render(<RoomLayout3DClient />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /3D Battery Room/i }),
      ).toBeInTheDocument();
    });

    expect(screen.queryByText(/Access Denied/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/do not have admin privileges/i),
    ).not.toBeInTheDocument();
  });

  it("source carries no role gate: no Access Denied, no isAdmin, no role === 'admin'", () => {
    // Replaces the pre-EBATT-391 "import tripwire". Banning the IMPORT over-specified
    // the invariant and went red when EBATT-386 S3 re-imported the hook for anonymity
    // detection. The invariant EBATT-206-Sprint3 actually protects is the absence of a
    // role GATE, so assert that directly against the source.
    const src = fs.readFileSync(
      path.join(process.cwd(), "src/app/room-layout-3d/RoomLayout3DClient.tsx"),
      "utf8",
    );
    expect(src).not.toMatch(/Access Denied/);
    expect(src).not.toMatch(/isAdmin/);
    expect(src).not.toMatch(/role\s*===\s*["']admin["']/);
  });
});
