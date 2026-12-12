// @vitest-environment jsdom
/**
 * EBATT-957 Sprint 3 — useThreadFoundAtMount (§4.5).
 *
 * The mount-only capture must distinguish a thread that existed when the chat
 * opened (true) from one the first turn creates later (still false), and must
 * reset when the project changes. `null` means the first fetch has not settled.
 */
import { describe, it, expect, afterEach } from "vitest";
import { renderHook, cleanup } from "@testing-library/react";

import {
  useThreadFoundAtMount,
  type ThreadFoundAtMountInput,
} from "@/hooks/useThreadFoundAtMount";

const THREAD = { id: "thread-1" };
const NO_PROJECT: ThreadFoundAtMountInput = {
  projectId: "proj-1",
  isLoading: false,
  thread: null,
};

function renderThreadFound(initialProps: ThreadFoundAtMountInput) {
  return renderHook(
    (props: ThreadFoundAtMountInput) => useThreadFoundAtMount(props),
    { initialProps },
  );
}

afterEach(() => {
  cleanup();
});

describe("useThreadFoundAtMount (EBATT-957)", () => {
  it("is null before any fetch, false when the first fetch settles empty, and stays false for a later thread", () => {
    const { result, rerender } = renderThreadFound(NO_PROJECT);

    expect(result.current).toBeNull();

    rerender({ ...NO_PROJECT, isLoading: true });
    expect(result.current).toBeNull();

    rerender({ ...NO_PROJECT, isLoading: false, thread: null });
    expect(result.current).toBe(false);

    // The first turn's refresh supplies a thread; it was not there at mount.
    rerender({ ...NO_PROJECT, isLoading: false, thread: THREAD });
    expect(result.current).toBe(false);
  });

  it("is true when the first settled fetch found a thread and stays true on re-render", () => {
    const { result, rerender } = renderThreadFound(NO_PROJECT);

    rerender({ ...NO_PROJECT, isLoading: true });
    rerender({ ...NO_PROJECT, isLoading: false, thread: THREAD });
    expect(result.current).toBe(true);

    rerender({ ...NO_PROJECT, isLoading: false, thread: THREAD });
    expect(result.current).toBe(true);
  });

  it("resets on a project-id change and captures the new project's first settle", () => {
    const { result, rerender } = renderThreadFound(NO_PROJECT);

    rerender({ ...NO_PROJECT, isLoading: true });
    rerender({ ...NO_PROJECT, isLoading: false, thread: THREAD });
    expect(result.current).toBe(true);

    // Project B opens: the capture resets to null before its fetch settles.
    rerender({ projectId: "proj-2", isLoading: false, thread: null });
    expect(result.current).toBeNull();

    rerender({ projectId: "proj-2", isLoading: true, thread: null });
    rerender({ projectId: "proj-2", isLoading: false, thread: null });
    expect(result.current).toBe(false);
  });

  it("is null when no fetch was ever observed", () => {
    const { result, rerender } = renderThreadFound(NO_PROJECT);

    // A thread appears without the isLoading:true transition (no fetch seen).
    rerender({ ...NO_PROJECT, isLoading: false, thread: THREAD });
    expect(result.current).toBeNull();
  });
});
