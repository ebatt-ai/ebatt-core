// @vitest-environment jsdom
/**
 * EBATT-305 Sprint 4 — useDcConfiguratorState contract tests
 * (spec §5-Sprint-4 cases 1–5; plan D6–D8). URL-routed fetch stub (D7) so
 * the real useAuthCheck integration is exercised; fake timers advanced by
 * the exported CALCULATE_DEBOUNCE_MS constant (D6) — no real-clock waits.
 * Case 2 pins the plan-D8 observable abort contract: the stub captures
 * init.signal and hangs the first fired calculate request.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useDcConfiguratorState, CALCULATE_DEBOUNCE_MS } from "@/hooks/useDcConfiguratorState";
import type { DcConfiguratorState } from "@/hooks/useDcConfiguratorState";
import { buildCalculationInput, buildRecommendBody } from "@/lib/dc-systems/configurator-form";
import type { DcLoadFormRow } from "@/lib/dc-systems/configurator-form";
import type { DcSystemNumericOutputs } from "@/lib/calculations/shared/dc-system-types";

// ----- Fixtures -------------------------------------------------------------

const NUMERIC_OUTPUTS: DcSystemNumericOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.37,
  batteryTemperatureCorrectionFactor: 1.1,
  totalLoadWatts: 13_000,
  totalEnergyDemandWh: 30_160,
  designEnergyDemandWh: 46_300,
  optimumBatteryCapacityAh: 701.4,
  continuousLoadCurrentA: 116.4,
  optimumChargerContinuousRatingA: 46.3,
};

const RECOMMEND_RESULT = {
  requirement: NUMERIC_OUTPUTS,
  recommendation: { cheapest: null, smallest: null, candidateCount: 0, deliveryEstimated: false },
  skippedOriginRows: 0,
};

function validLoads(): DcLoadFormRow[] {
  return [{ id: 1, isContinuous: true, powerWatts: 5_000, durationMinutes: 300 }];
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

// ----- URL-routed fetch stub (plan D7) ----------------------------------------

interface RecordedCall { body: unknown; signal: AbortSignal | null }

let calculateCalls: RecordedCall[];
let recommendCalls: RecordedCall[];
let authResponse: () => Response;
let calculateResponse: () => Response | Promise<Response>;
let recommendResponse: () => Response;

beforeEach(() => {
  vi.useFakeTimers();
  calculateCalls = [];
  recommendCalls = [];
  authResponse = () =>
    jsonResponse({ authenticated: true, user: { id: "u1", email: "u1@ebatt.ai", role: "user" } });
  calculateResponse = () => jsonResponse({ success: true, result: NUMERIC_OUTPUTS });
  recommendResponse = () => jsonResponse({ success: true, result: RECOMMEND_RESULT });
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (url.includes("/api/auth/check")) return Promise.resolve(authResponse());
      const recorded: RecordedCall = {
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        signal: init?.signal ?? null,
      };
      if (url.includes("/api/v1/dc-systems/calculate")) {
        calculateCalls.push(recorded);
        return Promise.resolve(calculateResponse());
      }
      if (url.includes("/api/v1/dc-systems/recommend")) {
        recommendCalls.push(recorded);
        return Promise.resolve(recommendResponse());
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Mounts the hook and flushes the useAuthCheck fetch (microtasks only). */
async function mount(): Promise<{ result: { current: DcConfiguratorState } }> {
  const view = renderHook(() => useDcConfiguratorState());
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  return view;
}

// ----- Cases ------------------------------------------------------------------

describe("useDcConfiguratorState — case 1: happy calculate", () => {
  it("POSTs calculate exactly once after the debounce window and stores the result", async () => {
    const { result } = await mount();
    expect(result.current.auth).toBe("authenticated");

    act(() => result.current.setLoads(validLoads()));
    expect(calculateCalls).toHaveLength(0); // window still open

    await act(async () => { await vi.advanceTimersByTimeAsync(CALCULATE_DEBOUNCE_MS); });

    expect(calculateCalls).toHaveLength(1);
    expect(calculateCalls[0].body).toEqual(buildCalculationInput(result.current.form));
    expect(result.current.requirement).toEqual(NUMERIC_OUTPUTS);
    expect(result.current.requirementStatus).toBe("ready");
  });
});

describe("useDcConfiguratorState — case 2: debounce + in-flight abort (plan D8)", () => {
  it("coalesces edits in one window to one fetch and aborts an in-flight request on a new edit", async () => {
    let hangFirst = true;
    calculateResponse = () => {
      if (hangFirst) {
        hangFirst = false;
        return new Promise<Response>(() => {}); // never resolves — stays in flight
      }
      return jsonResponse({ success: true, result: NUMERIC_OUTPUTS });
    };
    const { result } = await mount();

    // (a) two edits inside one window → exactly ONE fetch with the LATEST body.
    act(() => result.current.setLoads(validLoads()));
    await act(async () => { await vi.advanceTimersByTimeAsync(CALCULATE_DEBOUNCE_MS / 2); });
    act(() => result.current.patchForm({ designMarginPercent: 15 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(CALCULATE_DEBOUNCE_MS); });
    expect(calculateCalls).toHaveLength(1);
    expect(calculateCalls[0].body).toEqual(buildCalculationInput(result.current.form));
    expect((calculateCalls[0].body as { designMarginPercent: number }).designMarginPercent).toBe(15);

    // (b) that request is still in flight (hanging) — a new edit aborts it.
    expect(calculateCalls[0].signal?.aborted).toBe(false);
    act(() => result.current.patchForm({ rechargeRatePercent: 20 }));
    expect(calculateCalls[0].signal?.aborted).toBe(true);
    expect(calculateCalls).toHaveLength(1); // second window not elapsed yet

    await act(async () => { await vi.advanceTimersByTimeAsync(CALCULATE_DEBOUNCE_MS); });
    expect(calculateCalls).toHaveLength(2);
    expect(calculateCalls[1].body).toEqual(buildCalculationInput(result.current.form));
    expect(result.current.requirementStatus).toBe("ready");
  });
});

describe("useDcConfiguratorState — case 3: auth gating", () => {
  it("never fires calculate when unauthenticated; requirementStatus stays idle", async () => {
    authResponse = () => jsonResponse({ authenticated: false }, 401);
    const { result } = await mount();
    expect(result.current.auth).toBe("unauthenticated");

    act(() => result.current.setLoads(validLoads()));
    await act(async () => { await vi.advanceTimersByTimeAsync(CALCULATE_DEBOUNCE_MS * 2); });

    expect(calculateCalls).toHaveLength(0);
    expect(result.current.requirementStatus).toBe("idle");
  });
});

describe("useDcConfiguratorState — case 4: runRecommend happy path", () => {
  it("POSTs buildRecommendBody verbatim and stores the result", async () => {
    const { result } = await mount();
    act(() => result.current.setLoads(validLoads()));

    await act(async () => {
      await result.current.runRecommend();
    });

    expect(recommendCalls).toHaveLength(1);
    expect(recommendCalls[0].body).toEqual(buildRecommendBody(result.current.form));
    const body = recommendCalls[0].body as Record<string, unknown>;
    expect(body.landedCostCurrency).toBe("USD");
    expect("delivery" in body).toBe(false); // deliveryLocationId "" → no key
    expect("deliveryCountry" in body).toBe(false);
    expect(result.current.recommendation).toEqual(RECOMMEND_RESULT);
    expect(result.current.recommendStatus).toBe("ready");
  });
});

describe("useDcConfiguratorState — case 5: envelope error", () => {
  it("maps success:false to status error + errorMessage, no throw", async () => {
    recommendResponse = () =>
      jsonResponse(
        { success: false, error: { type: "validation_error", message: "No candidate systems matched" } },
        400,
      );
    const { result } = await mount();
    act(() => result.current.setLoads(validLoads()));

    await act(async () => {
      await result.current.runRecommend(); // resolves — must not throw
    });

    expect(result.current.recommendStatus).toBe("error");
    expect(result.current.errorMessage).toBe("No candidate systems matched");
    expect(result.current.recommendation).toBeNull();
  });
});

// ----- EBATT-357 Sprint 1 (row 23) --------------------------------------------
// runRecommend adopts the requirement the /recommend response already carries,
// so `requirement` is non-null for every render in which the recommendation
// cards — and therefore the "Request quotes for this DC system" button — exist.

describe("useDcConfiguratorState — case 6: runRecommend adopts requirement without the debounce", () => {
  it("sets requirement + requirementStatus ready while /calculate is still pending", async () => {
    const { result } = await mount();
    act(() => result.current.setLoads(validLoads()));

    // Deliberately NOT advancing past CALCULATE_DEBOUNCE_MS — this is the race
    // window in which row 23 fired its silent no-op.
    await act(async () => {
      await result.current.runRecommend();
    });

    expect(result.current.requirement).toEqual(NUMERIC_OUTPUTS);
    expect(result.current.requirementStatus).toBe("ready");
    // Pins that the debounced calculate — the only other writer of
    // `requirement` — had not run: the adoption is what supplied the value.
    expect(calculateCalls).toHaveLength(0);
  });
});

describe("useDcConfiguratorState — case 7: recommend failure leaves requirement untouched", () => {
  it("keeps requirement null / requirementStatus idle and reports recommendStatus error", async () => {
    recommendResponse = () =>
      jsonResponse(
        { success: false, error: { type: "validation_error", message: "No candidate systems matched" } },
        400,
      );
    const { result } = await mount();
    act(() => result.current.setLoads(validLoads()));

    await act(async () => {
      await result.current.runRecommend();
    });

    expect(result.current.requirement).toBeNull();
    expect(result.current.requirementStatus).toBe("idle");
    expect(result.current.recommendStatus).toBe("error");
  });
});

describe("useDcConfiguratorState — case 8: a requirement-less result never clobbers a ready value", () => {
  it("retains the debounce-derived requirement when the recommend result omits one", async () => {
    const { result } = await mount();
    act(() => result.current.setLoads(validLoads()));
    await act(async () => { await vi.advanceTimersByTimeAsync(CALCULATE_DEBOUNCE_MS); });
    expect(result.current.requirement).toEqual(NUMERIC_OUTPUTS);

    // A malformed/partial 2xx envelope: recommendation present, requirement absent.
    recommendResponse = () =>
      jsonResponse({
        success: true,
        result: {
          recommendation: { cheapest: null, smallest: null, candidateCount: 0, deliveryEstimated: false },
          skippedOriginRows: 0,
        },
      });
    await act(async () => {
      await result.current.runRecommend();
    });

    expect(result.current.requirement).toEqual(NUMERIC_OUTPUTS);
    expect(result.current.requirementStatus).toBe("ready");
    expect(result.current.recommendStatus).toBe("ready");
  });
});
