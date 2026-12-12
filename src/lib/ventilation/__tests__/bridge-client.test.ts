/**
 * Tests for the client-safe IEEE 485 → H2 ventilation bridge caller
 * (EBATT-323 Sprint 1). Covers envelope success, split-off of bridgeData,
 * and HTTP-status → reason normalisation. `fetch` is mocked per case.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

import {
  deriveVentilationFromIEEE485,
  type DeriveVentilationInput,
} from "@/lib/ventilation/bridge-client";

const input: DeriveVentilationInput = {
  ieee485Result: { cellsInSeries: 24, requiredCellCapacity: 200 },
  roomParams: {
    roomLength: 6,
    roomWidth: 4,
    roomHeight: 3,
    temperatureCelsius: 25,
    altitudeMeters: 0,
    chargingMethod: "Float",
  },
  batteryType: "vrla",
};

/** Build a minimal Response-like stub with a JSON body and status. */
function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function stubFetch(res: Response): ReturnType<typeof vi.fn> {
  const mock = vi.fn().mockResolvedValue(res);
  vi.stubGlobal("fetch", mock);
  return mock;
}

/** A representative bridge-branch payload: VentilationDesignResult + bridgeData. */
const designPayload = {
  hybridSplit: { naturalFlow: 10, forcedFlow: 5, isCompliant: true },
  fanSystem: { totalFans: 2, perFanFlow: 3 },
  apertureArea: 120,
  compliance: [{ standard: "EN 50272-2", passed: true, description: "ok" }],
  recommendations: [],
  warnings: [],
  bridgeData: {
    hydrogenProductionRate: 0.012,
    ventilationFlow: 0.6,
    numCells: 24,
    capacityAh: 200,
    batteryType: "VRLA",
    chargingMethod: "Float",
    roomVolume: 72,
    gasEvolutionCurrent: 1,
    dilutionFactor: 2,
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("deriveVentilationFromIEEE485", () => {
  it("returns ok:true and splits bridgeData off the design result (happy path)", async () => {
    stubFetch(jsonResponse(200, { success: true, result: designPayload }));

    const out = await deriveVentilationFromIEEE485(input);

    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error("expected ok");
    // bridgeData carries the two Sprint-1 enrichment fields
    expect(out.bridgeData.gasEvolutionCurrent).toBe(1);
    expect(out.bridgeData.dilutionFactor).toBe(2);
    // design fields survive; bridgeData is NOT nested inside result
    expect(out.result.apertureArea).toBe(120);
    expect(
      (out.result as unknown as Record<string, unknown>).bridgeData,
    ).toBeUndefined();
  });

  it("posts the bridge envelope to the ventilation design route", async () => {
    const fetchMock = stubFetch(
      jsonResponse(200, { success: true, result: designPayload }),
    );

    await deriveVentilationFromIEEE485(input);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/ventilation/design");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(JSON.parse(init.body)).toEqual({ bridge: input });
  });

  it("maps HTTP 400 to no_hydrogen and surfaces the server message", async () => {
    stubFetch(
      jsonResponse(400, {
        success: false,
        error: {
          type: "validation_error",
          message: "Chemistry does not produce hydrogen",
        },
      }),
    );

    const out = await deriveVentilationFromIEEE485({
      ...input,
      batteryType: "lithium",
    });

    expect(out.ok).toBe(false);
    if (out.ok) throw new Error("expected failure");
    expect(out.reason).toBe("no_hydrogen");
    expect(out.message).toBe("Chemistry does not produce hydrogen");
  });

  // status/envelope → reason normalisation (bodies without a server message fall back)
  it.each([
    { label: "HTTP 401", status: 401, body: { success: false }, reason: "unauthenticated" },
    { label: "HTTP 429", status: 429, body: { success: false }, reason: "rate_limited" },
    { label: "HTTP 500", status: 500, body: { success: false }, reason: "error" },
    { label: "2xx with success:false", status: 200, body: { success: false }, reason: "error" },
    { label: "2xx with a missing result", status: 200, body: { success: true }, reason: "error" },
  ])(
    "normalises $label to reason:$reason",
    async ({ status, body, reason }) => {
      stubFetch(jsonResponse(status, body));
      const out = await deriveVentilationFromIEEE485(input);
      expect(out.ok).toBe(false);
      if (out.ok) throw new Error("expected failure");
      expect(out.reason).toBe(reason);
      expect(out.message.length).toBeGreaterThan(0);
    },
  );

  it("maps a fetch network failure to error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    const out = await deriveVentilationFromIEEE485(input);
    expect(out.ok).toBe(false);
    if (out.ok) throw new Error("expected failure");
    expect(out.reason).toBe("error");
    expect(out.message).toBe("network down");
  });
});
