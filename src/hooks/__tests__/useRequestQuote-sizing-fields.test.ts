// @vitest-environment jsdom
/**
 * EBATT-783 Sprint 1, tests 10–13: useRequestQuote posts the derived chemistry, systemVoltage and
 * minCapacityAh beside its five fields, read from the source actually sent (per-click override
 * included), and only the values createQuoteRequestSchema accepts.
 *
 * The next/navigation mock and the fetch helpers are copied from useRequestQuote-dcsc.test.ts
 * (local convention: test files do not import from each other).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

import { useRequestQuote } from "@/hooks/useRequestQuote";
import { DCSC_RFQ_SOURCE } from "../../../scripts/lib/rfq-premises";

const PROJECT_UUID = "8b6f6c1e-0000-4000-8000-000000000783";

const IEEE_SOURCE_JSON = JSON.stringify({
  calculationType: "ieee485",
  chemistry: "VRLA",
  systemVoltage: 125,
  requiredCapacityAh: 137,
});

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

describe("useRequestQuote: derived sizing fields (EBATT-783)", () => {
  it("should post VRLA / 125 / 137 and the project for an ieee485 source (test 10)", async () => {
    stubFetchOk();
    const { result } = renderHook(() =>
      useRequestQuote({
        sourceType: "ieee485_calculator",
        sourceDataJson: IEEE_SOURCE_JSON,
        title: "IEEE 485",
        projectId: PROJECT_UUID,
      }),
    );

    await act(async () => {
      await (result.current.requestQuote() as unknown as Promise<void>);
    });

    const body = lastFetchBody();
    expect(body.chemistry).toBe("VRLA");
    expect(body.systemVoltage).toBe(125);
    expect(body.minCapacityAh).toBe(137);
    expect(body.projectId).toBe(PROJECT_UUID);
    expect(body.sourceDataJson).toBe(IEEE_SOURCE_JSON);
  });

  it("should derive from the per-click override, not the hook-config source (test 11)", async () => {
    stubFetchOk();
    const { result } = renderHook(() =>
      useRequestQuote({ sourceType: "dcsc_configurator", sourceDataJson: "", title: "DC System" }),
    );

    const override = JSON.stringify({
      ...DCSC_RFQ_SOURCE,
      nominalBatteryVoltage: 125,
      optimumBatteryCapacityAh: 176,
    });
    await act(async () => {
      await (result.current.requestQuote({ sourceDataJson: override }) as unknown as Promise<void>);
    });

    const body = lastFetchBody();
    expect(body.systemVoltage).toBe(125);
    expect("minCapacityAh" in body).toBe(false);
  });

  it("should leave an unmapped chemistry out and keep voltage and capacity (test 12)", async () => {
    stubFetchOk();
    const leadCarbon = JSON.stringify({ ...JSON.parse(IEEE_SOURCE_JSON), chemistry: "lead-carbon" });
    const { result } = renderHook(() =>
      useRequestQuote({ sourceType: "ieee485_calculator", sourceDataJson: leadCarbon, title: "IEEE 485" }),
    );

    await act(async () => {
      await (result.current.requestQuote() as unknown as Promise<void>);
    });

    const body = lastFetchBody();
    expect("chemistry" in body).toBe(false);
    expect(body.systemVoltage).toBe(125);
    expect(body.minCapacityAh).toBe(137);
  });

  it("should post only sourceType, sourceDataJson and title before a result exists (test 13)", async () => {
    stubFetchOk();
    const { result } = renderHook(() =>
      useRequestQuote({ sourceType: "ieee485_calculator", sourceDataJson: "", title: "IEEE 485" }),
    );

    await act(async () => {
      await (result.current.requestQuote() as unknown as Promise<void>);
    });

    expect(Object.keys(lastFetchBody())).toEqual(["sourceType", "sourceDataJson", "title"]);
  });
});
