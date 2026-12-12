// @vitest-environment jsdom
/**
 * EBATT-828 Sprint 2 — the lifted cohort-detail read (spec §4.1; reviewer M2).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * request is the shipped builder's output (the cohort-detail.test.tsx:18-22 shape). Fixtures are
 * full `InterviewCohort` and gate objects with fixed values, so nothing depends on the clock.
 *
 * Cases: a read stores the detail and a null id sends nothing; a new selection clears the previous
 * detail before the next answer paints; a stale or refused PATCH answer does not apply; a reload
 * keeps the stored detail until the re-read answers, then replaces it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

import { useCohortDetail } from "@/components/admin-interviews/useCohortDetail";
import { cohortRequest } from "@/lib/interviews/operator-api";
import type { InterviewGateState } from "@/lib/interviews/gate-rules";
import type { InterviewCohort } from "@/lib/interviews/types";

const COHORT_A: InterviewCohort = {
  id: "cohort-a",
  kind: "invited",
  guideId: "A4",
  name: "Installers A",
  aiEnabled: false,
  status: "open",
  notes: null,
  createdBy: "user-1",
  createdAt: "2026-11-01T09:00:00Z",
  updatedAt: "2026-11-01T09:00:00Z",
  closedAt: null,
};
const COHORT_B: InterviewCohort = {
  ...COHORT_A,
  id: "cohort-b",
  name: "Installers B",
};
const GATE: InterviewGateState = {
  confirmed: false,
  reason: "never_confirmed",
  checklistVersion: "A4-gate@1",
  consentTextVersion: "consent@1",
  confirmation: null,
};

function detailOk(cohort: InterviewCohort) {
  return { ok: true as const, status: 200, result: { cohort, gate: GATE } };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

beforeEach(() => {
  api.send.mockReset();
});

afterEach(cleanup);

describe("EBATT-828 Sprint 2 — useCohortDetail", () => {
  it("case 1: a read stores the detail; a null id sends no request and stores nothing", async () => {
    api.send.mockResolvedValueOnce(detailOk(COHORT_A));
    const { result } = renderHook(() => useCohortDetail("cohort-a"));

    expect(result.current.detail).toBeNull();
    await waitFor(() => expect(result.current.detail).toEqual({ cohort: COHORT_A, gate: GATE }));
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send.mock.calls[0][0]).toEqual(cohortRequest("cohort-a"));

    cleanup();
    api.send.mockReset();
    const nullHook = renderHook(() => useCohortDetail(null));
    expect(nullHook.result.current.detail).toBeNull();
    expect(nullHook.result.current.error).toBeNull();
    expect(api.send).not.toHaveBeenCalled();
  });

  it("case 2: a new selection clears the previous detail before the new answer paints", async () => {
    api.send.mockResolvedValueOnce(detailOk(COHORT_A));
    const { result, rerender } = renderHook(({ id }: { id: string }) => useCohortDetail(id), {
      initialProps: { id: "cohort-a" },
    });
    await waitFor(() => expect(result.current.detail?.cohort).toEqual(COHORT_A));

    const pending = deferred<unknown>();
    api.send.mockReturnValueOnce(pending.promise);
    rerender({ id: "cohort-b" });

    expect(result.current.detail).toBeNull();
    expect(api.send).toHaveBeenCalledTimes(2);
    expect(api.send.mock.calls[1][0]).toEqual(cohortRequest("cohort-b"));

    pending.resolve(detailOk(COHORT_B));
    await waitFor(() => expect(result.current.detail?.cohort).toEqual(COHORT_B));
  });

  it("case 3: applyResult applies only the current id; a refusal returns false and sets the error", async () => {
    api.send.mockResolvedValueOnce(detailOk(COHORT_A));
    const { result } = renderHook(() => useCohortDetail("cohort-a"));
    await waitFor(() => expect(result.current.detail?.cohort).toEqual(COHORT_A));

    let applied = false;
    act(() => {
      applied = result.current.applyResult("old-id", detailOk(COHORT_B));
    });
    expect(applied).toBe(false);
    expect(result.current.detail?.cohort).toEqual(COHORT_A);

    const renamed = { ...COHORT_A, name: "Installers A renamed" };
    act(() => {
      applied = result.current.applyResult("cohort-a", detailOk(renamed));
    });
    expect(applied).toBe(true);
    expect(result.current.detail?.cohort).toEqual(renamed);

    act(() => {
      applied = result.current.applyResult("cohort-a", {
        ok: false, status: 400, code: null, message: "Invalid cohort update", details: {},
      });
    });
    expect(applied).toBe(false);
    expect(result.current.error).toBe("Invalid cohort update");
  });

  it("case 4: reload keeps the stored detail until the re-read answers, then replaces it", async () => {
    api.send.mockResolvedValueOnce(detailOk(COHORT_A));
    const { result } = renderHook(() => useCohortDetail("cohort-a"));
    await waitFor(() => expect(result.current.detail?.cohort).toEqual(COHORT_A));

    const pending = deferred<unknown>();
    api.send.mockReturnValueOnce(pending.promise);
    act(() => {
      result.current.reload();
    });

    expect(result.current.detail?.cohort).toEqual(COHORT_A);
    expect(api.send).toHaveBeenCalledTimes(2);
    expect(api.send.mock.calls[1][0]).toEqual(cohortRequest("cohort-a"));

    const reopened = { ...COHORT_A, status: "closed" as const };
    pending.resolve(detailOk(reopened));
    await waitFor(() => expect(result.current.detail?.cohort).toEqual(reopened));
  });
});
