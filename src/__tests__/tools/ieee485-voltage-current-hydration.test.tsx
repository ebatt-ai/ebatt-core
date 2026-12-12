// @vitest-environment jsdom
/**
 * EBATT-776 (PRD Z1): a 125 V project with no saved load steps opens the
 * calculator with the seeded row's current at 125 V, not 48 V.
 *
 * Renders the Legacy calculator with the REAL hook (no hook mock) and a mocked
 * project context. Legacy's hydration effect calls the hook's `setSystemVoltage`
 * and never sets loads from the project, so the seeded row is the one shown.
 * Case 2 (48 V) is the control: it proves the number regex can see the figure.
 * Cosmic is covered in a browser by RA-776B1; every Cosmic jsdom harness mocks
 * the hook.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { ProjectContext } from "@/lib/project-context/types";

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

/** The seed's 48 V current as printed, at number boundaries (EBATT-695 lesson). */
const STALE_CURRENT = /(?<![\d.])208\.3\d*(?!\d)/;

/** Every field `hydrateIEEE485FromProject` reads; no load steps. */
function projectAt(systemVoltageV: number): ProjectContext {
  return {
    systemVoltageV,
    application: "substation",
    loadProfile: { presetId: null, steps: [] },
    chemistryPreference: null,
    temperatureRangeC: null,
    sizingInputs: null,
    backupTimeMinutes: null,
    ieee485Result: null,
  } as unknown as ProjectContext;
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

describe("IEEE 485 calculator — load current follows the project voltage (EBATT-776)", () => {
  it("should show the seeded row at 125 V for a 125 V project with no saved loads", async () => {
    pc.project = projectAt(125);
    render(<LegacyIEEE485SizingCalculator />);

    expect(await screen.findByText("Current: 80.0 A")).toBeInTheDocument();
    expect(screen.getByText("≈ 80.00 A @ 125 V")).toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toMatch(STALE_CURRENT);
  });

  it("should show the 48 V current for a 48 V project (control)", async () => {
    pc.project = projectAt(48);
    render(<LegacyIEEE485SizingCalculator />);

    expect(await screen.findByText("Current: 208.3 A")).toBeInTheDocument();
    expect(document.body.textContent ?? "").toMatch(STALE_CURRENT);
  });
});
