/**
 * EBATT-354 Sprint 2 — canned response payloads for the A2 cluster probe.
 *
 * Data only; the `page.route` handlers that serve these live in
 * `./ebatt-354-probe-stubs`. Support module for
 * `e2e/ebatt-354-a2-cluster-probe.runtime.spec.ts`, split out under plan
 * fallback FB4 (the eight-row verbatim mirror does not fit one file under the
 * 300-line cap in `.claude/rules/quality-gates.md`).
 *
 * NOT a test file: the name matches neither vitest's default `*.{test,spec}.ts`
 * include nor `playwright.preview.config.ts`'s `**\/*.runtime.spec.ts` testMatch,
 * so no runner collects it. It value-imports nothing from `@playwright/test`.
 *
 * FIDELITY CONTRACT (plan D2). Every payload a row's PRE-affordance path consumes
 * is copied BYTE-VERBATIM from the owning spec, including the `metadata: {}` key
 * that ebatt-305 sends and ebatt-330 does not, and the differing `totalLoadWatts`
 * / `candidateCount` between rows 11 and 18. Payloads for routes reached only
 * POST-affordance (`/api/v1/projects*`, `/api/v1/doc-register/save`) keep every
 * key the client parses but carry generic ids/names/timestamps.
 *
 * WHAT WAS TRIMMED, exhaustively: (1) those generic ids/names/timestamps;
 * (2) the ebatt-328 (GET-only) and ebatt-330 (GET+PATCH) `projects/*` handlers
 * are merged into one GET+PATCH helper; and (3) `PROJECT_DETAIL_BODY` carries
 * `stage: 1` / `stageStatuses: {}` where ebatt-330:177-178 sends `stage: 3` /
 * `stageStatuses: { "3": "complete" }` — a neutral starting project rather than
 * a mid-workflow one. That third item is POST-affordance and unreachable here:
 * the `/{id}` GET is an `activate(id)` call, and a fresh browser context
 * activates no project. No key the client reads was removed. Sprint 3 must not
 * read "the projects payload differs from the owning test" as a product finding.
 */
import type { DcRecommendApiResult } from "../../src/lib/dc-systems/configurator-form";

/** The exact `useAuthCheck` contract (`src/hooks/useAuthCheck.ts:28-45`). */
export const AUTH_OK_BODY = {
  authenticated: true,
  user: { id: "e2e-user", email: "e2e@example.com", role: "user" },
};

/* ------------------------------------------------------------------ row 11 --
 * Verbatim from e2e/ebatt-305-dc-configurator.runtime.spec.ts:47-111. Two
 * distinct ids so two cards render; `priceIndicative` + `dataVintage` are what
 * produce the "INDICATIVE · 2019-2020" pill the row waits for.
 */
type RecPayload = NonNullable<DcRecommendApiResult["recommendation"]["cheapest"]>;

function mkPayload(id: number, overrides: Partial<RecPayload> = {}): RecPayload {
  return {
    system: {
      id,
      batteryVoltage: 108,
      chargerAmps: 198,
      batteryCapacityAmpHours: 750,
      chargerEnclosureHeightMm: 2000,
      chargerEnclosureWidthMm: 800,
      chargerEnclosureDepthMm: 600,
      chargerEnclosureDescription: "Freestanding charger cabinet",
      batteryEnclosureHeightMm: 1600,
      batteryEnclosureWidthMm: 800,
      batteryEnclosureDepthMm: 600,
      batteryEnclosureDescription: "Battery stand",
      chargerInputSupply: 415,
      chargerInputMcbPolesCount: 3,
      chargerInputMcbPolesRating: 63,
      vendorDescription: `Vendor system ${id}`,
      countryOfOrigin: "Australia",
      originLatitudeDeg: -33.92101,
      originLongitudeDeg: 151.184037,
      totalPrice: 38500,
      currencyType: "AUD",
    },
    surplusChargingCapacity: 0.0759,
    surplusBatteryCapacity: 0.06479,
    typicalHeatLoadW: 2673,
    footprintSqMm: 1640000,
    genericSystemId: `GS-${id}`,
    landedCostCurrencyConversion: 0.65,
    deliveryCostFactor: 1.05,
    estimatedLandedCost: 26280,
    landedCostCurrency: "USD",
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    priceIndicative: true,
    ...overrides,
  };
}

export const REQUIREMENT_305: DcRecommendApiResult["requirement"] = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.37,
  totalLoadWatts: 5000,
  totalEnergyDemandWh: 25000,
  designEnergyDemandWh: 30250,
  optimumBatteryCapacityAh: 700,
  continuousLoadCurrentA: 104.2,
  optimumChargerContinuousRatingA: 116.4,
};

export const RECOMMEND_RESULT_305: DcRecommendApiResult = {
  requirement: REQUIREMENT_305,
  recommendation: {
    cheapest: mkPayload(12956),
    smallest: mkPayload(12622, { deliveryCostFactor: 1.3, estimatedLandedCost: 34550 }),
    candidateCount: 676,
    deliveryEstimated: true,
  },
  skippedOriginRows: 0,
};

/* ------------------------------------------------------------------ row 18 --
 * Verbatim from e2e/ebatt-330-dcsc-persistence.runtime.spec.ts:50-102. These
 * DIFFER from row 11 (totalLoadWatts 1000, candidateCount 0) — plan F15.
 */
export const REQUIREMENT_330 = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 1000,
  totalEnergyDemandWh: 8000,
  designEnergyDemandWh: 9000,
  optimumBatteryCapacityAh: 200,
  continuousLoadCurrentA: 20,
  optimumChargerContinuousRatingA: 30,
};

export const RECOMMEND_RESULT_330 = {
  requirement: REQUIREMENT_330,
  recommendation: {
    cheapest: null,
    smallest: null,
    candidateCount: 0,
    deliveryEstimated: false,
  },
  skippedOriginRows: 0,
};

/* ------------------------------------------- rows 16 + 18 (POST-affordance) --
 * D2-trimmed: full response contract, generic ids/names/timestamps.
 */
const PROBE_PROJECT_ID = "proj-e2e-354";
const PROBE_PROJECT_NAME = "E2E A2 Probe Project";

/** `listProjects()`: GET /api/v1/projects → `{ success, result: { projects } }`. */
export const PROJECT_LIST_BODY = {
  success: true,
  result: {
    projects: [
      {
        id: PROBE_PROJECT_ID,
        name: PROBE_PROJECT_NAME,
        stage: 1,
        updatedAt: "2026-07-27T00:00:00Z",
      },
    ],
  },
};

/** `activate(id)`: GET /api/v1/projects/{id} → `{ success, result: { project } }`. */
export const PROJECT_DETAIL_BODY = {
  success: true,
  result: {
    project: {
      id: PROBE_PROJECT_ID,
      name: PROBE_PROJECT_NAME,
      stage: 1,
      stageStatuses: {},
      application: null,
      roomDimensions: null,
      temperatureRangeC: null,
    },
  },
};

/** POST /api/v1/doc-register/save → the `useSaveToProject` success contract. */
export const DOC_REGISTER_SAVE_BODY = {
  success: true,
  result: {
    docRegisterId: "reg-e2e-354",
    docVersionId: "ver-e2e-354",
    revisionLetter: "A",
    docNumber: "E2E-A2-PROBE-001",
    sha256: "a".repeat(64),
    createdAt: "2026-07-27T00:00:00Z",
  },
  metadata: {},
};

/* ------------------------------------------------------------------ row 19 --
 * Verbatim from e2e/ebatt-331-battery-to-studio.runtime.spec.ts:43-72. The
 * owning test's sessionStorage `addInitScript` spy is deliberately NOT mirrored:
 * it instruments the POST-affordance "Send to Design Studio" write, and row 19's
 * affordance ("Select Battery Model") is the FIRST step of the journey (D2).
 */
export const FIXTURE_BATTERY = {
  id: 4821,
  manufacturer: "E2E Cells",
  model_name: "E2E-BAT-4821",
  product_range: null,
  chemistry: "VRLA",
  nominal_voltage: 2,
  cell_count: 1,
  nominal_capacity_ah: 1500,
  weight_kg: 62,
  dimensions: { length_mm: 400, width_mm: 200, height_mm: 350 },
  design_life_years: 15,
  has_discharge_data: true,
} as const;
