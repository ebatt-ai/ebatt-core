// @vitest-environment jsdom
/**
 * EBATT-357 Sprint 1 (runtime-acceptance row 23) — DCSC "Request quotes" race
 * regression.
 *
 * The defect this pins: `requirement` was written in exactly ONE place — the
 * 400 ms debounced /calculate effect in useDcConfiguratorState — but the button
 * that consumes it is rendered by `runRecommend`, which discarded the identical
 * `requirement` the /recommend response already carries. A card click landing
 * inside the still-pending debounce hit `if (!dcRequirement) return;` in
 * CosmicDcSystemConfigurator and posted nothing: no POST, no navigation, no
 * message. e2e/ebatt-336-dcsc-to-rfq.runtime.spec.ts [§8.A Case A] then polled a
 * `quotePostBody` that was never assigned and timed out (`sourceType`
 * undefined).
 *
 * Mocking rationale (spec §2.3): the REAL useDcConfiguratorState, the REAL
 * useRequestQuote and the REAL DcRecommendationCards run end-to-end. Only leaf
 * boundaries are stubbed — useAuthCheck (authenticated, synchronous, so the
 * recommend gate opens without auth-timing flake), next/navigation, next/dynamic
 * (the module wraps its default export), the lazy PDF pipeline, the project
 * context + save boundary, and the two sibling section forms. The load table is
 * stubbed as a seam that emits one valid continuous row.
 *
 * `@/hooks/useDcConfiguratorState` is NEVER mocked here — mocking it is exactly
 * the masking that let row 23 ship green (dcsc-request-quote.test.tsx hard-codes
 * `requirement: REQUIREMENT`, the one precondition that fails on the live edge).
 *
 * Timing discipline: fake timers, and the clock is NEVER advanced past
 * CALCULATE_DEBOUNCE_MS until the quote assertions are done — that is what keeps
 * the click inside the race window. Flushing uses
 * `advanceTimersByTimeAsync(0)`, never RTL's waitFor/findBy (which advance fake
 * timers and would close the window under test).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import type { DcSystemNumericOutputs } from "@/lib/calculations/shared/dc-system-types";
import { CALCULATE_DEBOUNCE_MS } from "@/hooks/useDcConfiguratorState";

const pushMock = vi.hoisted(() => ({ value: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock.value,
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

// The module wraps its default export in next/dynamic; stub it so the
// module-level dynamic() call is inert (the NAMED export is imported here).
vi.mock("next/dynamic", () => ({
  default: () => {
    function MockedDynamic(): React.ReactElement {
      return <div data-testid="mocked-dynamic" />;
    }
    return MockedDynamic;
  },
}));

// The SaveChip save path lazy-imports these; stub so nothing real loads.
vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({
    toBlob: () =>
      Promise.resolve(new Blob(["%PDF-1.7 fake"], { type: "application/pdf" })),
  }),
}));
vi.mock("@/components/tools/DcSystemConfigReportPDF", () => ({ default: () => null }));

// Auth gate: authenticated synchronously, so the debounced calculate effect is
// armed and runRecommend's `auth !== "authenticated"` guard is open.
vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({
    state: "authenticated",
    user: { id: "u1", email: "u1@ebatt.ai", role: "user" },
    isAuthenticated: true,
  }),
}));

// ── Project context (non-throwing so usePendingSave/SaveChip mount safely) ──
const projectCtxMock = vi.hoisted(() => ({
  value: {
    project: { id: "proj-race", name: "DC-RACE" } as null | { id: string; name: string },
    listProjects: vi.fn(async () => [] as unknown[]),
    activate: vi.fn(async () => {}),
    createProject: vi.fn(),
  } as Record<string, unknown>,
}));
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => projectCtxMock.value,
  useActiveProject: () => (projectCtxMock.value.project as unknown) ?? null,
}));

vi.mock("@/hooks/useSaveToProject", () => ({
  useSaveToProject: () => ({
    save: vi.fn(async () => ({ docRegisterId: "reg" })),
    isSaving: false,
    error: null,
  }),
}));

vi.mock("@/components/tools/DcEnvironmentForm", () => ({
  DcEnvironmentForm: () => <div data-testid="dc-environment-form" />,
}));

// Seam: one click emits a single valid continuous row, which both validates the
// form (defaultFormState pre-fills every percent field) and arms the debounce.
vi.mock("@/components/tools/DcLoadProfileTable", () => ({
  DcLoadProfileTable: ({ onChange }: { onChange: (rows: unknown[]) => void }) => (
    <button
      data-testid="seed-loads"
      onClick={() =>
        onChange([{ id: 1, isContinuous: true, powerWatts: 5_000, durationMinutes: 300 }])
      }
    >
      seed
    </button>
  ),
}));

vi.mock("@/components/projects/ProjectCreateModal", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="project-create-modal" /> : null,
}));

import { CosmicDcSystemConfigurator } from "@/components/tools/CosmicDcSystemConfigurator";

// ── Fixtures ────────────────────────────────────────────────────────────────

const REQUIREMENT: DcSystemNumericOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.37,
  batteryTemperatureCorrectionFactor: 1.1,
  totalLoadWatts: 5_000,
  totalEnergyDemandWh: 25_000,
  designEnergyDemandWh: 34_000,
  optimumBatteryCapacityAh: 701.4,
  continuousLoadCurrentA: 116.4,
  optimumChargerContinuousRatingA: 46.3,
};

function makePayload(): DcRecommendedSystemPayload {
  return {
    system: {
      id: 1,
      batteryVoltage: 48,
      chargerAmps: 50,
      batteryCapacityAmpHours: 800,
      chargerEnclosureHeightMm: 600,
      chargerEnclosureWidthMm: 400,
      chargerEnclosureDepthMm: 300,
      chargerEnclosureDescription: "Charger cabinet",
      batteryEnclosureHeightMm: 800,
      batteryEnclosureWidthMm: 500,
      batteryEnclosureDepthMm: 400,
      batteryEnclosureDescription: "Battery cabinet",
      chargerInputSupply: 230,
      chargerInputMcbPolesCount: 2,
      chargerInputMcbPolesRating: 16,
      vendorDescription: "Vendor system gen-cheapest",
      countryOfOrigin: "SG",
      originLatitudeDeg: 1.34,
      originLongitudeDeg: 103.94,
      totalPrice: 10_000,
      currencyType: "USD",
    },
    surplusChargingCapacity: 0.2,
    surplusBatteryCapacity: 0.15,
    typicalHeatLoadW: 120,
    footprintSqMm: 200_000,
    genericSystemId: "gen-cheapest",
    landedCostCurrencyConversion: 1,
    deliveryCostFactor: 1,
    estimatedLandedCost: 10_000,
    landedCostCurrency: "USD",
    reviewStatus: "verified",
    dataVintage: "2026",
    priceIndicative: true,
  };
}

const RECOMMEND_RESULT = {
  requirement: REQUIREMENT,
  recommendation: {
    cheapest: makePayload(),
    smallest: null,
    candidateCount: 1,
    deliveryEstimated: false,
  },
  skippedOriginRows: 0,
};

const QUOTE_BUTTON_NAME = "Request quotes for this DC system";

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? "OK" : "ERR",
    json: async () => body,
  } as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;
let calculateCalls: unknown[];

beforeEach(() => {
  vi.useFakeTimers();
  calculateCalls = [];
  pushMock.value = vi.fn();
  projectCtxMock.value.project = { id: "proj-race", name: "DC-RACE" };
  fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/v1/dc-systems/recommend")) {
      return jsonResponse({ success: true, result: RECOMMEND_RESULT });
    }
    if (url.includes("/api/v1/dc-systems/calculate")) {
      calculateCalls.push(init?.body ?? null);
      return jsonResponse({ success: true, result: REQUIREMENT });
    }
    if (url.includes("/api/v1/quotes")) {
      return jsonResponse({ success: true, result: { id: "q-race-1" } });
    }
    return jsonResponse({ success: true, result: {} });
  });
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Flush pending microtasks WITHOUT moving the debounce clock forward. */
async function flush(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe("DCSC → RFQ race regression — EBATT-357 Sprint 1 (row 23)", () => {
  it("POSTs the quote when the card click lands inside the pending calculate debounce", async () => {
    render(<CosmicDcSystemConfigurator />);
    await flush();

    // 1. Seed one valid continuous row. This both validates the form and arms
    //    the 400 ms debounced /calculate — which is never allowed to fire below.
    await act(async () => {
      fireEvent.click(screen.getByTestId("seed-loads"));
    });
    await flush();

    // 2. Cross-item detector (spec §7.3 / plan R1): if "Get recommendations" is
    //    disabled here — valid form, authenticated auth — the failure is the A2
    //    cluster (rows 11/18), NOT this row's race.
    const recommendBtn = screen.getByRole("button", { name: "Get recommendations" });
    expect(
      recommendBtn,
      "'Get recommendations' disabled with a valid form + authenticated auth — that is the rows 11/18 (A2) symptom, not row 23",
    ).toBeEnabled();

    // 3. Recommend resolves; the cards (and their quote button) render.
    await act(async () => {
      fireEvent.click(recommendBtn);
    });
    await flush();

    // 4. Click the card action while the debounce is STILL pending.
    const quoteBtn = screen.getByRole("button", { name: QUOTE_BUTTON_NAME });
    await act(async () => {
      fireEvent.click(quoteBtn);
    });
    await flush();

    // 5a. The fix: a POST was actually issued.
    const quoteCall = fetchMock.mock.calls.find(
      ([url, opts]) =>
        String(url) === "/api/v1/quotes" &&
        (opts as RequestInit | undefined)?.method === "POST",
    );
    expect(
      quoteCall,
      "no POST to /api/v1/quotes — the null-requirement guard swallowed the click",
    ).toBeTruthy();

    // 5b. The row-23 assertion, verbatim from the e2e spec.
    const body = JSON.parse(
      String((quoteCall![1] as RequestInit).body),
    ) as Record<string, unknown>;
    expect(body.sourceType).toBe("dcsc_configurator");

    // 5c. The requirement was genuinely adopted: `title` is "" for every render
    //     in which s.requirement is null (CosmicDcSystemConfigurator.tsx:151-157),
    //     so a populated "DC System — …" title cannot be produced any other way.
    expect(String(body.title)).not.toBe("");
    expect(String(body.title)).toContain("DC System —");

    // 5d. The click really did land inside the race window: /calculate — the
    //     only other writer of `requirement` — had not run at all.
    expect(calculateCalls).toHaveLength(0);

    // 6. …and it was pending, not absent: closing the window fires it exactly
    //    once. Without this, assertion 5d would be vacuously true if the effect
    //    had never scheduled anything.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CALCULATE_DEBOUNCE_MS);
    });
    expect(calculateCalls).toHaveLength(1);
  });
});
