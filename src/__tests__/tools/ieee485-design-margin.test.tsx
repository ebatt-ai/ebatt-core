// @vitest-environment jsdom
/**
 * Regression test for issue ebatt-ai/ebatt#196 (BUG-FIX-196).
 *
 * The Design Margin field in IEEE 485 was projecting the multiplier state
 * through `* 100`, so the helper-recommended range "10-15%" rendered as
 * "115" and entering "15" produced a generic "Input validation failed"
 * banner. The UI now normalises the user-facing percent (e.g. 15) to the
 * backend multiplier (1.15) at the field boundary and shows a per-field
 * inline error for out-of-range margins instead of submitting.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

vi.mock("@/components/ui/ToastProvider", () => ({
  useToast: () => ({ ok: vi.fn(), warn: vi.fn(), fault: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
}));

import { LegacyIEEE485SizingCalculator } from "@/components/tools/LegacyIEEE485SizingCalculator";
// EBATT-436 (reviewer L-1): assert against the CONSTANT, never a retyped
// "§6.4.3" literal — a retyped probe "would only ever be compared against
// itself" (constants-public.ts:277-279).
import { IEEE485_KT_CLAUSE } from "@/lib/calculations/shared/constants-public";

const SUCCESS_IEEE485_RESULT = {
  uncorrectedCellSize: 500,
  temperatureFactor: 1.0,
  designMargin: 1.15,
  agingFactor: 1.25,
  requiredCellCapacity: 615,
  cellsInSeries: 24,
  stringCapacity: 615,
  energyCapacity: 29.5,
  periods: [],
  worstCasePeriod: 1,
  maxCumulativeCellSize: 615,
  warnings: [],
  complianceNotes: [],
  totalDurationHours: 4,
  peakCurrent: 104.17,
  avgCurrent: 104.17,
  peakToAverageRatio: 1.0,
  worstCaseKt: 1.0,
  effectiveEfficiency: 1.0,
  tempMarginAdjustment: 1.0,
};

let originalFetch: typeof fetch | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  originalFetch = globalThis.fetch;
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : (input as URL | Request).toString();
    if (url.includes("/api/v1/calculate/ieee485")) {
      return new Response(
        JSON.stringify({
          success: true,
          result: SUCCESS_IEEE485_RESULT,
          metadata: {
            standard: "IEEE 485-2020",
            apiVersion: "v1",
            calculatedAt: new Date().toISOString(),
            responseTimeMs: 5,
            requestId: "test",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ authenticated: false }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  if (originalFetch) {
    globalThis.fetch = originalFetch;
  }
  vi.restoreAllMocks();
});

function getDesignMarginInput(): HTMLInputElement {
  // The Design Margin (IEEE 485) label wraps a single <input>; the standard
  // <label for> association isn't used in this component, so we locate the
  // input by walking from the label text down to its sibling input.
  const labelEl = screen.getByText("Design Margin (IEEE 485)");
  const wrapper = labelEl.parentElement;
  if (!wrapper) throw new Error("Design Margin wrapper not found");
  const input = wrapper.querySelector("input[type='number']");
  if (!(input instanceof HTMLInputElement)) {
    throw new Error("Design Margin input not found");
  }
  return input;
}

function findCalculateButton(): HTMLButtonElement {
  const btn = screen.getByRole("button", { name: /Calculate Battery Capacity/i });
  return btn as HTMLButtonElement;
}

function ieee485Calls(): RequestInit[] {
  return fetchMock.mock.calls
    .filter(
      (call) =>
        typeof call[0] === "string" &&
        (call[0] as string).includes("/api/v1/calculate/ieee485"),
    )
    .map((call) => call[1] as RequestInit);
}

describe("IEEE485SizingCalculator — Design Margin field (#196)", () => {
  it("T1 renders the Design Margin field with default value in the helper-recommended range and no inline error", () => {
    render(<LegacyIEEE485SizingCalculator />);

    const input = getDesignMarginInput();
    expect(input.value).toBe("15");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("T2 sends multiplier (1.15) to the backend when the user enters '15' and produces a result", async () => {
    render(<LegacyIEEE485SizingCalculator />);

    const input = getDesignMarginInput();
    fireEvent.change(input, { target: { value: "15" } });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.click(findCalculateButton());

    await waitFor(() => {
      const calls = ieee485Calls();
      expect(calls.length).toBeGreaterThan(0);
    });

    const lastCall = ieee485Calls().slice(-1)[0];
    const body = JSON.parse(String(lastCall.body)) as { designMargin: number };
    expect(body.designMargin).toBeCloseTo(1.15, 5);

    await waitFor(() => {
      expect(screen.getByText(/Required Battery Capacity/i)).toBeInTheDocument();
    });
  });

  it("T3 surfaces an inline error and blocks the API call when the user enters '5'", async () => {
    render(<LegacyIEEE485SizingCalculator />);

    const input = getDesignMarginInput();
    fireEvent.change(input, { target: { value: "5" } });

    const alert = await screen.findByRole("alert");
    expect(alert).toBeInTheDocument();
    // The accepted client bound (BUG-FIX-196) — unchanged by EBATT-422.
    expect(alert.textContent || "").toMatch(/10%/);
    expect(alert.textContent || "").toMatch(/50%/);
    // EBATT-422: the recommendation now tracks IEEE485-SOURCES.md §6.3.3
    // (10-15%), not the pre-correction 10-25%.
    expect(alert.textContent || "").toMatch(/10-15%/);

    fireEvent.click(findCalculateButton());

    // Give any async fetch a chance to settle, then assert no IEEE 485 call.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ieee485Calls()).toHaveLength(0);

    expect(screen.queryByText(/Input validation failed/i)).not.toBeInTheDocument();
  });

  // EBATT-436 (reviewer L-1): G10's coverage of this surface is ABSENCE-only, so
  // a future edit that deletes the citation outright leaves every guard green.
  // The Accordion renders children unconditionally and collapses with CSS
  // (LegacyIEEE485SizingCalculator.tsx:143-146), so no expand click is needed.
  it("EBATT-436 renders Kt's real clause (§6.4.3) in the methodology copy", () => {
    render(<LegacyIEEE485SizingCalculator />);
    expect(
      screen.getByText(/Capacity Rating Factor per IEEE Std 485-2020/),
    ).toHaveTextContent(IEEE485_KT_CLAUSE);
  });

  // EBATT-459: the Legacy methodology accordion asserted arithmetic the
  // engine does not perform (0.0043 Kt formula, TRF, Adjusted/Effective
  // Peukert). None of these exist in engine-ieee485.ts:245-251.
  it("T-A does not render the false 0.0043 Kt / TRF / Adjusted Peukert / Effective Peukert claims", () => {
    render(<LegacyIEEE485SizingCalculator />);
    const body = document.body.textContent || "";
    expect(body).not.toContain("0.0043");
    expect(body).not.toContain("TRF");
    expect(body).not.toContain("Adjusted Peukert");
    expect(body).not.toContain("Effective Peukert");
  });

  // T-B positive pin / anti-vacuity: without this, deleting the whole
  // accordion would satisfy T-A. Mirrors G4 (ieee485-methodology-claims-guard.test.ts:240-249).
  // EXPIRY: ADR-017 (h.1) rules this closed-form reciprocal a DEFECT and
  // orders it replaced by Table 1 interpolation (adr/ADR-017-...:77-110).
  // When that ships, move this pin to whatever copy replaces it — do not
  // leave it green as a guard protecting copy the ADR says must go.
  it("T-B renders the real temperature correction coefficient (engine-ieee485.ts:245-251)", () => {
    render(<LegacyIEEE485SizingCalculator />);
    const body = document.body.textContent || "";
    expect(body).toContain("1 - 0.01");
  });

  // T-C one-sidedness (durable pin): ADR-017 (h.2) rules the flat 1.0 at or
  // above 25°C CONFORMING, so this survives the (h.1) change that will
  // invalidate T-B.
  it("T-C states the correction applies below 25 C and not at or above it", () => {
    render(<LegacyIEEE485SizingCalculator />);
    const body = document.body.textContent || "";
    expect(body).toMatch(/25\s*°?\s*C/);
    expect(body).toMatch(/no correction is applied/i);
  });
});
