// @vitest-environment jsdom
/**
 * EBATT-633 Sprint 3 (spec §5 S3, cases 1–6): the catalogue hook (fetch stubbed with the { ok, json } shape
 * use-equipment-catalogue.ts:26–27 reads) and the row picker (a fake catalogue, no fetch).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { PowerComponentInput } from "@/lib/components/types";
import { CATALOGUE_LOAD_ERROR, NO_CATALOGUE_ROWS, deviceFromRow } from "@/lib/distribution/topology-edit";
import { DeviceCatalogueSelect } from "../DeviceCatalogueSelect";
import { useDistributionCatalogue, type CatalogueTypeState, type DistributionCatalogue } from "../use-distribution-catalogue";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** Test-only: partial PowerComponentInput literals with the fields deviceFromRow and the badge read. */
const ROWS = (["unreviewed", "verified", "flagged"] as const).map((review_status, i) => ({
  id: `fuse-${i}`, component_type: "battery_fuse", manufacturer_name: "Acme", model_number: `NH-${i}`,
  name: `Fuse ${i}`, review_status, current_a: 100 + i, voltage_dc: null,
}) as PowerComponentInput);
const OK_BODY = { success: true, result: { components: ROWS, total: ROWS.length } };

/** fetch answers each of `replies` once, in order, then OK_BODY. */
function stubFetch(...replies: (() => Promise<unknown>)[]): ReturnType<typeof vi.fn> {
  const fn = vi.fn<() => Promise<unknown>>(() => Promise.resolve({ ok: true, json: async () => OK_BODY }));
  replies.forEach((r) => fn.mockImplementationOnce(r));
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("useDistributionCatalogue (EBATT-633 S3)", () => {
  it("should send no request on render", () => {
    const fetchFn = stubFetch();
    renderHook(() => useDistributionCatalogue());
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("should GET each type once, going loading then ready, with a stable request", async () => {
    const fetchFn = stubFetch();
    const { result, rerender } = renderHook(() => useDistributionCatalogue());
    const first = result.current.request;
    act(() => result.current.request("battery_fuse"));
    expect(fetchFn.mock.calls).toEqual([["/api/v1/components?type=battery_fuse", { credentials: "same-origin", cache: "no-store" }]]);
    expect(result.current.byType.battery_fuse?.status).toBe("loading");
    await waitFor(() => expect(result.current.byType.battery_fuse).toEqual({ status: "ready", rows: ROWS }));
    act(() => result.current.request("battery_fuse"));
    expect(fetchFn).toHaveBeenCalledTimes(1);
    act(() => result.current.request("lvd"));
    expect(fetchFn).toHaveBeenCalledTimes(2);
    rerender();
    expect(result.current.request).toBe(first);
  });

  it.each([
    ["a non-ok response", () => Promise.resolve({ ok: false, json: async () => OK_BODY })],
    ["success: false", () => Promise.resolve({ ok: true, json: async () => ({ success: false }) })],
    ["a rejected fetch", () => Promise.reject(new Error("offline"))],
  ])("should give the error state for %s and fetch that type again on the next request (J10)", async (_, reply) => {
    const fetchFn = stubFetch(reply);
    const { result } = renderHook(() => useDistributionCatalogue());
    act(() => result.current.request("battery_fuse"));
    await waitFor(() => expect(result.current.byType.battery_fuse).toEqual({ status: "error", rows: [] }));
    act(() => result.current.request("battery_fuse"));
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.byType.battery_fuse?.status).toBe("ready"));
  });
});

const fake = (state?: CatalogueTypeState): DistributionCatalogue =>
  ({ byType: state ? { battery_fuse: state } : {}, request: vi.fn() });

describe("DeviceCatalogueSelect (EBATT-633 S3)", () => {
  it("should request the kind's catalogue type on mount, and render nothing for a breaker", () => {
    const catalogue = fake();
    render(<DeviceCatalogueSelect testId="d" kind="fuse" catalogue={catalogue} onPick={vi.fn()} />);
    expect(vi.mocked(catalogue.request).mock.calls).toEqual([["battery_fuse"]]);
    cleanup();
    const breaker = fake();
    const { container } = render(<DeviceCatalogueSelect testId="d" kind="breaker" catalogue={breaker} onPick={vi.fn()} />);
    expect(container.innerHTML).toBe("");
    expect(breaker.request).not.toHaveBeenCalled();
  });

  it.each([
    ["absent", undefined, "Loading catalogue rows…"],
    ["loading", { status: "loading", rows: [] }, "Loading catalogue rows…"],
    ["error", { status: "error", rows: [] }, CATALOGUE_LOAD_ERROR],
    ["ready with no rows", { status: "ready", rows: [] }, NO_CATALOGUE_ROWS],
  ] as const)("should show the %s state text", (_, state, text) => {
    render(<DeviceCatalogueSelect testId="d" kind="fuse" catalogue={fake(state && { ...state, rows: [] })} onPick={vi.fn()} />);
    expect(screen.getByTestId("d-catalogue-status").textContent).toBe(text);
    expect(screen.queryByTestId("d-catalogue")).toBeNull();
  });

  it("should badge each row with its review status and pick a copy of the chosen row", () => {
    const onPick = vi.fn();
    render(<DeviceCatalogueSelect testId="d" kind="fuse" catalogue={fake({ status: "ready", rows: ROWS })} onPick={onPick} />);
    const select = screen.getByTestId("d-catalogue") as HTMLSelectElement;
    const labels = Array.from(select.options).slice(1).map((o) => o.textContent);
    expect(labels).toEqual(["Fuse 0 (unreviewed)", "Fuse 1 (verified)", "Fuse 2 (flagged)"]);
    fireEvent.change(select, { target: { value: ROWS[1].id } });
    expect(onPick.mock.calls).toEqual([[deviceFromRow("fuse", ROWS[1])]]);
  });
});
