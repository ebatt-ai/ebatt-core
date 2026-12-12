// @vitest-environment jsdom
/**
 * EBATT-386 Sprint 3 — anonymous-visitor 401/429 copy and the live free-layout
 * allowance surfaced by useLayoutGeneration (plan §Phase 6, cases 1–12).
 *
 * Harness cloned from useLayoutGeneration-rack.test.tsx / -dc.test.tsx:
 * renderHook + fake timers + a deferred global.fetch queue the test settles
 * explicitly. Mock boundary: the cabinet and rack scene bridges plus fetch;
 * generation-core / rack-mode / dc-mode / sector-wiring run REAL so the error
 * strings asserted here are the production ones.
 *
 * Unlike the sibling harnesses, `ok()` is generalised into `res()` so a test can
 * settle a fetch with an arbitrary status AND response headers — the quota
 * contract this sprint consumes lives entirely in headers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("@/lib/3d/spatial-bridge", () => ({
  bridgeCandidateToScene: vi.fn(() => ({ cabinets: [] })),
}));
vi.mock("@/lib/3d/rack-scene-bridge", () => ({
  bridgeRackCandidateToScene: vi.fn(() => ({ cabinets: [{ id: "rack-unit" }] })),
}));

import { bridgeCandidateToScene } from "@/lib/3d/spatial-bridge";
import { bridgeRackCandidateToScene } from "@/lib/3d/rack-scene-bridge";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { CabinetRow } from "@/lib/cabinets/types";
import type { RackConfigCandidate, RackConfigResult } from "@/lib/calculations/shared/rack-config-types";
import type { LayoutOptimizationResult } from "@/lib/spatial/types";
import type { DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import type { DcSendToStudioPayload } from "@/lib/dc-systems/send-to-studio";

import { useLayoutGeneration } from "../useLayoutGeneration";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";

type HookParams = Parameters<typeof useLayoutGeneration>[0];
const asMock = (fn: unknown): Mock => fn as Mock;

const SIGN_IN_ERROR = "Sign in to generate a layout.";

/** Deferred-fetch queue: every fetch call parks here until the test settles it. */
let pending: Array<{ resolve: (v: unknown) => void; reject: (r?: unknown) => void }> = [];
const fetchMock = vi.fn(
  (_url: unknown, _init?: RequestInit) =>
    new Promise((resolve, reject) => { pending.push({ resolve, reject }); }),
);

/**
 * A response stub with real `Headers` semantics (case-insensitive `get`, and
 * `null` for an absent name) — the hook reads the quota contract off headers,
 * so a plain object would prove nothing about the production code path.
 */
function res(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): unknown {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: async () => body,
  };
}

function ok(result: unknown, headers: Record<string, string> = {}): unknown {
  return res(200, { success: true, result }, headers);
}

const QUOTA_3_2 = { "X-Anon-Quota-Limit": "3", "X-Anon-Quota-Remaining": "2" };

function makeResult(n: number): LayoutOptimizationResult {
  const candidates = Array.from({ length: n }, (_, i) => ({ id: i, positions: [] }));
  return { candidates, bestCandidate: candidates[0], roomAnalysis: {} } as unknown as LayoutOptimizationResult;
}

// ---------------------------------------------------------------- rack mode --

const FRAME: CabinetRow = {
  id: "fr-1", name: "Open Frame", category: "rack_mount",
  width_mm: 600, height_mm: 1600, depth_mm: 400,
  is_open_frame: 1, frame_material: null, frame_weight_kg: 90,
} as unknown as CabinetRow;

const CONFIG: RackConfigCandidate = {
  id: "rack-config-1", frameId: "fr-1", frameName: "C&D",
  tierCount: 3, tierSpacingMm: 400, tierDepthPositions: [1, 1, 1],
  unitsAlongLength: 4, perTierCapacity: [8, 8, 8], rackCapacity: 24,
  racksNeeded: 2, totalCapacity: 48, unusedPositions: 40,
  perTierLoadKg: 200, totalWeightKg: 380,
  footprint: { rackWidthM: 0.6, rackDepthM: 0.4, totalAreaM2: 0.48 },
  floorLoadingKgM2: 1208.3, seismicRating: "UBC Zone 4", reviewStatus: "verified",
  scores: { footprint: 0.8, accessibility: 0.9, compliance: 0.7, seismic: 1, composite: 0.87 },
};

const ENUM_RESULT: RackConfigResult = {
  candidates: [CONFIG],
  stats: { framesConsidered: 14, framesFeasible: 1, pruned: {} },
  requestedCount: 8,
};

const RACK_FORM: FormState = { ...INITIAL_FORM, designMode: "rack", batteryWeightKg: "25" };

// ------------------------------------------------------------------ dc mode --

const rec12956: DcRecommendedSystemPayload = {
  system: {
    id: 12956, batteryVoltage: 108, chargerAmps: 198, batteryCapacityAmpHours: 750,
    chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 1800, chargerEnclosureDepthMm: 600,
    chargerEnclosureDescription: "Floor-standing - IP 42-44",
    batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200, batteryEnclosureDepthMm: 600,
    batteryEnclosureDescription: "Floor-standing - IP42-44",
    chargerInputSupply: 3, chargerInputMcbPolesCount: 3, chargerInputMcbPolesRating: 40,
    vendorDescription: "Eaton", countryOfOrigin: "Australia",
    originLatitudeDeg: -33.92101, originLongitudeDeg: 151.184037,
    totalPrice: 38500, currencyType: "AUD",
  },
  surplusChargingCapacity: 0.12, surplusBatteryCapacity: 0.08,
  typicalHeatLoadW: 1234, footprintSqMm: 1_800_000,
  genericSystemId: "GEN-108V-750AH", landedCostCurrencyConversion: 1,
  deliveryCostFactor: 1.05, estimatedLandedCost: 40425, landedCostCurrency: "AUD",
  reviewStatus: "unreviewed", dataVintage: "2019-2020", priceIndicative: true,
} as unknown as DcRecommendedSystemPayload;

const SEND: DcSendToStudioPayload = {
  version: 1, savedAt: 0, choice: "cheapest", recommendation: rec12956,
};

const DC_FORM: FormState = { ...INITIAL_FORM, designMode: "dc" };

// ------------------------------------------------------------------ harness --

function makeParams(overrides: Partial<HookParams> = {}): HookParams {
  return {
    form: INITIAL_FORM, project: null, patchContextDebounced: vi.fn(),
    setForm: vi.fn() as unknown as HookParams["setForm"],
    computedSystemVoltage: 48,
    getSelectedCabinet: () => null, getSelectedCabinetTemplate: () => undefined,
    currentClearances: DEFAULT_CLEARANCES, wfState: null,
    reportResult: vi.fn() as unknown as HookParams["reportResult"],
    ventPorts: [],
    setSceneData: vi.fn() as unknown as HookParams["setSceneData"],
    setActivePreset: vi.fn() as unknown as HookParams["setActivePreset"],
    setCameraType: vi.fn() as unknown as HookParams["setCameraType"],
    rackFrames: [FRAME],
    dcSend: SEND,
    ...overrides,
  };
}

function renderGeneration(params: HookParams) {
  return renderHook((p: HookParams) => useLayoutGeneration(p), { initialProps: params });
}

/** Settle the fetch at `index` with an already-built response stub. */
async function settle(index: number, response: unknown): Promise<void> {
  await act(async () => {
    pending[index].resolve(response);
    await vi.advanceTimersByTimeAsync(0); // flush the promise chain
  });
}

/** Fire a manual generate and settle its LAST fetch with `response`. */
async function generateAndSettle(
  hook: ReturnType<typeof renderGeneration>,
  response: unknown,
): Promise<void> {
  act(() => { void hook.result.current.handleGenerate(); });
  await settle(pending.length - 1, response);
}

describe("useLayoutGeneration — EBATT-386 Sprint 3 anon 401/429 copy + quota", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pending = [];
    fetchMock.mockClear();
    asMock(bridgeCandidateToScene).mockClear();
    asMock(bridgeRackCandidateToScene).mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  // ------------------------------------------------------------ 401 (1–4) --

  it("case 1: cabinet mode — a 401 from spatial/optimize asks the visitor to sign in", async () => {
    const hook = renderGeneration(makeParams());
    await generateAndSettle(hook, res(401, { error: { message: "Unauthorized" } }));

    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/spatial/optimize");
    expect(hook.result.current.error).toBe(SIGN_IN_ERROR);
    expect(hook.result.current.errorCta).toEqual({ href: "/auth/login", label: "Sign in" });
  });

  it("case 2: rack mode — a 401 from racks/optimize asks the visitor to sign in", async () => {
    const hook = renderGeneration(makeParams({ form: RACK_FORM }));
    await generateAndSettle(hook, res(401, { error: { message: "Unauthorized" } }));

    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/racks/optimize");
    expect(hook.result.current.error).toBe(SIGN_IN_ERROR);
    expect(hook.result.current.errorCta).toEqual({ href: "/auth/login", label: "Sign in" });
  });

  it("case 3: rack mode — a 401 from the spatial PLACEMENT call asks the visitor to sign in", async () => {
    const hook = renderGeneration(makeParams({ form: RACK_FORM }));

    act(() => { void hook.result.current.handleGenerate(); });
    await settle(0, ok(ENUM_RESULT)); // enumeration succeeds…
    expect(fetchMock.mock.calls[1][0]).toBe("/api/v1/spatial/optimize");
    await settle(1, res(401, { error: { message: "Unauthorized" } })); // …placement 401s

    expect(hook.result.current.error).toBe(SIGN_IN_ERROR);
    expect(hook.result.current.errorCta).toEqual({ href: "/auth/login", label: "Sign in" });
  });

  it("case 4: dc mode — a 401 from spatial/optimize asks the visitor to sign in", async () => {
    const hook = renderGeneration(makeParams({ form: DC_FORM }));
    await generateAndSettle(hook, res(401, { error: { message: "Unauthorized" } }));

    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/spatial/optimize");
    expect(hook.result.current.error).toBe(SIGN_IN_ERROR);
    expect(hook.result.current.errorCta).toEqual({ href: "/auth/login", label: "Sign in" });
  });

  // ------------------------------------------------------------ 429 (5–7) --

  it("case 5: a 429 carrying X-Anon-Quota-Limit: 3 names the exhausted free allowance", async () => {
    const hook = renderGeneration(makeParams());
    await generateAndSettle(hook, res(429, { error: { message: "Too many requests" } }, {
      "X-Anon-Quota-Limit": "3", "X-Anon-Quota-Remaining": "0",
    }));

    expect(hook.result.current.error).toBe("You have used your 3 free layouts. Sign in to continue.");
    expect(hook.result.current.errorCta).toEqual({ href: "/auth/login", label: "Sign in" });
  });

  it("case 6: the allowance is read from the header, not hardcoded (limit 5)", async () => {
    const hook = renderGeneration(makeParams());
    await generateAndSettle(hook, res(429, { error: { message: "Too many requests" } }, {
      "X-Anon-Quota-Limit": "5", "X-Anon-Quota-Remaining": "0",
    }));

    expect(hook.result.current.error).toBe("You have used your 5 free layouts. Sign in to continue.");
  });

  it("case 7: a 429 with NO quota header falls through to the generic error and sets no CTA", async () => {
    const hook = renderGeneration(makeParams());
    await generateAndSettle(hook, res(429, { error: { message: "Rate limit exceeded" } }));

    expect(hook.result.current.error).toBe("Rate limit exceeded");
    expect(hook.result.current.error).not.toContain("free layouts");
    expect(hook.result.current.errorCta).toBeNull();
  });

  // ---------------------------------------------------------- quota (8–10) --

  it("case 8: a metered 200 publishes the live allowance", async () => {
    const hook = renderGeneration(makeParams());
    await generateAndSettle(hook, ok(makeResult(2), QUOTA_3_2));

    expect(hook.result.current.anonQuota).toEqual({ limit: 3, remaining: 2 });
  });

  it("case 9: a 200 with no quota headers (signed-in caller) leaves anonQuota null", async () => {
    const hook = renderGeneration(makeParams());
    await generateAndSettle(hook, ok(makeResult(2)));

    expect(hook.result.current.anonQuota).toBeNull();
  });

  it("case 10: a 400 validation exit still publishes the allowance it carries", async () => {
    const hook = renderGeneration(makeParams());
    await generateAndSettle(hook, res(400, { error: { message: "Invalid room dimensions" } }, {
      "X-Anon-Quota-Limit": "3", "X-Anon-Quota-Remaining": "1",
    }));

    expect(hook.result.current.anonQuota).toEqual({ limit: 3, remaining: 1 });
    expect(hook.result.current.error).toBe("Invalid room dimensions");
    expect(hook.result.current.errorCta).toBeNull();
  });

  // ------------------------------------------------------- regression (11) --

  it("case 11: a 500 keeps the pre-existing generic error path and sets no CTA", async () => {
    const hook = renderGeneration(makeParams());
    await generateAndSettle(hook, res(500, null));

    expect(hook.result.current.error).toBe("Request failed (500)");
    expect(hook.result.current.errorCta).toBeNull();
  });

  // ----------------------------------------------------- source guard (12) --

  /**
   * The four 401 sites sit on four different user paths (cabinet, rack
   * enumeration, rack placement, DC), so a manual click-through of one mode
   * cannot prove all four changed. Counting occurrences in the source is the
   * only cheap total proof. Precedent: src/__tests__/scripts/playwright-sw-block-guard.test.ts.
   */
  it("case 12: source guard — zero 'Session expired' and exactly four sign-in strings", () => {
    // process.cwd() is the repo root under this vitest config — the same
    // resolution the playwright-sw-block-guard precedent uses. `import.meta.url`
    // is NOT usable here: under the jsdom environment it is an http: URL.
    // EBATT-593 Sprint 1: the rack-enumeration and DC sites moved verbatim to
    // generate-paths/, so the guard counts over the hook plus those two files.
    const src = [
      "src/app/room-layout-3d/useLayoutGeneration.ts",
      "src/app/room-layout-3d/generate-paths/rack-generate.ts",
      "src/app/room-layout-3d/generate-paths/dc-generate.ts",
    ].map((rel) => {
      const path = join(process.cwd(), rel);
      expect(existsSync(path), `source is missing (${path})`).toBe(true);
      return readFileSync(path, "utf8");
    }).join("\n");

    expect(src.split("Session expired").length - 1).toBe(0);
    expect(src.split(SIGN_IN_ERROR).length - 1).toBe(4);
    // All four 401 branches must carry the CTA, and all four 429 branches must
    // interpolate the header value rather than a constant.
    expect(src.split("SIGN_IN_CTA);").length - 1).toBe(8);
    expect(src.split("You have used your ${limit} free layouts.").length - 1).toBe(4);
  });
});
