// @vitest-environment jsdom
/**
 * EBATT-786 (PRD Z2): the Legacy calculator prints "Peak Power: 3.8 kW" for
 * 1.25 kW to minute 480 then 3.75 kW to 540, not the 5.0 kW sum of the two
 * loads at the minute they touch.
 *
 * Renders Legacy with the REAL hook. Legacy never loads a project's steps
 * (its hydration passes `loads: []`), so the two loads are entered through
 * Legacy's own inputs (plan deviation D1). The project-derived rows are
 * covered by useIEEE485CalculatorState-load-profile.test.tsx and RA-786b/c/B1.
 * Case 2 is the control: the seeded single load keeps its 10.0 kW peak.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const pc = vi.hoisted(() => ({ project: null as unknown }));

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

vi.mock("@/hooks/useProjectContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useProjectContext")>()),
  useProjectContext: () => ({ project: pc.project, patchContext: vi.fn(), advanceStage: vi.fn() }),
}));

import { LegacyIEEE485SizingCalculator } from "@/components/tools/LegacyIEEE485SizingCalculator";

const SUMMED_CAPTION = /Peak Power:\s*5\.0 kW/;

/** Legacy's load labels have no `htmlFor`, so the input is the label's sibling. */
function inputUnder(labelText: string, row: number): HTMLInputElement {
  const label = screen.getAllByText(labelText, { selector: "label" })[row];
  const input = label.parentElement?.querySelector("input");
  if (!input) throw new Error(`no input under label "${labelText}" in row ${row}`);
  return input;
}

function enter(labelText: string, row: number, value: string): void {
  fireEvent.change(inputUnder(labelText, row), { target: { value } });
}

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
  pc.project = null;
  vi.restoreAllMocks();
});

describe("IEEE 485 calculator — peak power of loads that touch (EBATT-786)", () => {
  it("should print Peak Power: 3.8 kW for 1.25 kW to minute 480 then 3.75 kW to 540, entered by hand", async () => {
    render(<LegacyIEEE485SizingCalculator />);

    enter("Power (kW)", 0, "1.25");
    enter("End (min)", 0, "480");
    fireEvent.click(screen.getByRole("button", { name: /Add Load/ }));
    enter("End (min)", 1, "540");
    enter("Start (min)", 1, "480");
    enter("Power (kW)", 1, "3.75");

    await waitFor(() => expect(document.body.textContent).toMatch(/Peak Power:\s*3\.8 kW/));
    expect(document.body.textContent).not.toMatch(SUMMED_CAPTION);
  });

  it("should print Peak Power: 10.0 kW for the seeded single load (control)", async () => {
    render(<LegacyIEEE485SizingCalculator />);

    await waitFor(() => expect(document.body.textContent).toMatch(/Peak Power:\s*10\.0 kW/));
  });
});
