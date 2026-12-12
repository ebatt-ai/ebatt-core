// @vitest-environment jsdom
/**
 * EBATT-635 Sprint 4 (BATTID, #1120) — every non-DC studio commit stamps
 * SceneData.batteryModel from the committing run's form; a DC commit never does.
 *
 * Harness: the deferred-fetch renderHook pattern of useLayoutGeneration-{candidate,
 * rack,dc}.test.tsx (same two bridge mocks; the DC bridge runs real). The
 * equipment manual commit (case 5) lives in equipment-generate.test.ts, whose
 * path needs the real spatial-bridge this file mocks (plan F4-1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { act, renderHook } from "@testing-library/react";

vi.mock("@/lib/3d/spatial-bridge", () => ({
  bridgeCandidateToScene: vi.fn(() => ({ cabinets: [] })),
}));
vi.mock("@/lib/3d/rack-scene-bridge", () => ({
  bridgeRackCandidateToScene: vi.fn(() => ({ cabinets: [{ id: "rack-unit" }] })),
}));

import type { SceneData } from "@/lib/3d/spatial-bridge";
import { sceneBatteryModel } from "@/lib/3d/bom-lines";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { CabinetRow } from "@/lib/cabinets/types";
import type { RackConfigCandidate, RackConfigResult } from "@/lib/calculations/shared/rack-config-types";
import type { DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import type { DcSendToStudioPayload } from "@/lib/dc-systems/send-to-studio";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";

import { useLayoutGeneration } from "../useLayoutGeneration";
import { INITIAL_FORM } from "../DesignFormPanel";

type HookParams = Parameters<typeof useLayoutGeneration>[0];

const asMock = (fn: unknown): Mock => fn as Mock;

/** Deferred-fetch queue: every fetch call parks here until the test settles it. */
let pending: Array<{ resolve: (v: unknown) => void }> = [];
const fetchMock = vi.fn(
  (_url: unknown, _init?: RequestInit) => new Promise((resolve) => { pending.push({ resolve }); }),
);

function ok(result: unknown): unknown {
  return { ok: true, status: 200, headers: new Headers(), json: async () => ({ success: true, result }) };
}

function makeResult(n: number): LayoutOptimizationResult {
  const candidates = Array.from({ length: n }, (_, i) => ({ id: i, positions: [] }));
  return { candidates, bestCandidate: candidates[0], roomAnalysis: {} } as unknown as LayoutOptimizationResult;
}

/** Rack fixtures: the rack-harness frame and config (the rack bridge is mocked). */
const FRAME = {
  id: "fr-1", name: "Open Frame", category: "rack_mount", width_mm: 600, height_mm: 1600, depth_mm: 400,
  is_open_frame: 1, frame_material: null, frame_weight_kg: 90,
} as CabinetRow;
const CONFIG: RackConfigCandidate = {
  id: "rack-config-1", frameId: "fr-1", frameName: "C&D", tierCount: 3, tierSpacingMm: 400,
  tierDepthPositions: [1, 1, 1], unitsAlongLength: 4, perTierCapacity: [8, 8, 8], rackCapacity: 24,
  racksNeeded: 2, totalCapacity: 48, unusedPositions: 40, perTierLoadKg: 200, totalWeightKg: 380,
  footprint: { rackWidthM: 0.6, rackDepthM: 0.4, totalAreaM2: 0.48 }, floorLoadingKgM2: 1208.3,
  seismicRating: "UBC Zone 4", reviewStatus: "verified",
  scores: { footprint: 0.8, accessibility: 0.9, compliance: 0.7, seismic: 1, composite: 0.87 },
};
const ENUM: RackConfigResult = {
  candidates: [CONFIG], requestedCount: 8,
  stats: { framesConsidered: 1, framesFeasible: 1, pruned: {} },
};

/** DC fixtures: the row-12956 payload of useLayoutGeneration-dc.test.tsx (the DC bridge runs real). */
const REC: DcRecommendedSystemPayload = {
  system: {
    id: 12956, batteryVoltage: 108, chargerAmps: 198, batteryCapacityAmpHours: 750,
    chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 1800, chargerEnclosureDepthMm: 600,
    chargerEnclosureDescription: "Floor-standing - IP 42-44",
    batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200, batteryEnclosureDepthMm: 600,
    batteryEnclosureDescription: "Floor-standing - IP42-44",
    chargerInputSupply: 3, chargerInputMcbPolesCount: 3, chargerInputMcbPolesRating: 40,
    vendorDescription: "Eaton", countryOfOrigin: "Australia",
    originLatitudeDeg: -33.92101, originLongitudeDeg: 151.184037, totalPrice: 38500, currencyType: "AUD",
  },
  surplusChargingCapacity: 0.12, surplusBatteryCapacity: 0.08, typicalHeatLoadW: 1234, footprintSqMm: 1_800_000,
  genericSystemId: "GEN-108V-750AH", landedCostCurrencyConversion: 1, deliveryCostFactor: 1.05,
  estimatedLandedCost: 40425, landedCostCurrency: "AUD", reviewStatus: "unreviewed", dataVintage: "2019-2020",
  priceIndicative: true,
};
const SEND: DcSendToStudioPayload = { version: 1, savedAt: 0, choice: "cheapest", recommendation: REC };
const dcCandidate = (id: string): LayoutCandidate => ({
  id, arrangement: "LINEAR", rackCount: 2, requestedCount: 2, batteriesPerRow: 2,
  positions: [
    { x: 1.5, y: 1.0, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 },
    { x: 4.5, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 1, rowIndex: 0 },
  ],
  scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 1.0, composite: 0.78 },
  effectiveRackWidth: 1.8, effectiveRackDepth: 0.6, violations: [], isValid: true,
});
const DC_RESULT = {
  candidates: [dcCandidate("layout-dc-1")], bestCandidate: dcCandidate("layout-dc-1"),
  roomAnalysis: { aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20 },
} as unknown as LayoutOptimizationResult;

const MODEL = "M";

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
    onSceneCommitted: vi.fn(), rackFrames: [FRAME], dcSend: SEND,
    ...overrides,
  };
}

function renderGeneration(params: HookParams) {
  return renderHook((p: HookParams) => useLayoutGeneration(p), { initialProps: params });
}

/** Run a manual Generate and settle each POST it issues, in order. */
async function generate(hook: ReturnType<typeof renderGeneration>, ...payloads: unknown[]): Promise<void> {
  act(() => { void hook.result.current.handleGenerate(); });
  for (const payload of payloads) {
    await act(async () => {
      pending[pending.length - 1].resolve(ok(payload));
      await vi.advanceTimersByTimeAsync(0); // flush the promise chain
    });
  }
}

const lastSet = (params: HookParams): SceneData => asMock(params.setSceneData).mock.calls.at(-1)![0] as SceneData;
const lastCommitted = (params: HookParams): SceneData =>
  asMock(params.onSceneCommitted).mock.calls.at(-1)![0] as SceneData;

describe("sceneBatteryModel — EBATT-635 Sprint 4", () => {
  it("should yield the batteryModel key only for a non-empty model", () => {
    expect(sceneBatteryModel(MODEL)).toEqual({ batteryModel: MODEL });
    expect(Object.keys(sceneBatteryModel(undefined))).toHaveLength(0);
    expect(Object.keys(sceneBatteryModel(""))).toHaveLength(0);
  });
});

describe("useLayoutGeneration commits — EBATT-635 Sprint 4 scene battery model", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pending = [];
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("should stamp the form's model on a cabinet manual commit", async () => {
    const params = makeParams({ form: { ...INITIAL_FORM, batteryModel: MODEL } });
    const hook = renderGeneration(params);
    await generate(hook, makeResult(2));

    expect(lastSet(params).batteryModel).toBe(MODEL);
    expect(lastCommitted(params)).toBe(lastSet(params));
  });

  it("should leave the batteryModel key off a cabinet commit without a model", async () => {
    const params = makeParams();
    const hook = renderGeneration(params);
    await generate(hook, makeResult(2));

    expect("batteryModel" in lastSet(params)).toBe(false);
    expect("batteryModel" in lastCommitted(params)).toBe(false);
  });

  it("should stamp the form's model on a rack manual commit", async () => {
    const params = makeParams({ form: { ...INITIAL_FORM, designMode: "rack", batteryWeightKg: "25", batteryModel: MODEL } });
    const hook = renderGeneration(params);
    await generate(hook, ENUM, makeResult(2));

    expect(fetchMock).toHaveBeenCalledTimes(2); // enumeration, then placement: the rack path ran
    expect(lastCommitted(params).batteryModel).toBe(MODEL);
  });

  it("should stamp the current form's model on a cabinet candidate switch", async () => {
    const params = makeParams({ form: { ...INITIAL_FORM, batteryModel: MODEL } });
    const hook = renderGeneration(params);
    await generate(hook, makeResult(2));

    hook.rerender({ ...params, form: { ...INITIAL_FORM, batteryModel: "N" } });
    asMock(params.onSceneCommitted).mockClear();
    act(() => { hook.result.current.handleCandidateSwitch(1); });

    expect(asMock(params.onSceneCommitted)).toHaveBeenCalledTimes(1);
    expect(lastCommitted(params).batteryModel).toBe("N");
  });

  it("should never stamp a DC commit, even when the form names a model", async () => {
    const params = makeParams({ form: { ...INITIAL_FORM, designMode: "dc", batteryModel: MODEL } });
    const hook = renderGeneration(params);
    await generate(hook, DC_RESULT);

    expect(lastCommitted(params).dcSystem?.systemId).toBe(12956);
    expect("batteryModel" in lastCommitted(params)).toBe(false);
  });
});
