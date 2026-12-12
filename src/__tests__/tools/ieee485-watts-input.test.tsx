// @vitest-environment jsdom
/**
 * Regression test for issue ebatt-ai/ebatt#41 (BUG-FIX-41).
 * Pins the per-row Watts input + derived-amps annotation rendered by
 * IEEE485SizingCalculator. Math is covered by
 * src/__tests__/load-power-conversion.test.ts; this file pins the UI binding
 * so future refactors cannot silently drop the field.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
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

let originalFetch: typeof fetch | undefined;

beforeEach(() => {
  originalFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async () =>
    new Response(JSON.stringify({ authenticated: false }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  ) as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  if (originalFetch) {
    globalThis.fetch = originalFetch;
  }
  vi.restoreAllMocks();
});

describe("IEEE485SizingCalculator — Watts input on DC load step (#41)", () => {
  it("renders the Watts input with aria-label='Power in watts (DC)'", () => {
    render(<LegacyIEEE485SizingCalculator />);
    const wattsInput = screen.getByLabelText("Power in watts (DC)");
    expect(wattsInput).toBeInTheDocument();
    expect(wattsInput).toHaveAttribute("type", "number");
  });

  it("syncs the kW input to W/1000 when the user types a watts value", () => {
    render(<LegacyIEEE485SizingCalculator />);
    const wattsInput = screen.getByLabelText(
      "Power in watts (DC)",
    ) as HTMLInputElement;
    const wattsWrapper = wattsInput.closest("div.mt-1\\.5") as HTMLElement;
    expect(wattsWrapper).not.toBeNull();
    const kwInput = wattsWrapper.previousElementSibling as HTMLInputElement;
    expect(kwInput).toBeInstanceOf(HTMLInputElement);
    expect(kwInput.type).toBe("number");

    fireEvent.change(wattsInput, { target: { value: "500" } });

    expect(kwInput.value).toBe("0.5");
  });

  it("renders the derived '≈ 10.42 A @ 48 V' annotation at default 48 V system voltage", () => {
    render(<LegacyIEEE485SizingCalculator />);
    const wattsInput = screen.getByLabelText("Power in watts (DC)");
    fireEvent.change(wattsInput, { target: { value: "500" } });

    const annotation = screen.getByText(/10\.42.*A @.*48\s*V/);
    expect(annotation).toBeInTheDocument();
  });
});
