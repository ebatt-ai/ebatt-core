// @vitest-environment jsdom
/**
 * EBATT-255 Sprint 1 — RoomLayout3DClient back-compat.
 * Case 4 of the Sprint 1 test contract: the additive deep-link props (default `{}`)
 * must not change behaviour for existing call sites. With identical mocks, a no-arg
 * render and an empty-props render must produce identical markup. Heavy hooks and the
 * WebGL canvas are stubbed so the component mounts deterministically in jsdom.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: null,
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(),
  }),
  useActiveProject: () => null,
}));

vi.mock("@/hooks/useWorkflowState", () => ({
  useWorkflowState: () => ({ state: null, reportResult: vi.fn() }),
}));

vi.mock("../useLayoutGeneration", () => ({
  useLayoutGeneration: () => ({
    result: null,
    selectedIndex: 0,
    loading: false,
    error: null,
    handleGenerate: vi.fn(),
    handleResyncTopology: vi.fn(),
    handleCandidateSwitch: vi.fn(),
  }),
}));

vi.mock("../use3DHydration", () => ({ use3DHydration: () => {} }));

vi.mock("@/components/3d/BatterySceneCanvas", () => ({ default: () => null }));

vi.mock("@/lib/wizard/recommendations", () => ({ getNextStepFor: () => null }));

import RoomLayout3DClient from "../RoomLayout3DClient";

afterEach(cleanup);

describe("RoomLayout3DClient back-compat (EBATT-255 Sprint 1)", () => {
  it("case 4: renders identically with no props and with {}", () => {
    const noProps = render(<RoomLayout3DClient />).container.innerHTML;
    cleanup();
    const emptyProps = render(<RoomLayout3DClient {...{}} />).container.innerHTML;
    expect(emptyProps).toBe(noProps);
  });
});
