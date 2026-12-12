// @vitest-environment jsdom
/**
 * Tests for EBATT-328 Sprint 1 — usePendingSave orchestration hook.
 *
 * Three deterministic cases per spec §5 Sprint 1 test cases 4-6 (active project
 * immediate-run / no-project modal-open + resolve / cancel no-op). Mirrors
 * use-save-ai-deliverable.test.ts: renderHook + act with a module-level mutable
 * `projectMock` toggled null <-> object, and vi.mock of @/hooks/useProjectContext
 * exposing only useActiveProject (the sole import usePendingSave uses).
 */
import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

// ----- Module mock (declared before the hook import) ----------------------

let projectMock: { id: string; name: string } | null = null;
vi.mock("@/hooks/useProjectContext", () => ({
  useActiveProject: () => projectMock,
}));

import { usePendingSave } from "@/hooks/usePendingSave";

// ----- Cases --------------------------------------------------------------

describe("usePendingSave", () => {
  it("runs the action immediately against project.id when a project is active", () => {
    projectMock = { id: "p1", name: "Acme" };
    const action = vi.fn();

    const { result } = renderHook(() => usePendingSave());

    act(() => {
      result.current.requestSave(action);
    });

    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith("p1");
    expect(result.current.attachOpen).toBe(false);
  });

  it("opens the attach modal with no active project, then runs the stashed action on resolve", async () => {
    projectMock = null;
    const action = vi.fn();

    const { result } = renderHook(() => usePendingSave());

    act(() => {
      result.current.requestSave(action);
    });

    expect(result.current.attachOpen).toBe(true);
    expect(action).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.resolveAttach("p2");
    });

    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith("p2");
    expect(result.current.attachOpen).toBe(false);
  });

  it("cancelAttach clears the pending action so a later resolveAttach is a no-op", async () => {
    projectMock = null;
    const action = vi.fn();

    const { result } = renderHook(() => usePendingSave());

    act(() => {
      result.current.requestSave(action);
    });
    expect(result.current.attachOpen).toBe(true);

    act(() => {
      result.current.cancelAttach();
    });
    expect(result.current.attachOpen).toBe(false);

    await act(async () => {
      await result.current.resolveAttach("p3");
    });
    expect(action).not.toHaveBeenCalled();
  });
});
