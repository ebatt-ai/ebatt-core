// @vitest-environment jsdom
/**
 * Tests for EBATT-336 Sprint 2 — DC System Configurator (DCSC) request-quote
 * plumbing on useRequestQuote.
 *
 * Three deterministic groups per spec §5 Sprint-2 test cases 1-3:
 *   1. buildDcscQuoteTitle rounds capacity/charger rating.
 *   2. serializeDcscSourceData emits the SourceDataDcsc shape (asserted on the
 *      parsed JSON DIRECTLY — the DCSC path stores source_data_json as opaque
 *      TEXT and is never parsed through sourceDataSchema, which has no
 *      dcsc_configurator branch by design; do NOT call sourceDataSchema.safeParse).
 *   3. projectId is forwarded in the POST body when provided, and dropped when
 *      absent (proving existing IEEE485/H2/hybrid callers are unaffected).
 *
 * Mirrors usePendingSave.test.tsx: renderHook under jsdom with a module-level
 * vi.mock of next/navigation (lazy closure over pushMock) and a stubbed fetch.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

// ----- Module mock (declared before the hook import) ----------------------

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

import {
  buildDcscQuoteTitle,
  serializeDcscSourceData,
  useRequestQuote,
} from "@/hooks/useRequestQuote";
import type { DcSystemNumericOutputs } from "@/lib/calculations/shared/dc-system-types";
import type { DcscSizingPremises } from "@/lib/quotes/sizing-premises";
import {
  DESIGN_AID_NOTE,
  DESIGN_AID_TAG,
} from "@/lib/calculations/shared/reference-only-parameters";

// ----- Fixtures -----------------------------------------------------------

const requirement: DcSystemNumericOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 2400,
  totalEnergyDemandWh: 4800,
  designEnergyDemandWh: 5280,
  optimumBatteryCapacityAh: 200.4,
  continuousLoadCurrentA: 21.8,
  optimumChargerContinuousRatingA: 60.7,
};

/** EBATT-766: the REQUIRED premises, one set for every serializer call here. */
const premises: DcscSizingPremises = {
  loadProfile: [{ isContinuous: true, powerWatts: 2400, durationMinutes: 240 }],
  durationMinutes: 240,
  temperatureC: 25,
  depthOfDischargePercent: 85,
};

function stubFetchOk(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ result: { id: "q1" } }),
    })),
  );
}

function lastFetchBody(): Record<string, unknown> {
  const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("/api/v1/quotes");
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

beforeEach(() => {
  pushMock.mockReset();
  vi.unstubAllGlobals();
});

// ----- Group 1: title -----------------------------------------------------

describe("buildDcscQuoteTitle", () => {
  it("rounds capacity and charger rating to whole units", () => {
    // EBATT-466 (A06) Sprint 4 moved this expectation: ADR-017 (e.3) appends
    // DESIGN_AID_TAG to the supplier-facing title. Built FROM the symbol, never
    // a retyped literal, so a drift in the constant fails here.
    expect(buildDcscQuoteTitle(110, 200.4, 60.7)).toBe(
      `DC System — 110V 200Ah / 61A charger (${DESIGN_AID_TAG})`,
    );
  });
});

// ----- Group 2: serializer ------------------------------------------------

describe("serializeDcscSourceData", () => {
  it("emits the dcsc_configurator shape with requirement fields and optionals when supplied", () => {
    const json = serializeDcscSourceData({
      nominalBatteryVoltage: 110,
      requirement,
      choice: "cheapest",
      selectedSystemId: "sys-9",
      estimatedLandedCost: 12345,
      landedCostCurrency: "USD",
      dataVintage: "2019-2020",
      reviewStatus: "unreviewed",
      premises,
    });
    const parsed = JSON.parse(json) as Record<string, unknown>;

    expect(parsed.calculationType).toBe("dcsc_configurator");
    expect(parsed.nominalBatteryVoltage).toBe(110);
    expect(parsed.optimumBatteryCapacityAh).toBe(200.4);
    expect(parsed.optimumChargerContinuousRatingA).toBe(60.7);
    expect(parsed.continuousLoadCurrentA).toBe(21.8);
    expect(parsed.totalLoadWatts).toBe(2400);
    expect(parsed.choice).toBe("cheapest");
    expect(parsed.selectedSystemId).toBe("sys-9");
    expect(parsed.estimatedLandedCost).toBe(12345);
    expect(parsed.landedCostCurrency).toBe("USD");
    // EBATT-645 (OD-15): the two required keys reach the stored payload.
    expect(parsed.dataVintage).toBe("2019-2020");
    expect(parsed.reviewStatus).toBe("unreviewed");
  });

  it("omits optional keys when they are not supplied (JSON.stringify drops undefined)", () => {
    const json = serializeDcscSourceData({
      nominalBatteryVoltage: 48,
      requirement,
      choice: "smallest",
      dataVintage: "2019-2020",
      reviewStatus: "unreviewed",
      premises,
    });
    const parsed = JSON.parse(json) as Record<string, unknown>;

    expect(parsed.calculationType).toBe("dcsc_configurator");
    expect(parsed.choice).toBe("smallest");
    // Required since EBATT-645, so never dropped.
    expect("dataVintage" in parsed).toBe(true);
    expect("reviewStatus" in parsed).toBe(true);
    expect("selectedSystemId" in parsed).toBe(false);
    expect("estimatedLandedCost" in parsed).toBe(false);
    expect("landedCostCurrency" in parsed).toBe(false);
    // EBATT-679: the three display keys are optional, so a legacy call never emits them.
    expect("publisherName" in parsed).toBe(false);
    expect("systemVersion" in parsed).toBe(false);
    expect("priceOnRequest" in parsed).toBe(false);
  });

  it("emits dataVintage and reviewStatus verbatim", () => {
    const json = serializeDcscSourceData({
      nominalBatteryVoltage: 110,
      requirement,
      choice: "cheapest",
      dataVintage: "2024",
      reviewStatus: "flagged",
      premises,
    });
    const parsed = JSON.parse(json) as Record<string, unknown>;

    expect(parsed.dataVintage).toBe("2024");
    expect(parsed.reviewStatus).toBe("flagged");
  });

  it("EBATT-679: a cheapest call without the display keys emits the pinned string", () => {
    // Generated once from the pre-679 serializer (base ce3b21706) and frozen here; EBATT-766 adds
    // the four premise keys after totalLoadWatts. The note is interpolated from the symbol so a
    // deliberate copy change to DESIGN_AID_NOTE is not a failure.
    const EXPECTED_LEGACY_JSON =
      '{"calculationType":"dcsc_configurator","nominalBatteryVoltage":110,' +
      '"optimumBatteryCapacityAh":200.4,"optimumChargerContinuousRatingA":60.7,' +
      '"continuousLoadCurrentA":21.8,"totalLoadWatts":2400,' +
      '"loadProfile":[{"isContinuous":true,"powerWatts":2400,"durationMinutes":240}],' +
      '"durationMinutes":240,"temperatureC":25,"depthOfDischargePercent":85,"choice":"cheapest",' +
      '"selectedSystemId":"sys-9","estimatedLandedCost":12345,"landedCostCurrency":"USD",' +
      '"dataVintage":"2019-2020","reviewStatus":"unreviewed",' +
      `"capacityBasisNote":${JSON.stringify(DESIGN_AID_NOTE)}}`;

    const json = serializeDcscSourceData({
      nominalBatteryVoltage: 110,
      requirement,
      choice: "cheapest",
      selectedSystemId: "sys-9",
      estimatedLandedCost: 12345,
      landedCostCurrency: "USD",
      dataVintage: "2019-2020",
      reviewStatus: "unreviewed",
      premises,
    });

    expect(json).toBe(EXPECTED_LEGACY_JSON);
    expect(Object.keys(JSON.parse(json) as Record<string, unknown>)).toEqual([
      "calculationType",
      "nominalBatteryVoltage",
      "optimumBatteryCapacityAh",
      "optimumChargerContinuousRatingA",
      "continuousLoadCurrentA",
      "totalLoadWatts",
      "loadProfile",
      "durationMinutes",
      "temperatureC",
      "depthOfDischargePercent",
      "choice",
      "selectedSystemId",
      "estimatedLandedCost",
      "landedCostCurrency",
      "dataVintage",
      "reviewStatus",
      "capacityBasisNote",
    ]);
  });

  it("EBATT-679: emits publisherName, systemVersion and priceOnRequest verbatim for a ranked option", () => {
    const json = serializeDcscSourceData({
      nominalBatteryVoltage: 48,
      requirement,
      choice: "option",
      dataVintage: "2019-2020",
      reviewStatus: "unreviewed",
      publisherName: "Kereru Power",
      systemVersion: 2,
      priceOnRequest: true,
      premises,
    });
    const parsed = JSON.parse(json) as Record<string, unknown>;

    expect(parsed.choice).toBe("option");
    expect(parsed.publisherName).toBe("Kereru Power");
    expect(parsed.systemVersion).toBe(2);
    expect(parsed.priceOnRequest).toBe(true);
  });
});

// ----- Group 3: projectId forwarding --------------------------------------

describe("useRequestQuote projectId forwarding", () => {
  it("includes projectId in the POST body when provided", async () => {
    stubFetchOk();
    const { result } = renderHook(() =>
      useRequestQuote({
        sourceType: "dcsc_configurator",
        sourceDataJson: "{}",
        title: "DC System",
        projectId: "p-123",
      }),
    );

    await act(async () => {
      await (result.current.requestQuote() as unknown as Promise<void>);
    });

    const body = lastFetchBody();
    expect(body.projectId).toBe("p-123");
    expect(body.sourceType).toBe("dcsc_configurator");
    expect(pushMock).toHaveBeenCalledWith("/quotes/new?draftId=q1");
  });

  it("drops the projectId key when it is omitted (existing callers unaffected)", async () => {
    stubFetchOk();
    const { result } = renderHook(() =>
      useRequestQuote({
        sourceType: "ieee485_calculator",
        sourceDataJson: "{}",
        title: "IEEE 485",
      }),
    );

    await act(async () => {
      await (result.current.requestQuote() as unknown as Promise<void>);
    });

    const body = lastFetchBody();
    expect("projectId" in body).toBe(false);
    expect("standardSystemId" in body).toBe(false);
  });

  // EBATT-679 Sprint 5: the per-click standardSystemId override.
  it("forwards a standardSystemId override in the POST body", async () => {
    stubFetchOk();
    const { result } = renderHook(() =>
      useRequestQuote({
        sourceType: "dcsc_configurator",
        sourceDataJson: "",
        title: "DC System",
      }),
    );

    await act(async () => {
      await (result.current.requestQuote({
        sourceDataJson: "{}",
        standardSystemId: 7,
      }) as unknown as Promise<void>);
    });

    const body = lastFetchBody();
    expect(body.standardSystemId).toBe(7);
    expect(body.sourceDataJson).toBe("{}");
  });

  it("keeps a no-arg call's body key set to sourceType, sourceDataJson and title", async () => {
    stubFetchOk();
    const { result } = renderHook(() =>
      useRequestQuote({
        sourceType: "ieee485_calculator",
        sourceDataJson: "{}",
        title: "IEEE 485",
      }),
    );

    await act(async () => {
      await (result.current.requestQuote() as unknown as Promise<void>);
    });

    expect(Object.keys(lastFetchBody())).toEqual(["sourceType", "sourceDataJson", "title"]);
  });
});
