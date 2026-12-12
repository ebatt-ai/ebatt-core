/**
 * EBATT-883 Sprint 3 — the four calculator routes record exactly one usage event
 * after a real success and none on a refusal (SPEC §5 Sprint 3 cases 1–9).
 *
 * The contract this file pins is the route boundary: which `kind` is recorded,
 * the context handed to the recorder, and the synthetic flag derived from the
 * real `isSyntheticRequest`. The recorder itself is mocked — Sprint 2's
 * `src/lib/usage/__tests__/record.test.ts` owns the insert, and the Sprint 5
 * Runtime Acceptance probe owns the end-to-end row.
 *
 * Amendment A1: the route schedules the recorder, it never awaits it. Each case
 * therefore awaits the every promise captured by the `scheduleBackground` mock
 * before asserting.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { scheduleMock, recordMock } = vi.hoisted(() => ({
  scheduleMock: vi.fn(),
  recordMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/schedule-background", () => ({ scheduleBackground: scheduleMock }));

vi.mock("@/lib/usage/record", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/usage/record")>();
  return { ...actual, recordUsageEvent: recordMock };
});

vi.mock("@/lib/api/auth-middleware", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/auth-middleware")>(
    "@/lib/api/auth-middleware",
  );
  return { ...actual, authenticateRequestAllowAnon: vi.fn() };
});

vi.mock("@/lib/quota/anon-calc-quota", async () => ({
  ...(await vi.importActual<typeof import("@/lib/quota/anon-calc-quota")>(
    "@/lib/quota/anon-calc-quota",
  )),
  consumeAnonCalcQuota: vi.fn(),
}));

vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));
vi.mock("@/lib/calculations/server/engine-h2-venting", () => ({
  calculateHydrogenVenting: vi.fn(),
}));
vi.mock("@/lib/spatial/layout-optimizer", () => ({ optimizeLayout: vi.fn() }));
vi.mock("@/lib/spatial/wall-mount-layout", () => ({ optimizeWallMountLayout: vi.fn() }));
vi.mock("@/lib/spatial/enclosure-layout", () => ({ optimizeEnclosureLayout: vi.fn() }));
vi.mock("@/lib/calculations/server/engine-ru-slotting", () => ({ optimizeRuSlotting: vi.fn() }));
vi.mock("@/lib/calculations/server/engine-ru-demand", () => ({
  checkRuSlottingInputs: vi.fn(),
}));
vi.mock("@/lib/components/queries", () => ({ getComponentsByIds: vi.fn() }));

import { POST as postIEEE485 } from "@/app/api/v1/calculate/ieee485/route";
import { POST as postH2Venting } from "@/app/api/v1/calculate/h2-venting/route";
import { POST as postSpatial } from "@/app/api/v1/spatial/optimize/route";
import { POST as postEquipmentRacks } from "@/app/api/v1/equipment-racks/optimize/route";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { consumeAnonCalcQuota } from "@/lib/quota/anon-calc-quota";
import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { calculateHydrogenVenting } from "@/lib/calculations/server/engine-h2-venting";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { optimizeRuSlotting } from "@/lib/calculations/server/engine-ru-slotting";
import { checkRuSlottingInputs } from "@/lib/calculations/server/engine-ru-demand";
import { getComponentsByIds } from "@/lib/components/queries";

const mockAuth = authenticateRequestAllowAnon as ReturnType<typeof vi.fn>;
const mockQuota = consumeAnonCalcQuota as ReturnType<typeof vi.fn>;
const mockIeeeEngine = calculateIEEE485BatterySize as ReturnType<typeof vi.fn>;
const mockH2Engine = calculateHydrogenVenting as ReturnType<typeof vi.fn>;
const mockSpatialEngine = optimizeLayout as ReturnType<typeof vi.fn>;
const mockRuEngine = optimizeRuSlotting as ReturnType<typeof vi.fn>;
const mockRuInputs = checkRuSlottingInputs as ReturnType<typeof vi.fn>;
const mockComponents = getComponentsByIds as ReturnType<typeof vi.fn>;

const ANON_ID = "11111111-2222-4333-8444-555555555555";
const TENANT = { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" };

const ENGINE_RESULT = { ok: true, warnings: [] };

/** Satisfies ieee485InputSchema (see ieee485-anon-quota.test.ts). */
const IEEE485_BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 500,
      current: (500 * 1000) / 48,
      startTime: 0,
      endTime: 60,
      duration: 60,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "Test load",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
};

/** Satisfies h2VentingInputSchema (see h2-venting-anon-quota.test.ts). */
const H2_BODY = {
  batteryType: "VRLA",
  chargingMethod: "Float",
  numCells: 120,
  capacityC10: 500,
};

/** Satisfies optimizationInputSchema (see spatial-optimize-anon-quota.test.ts). */
const SPATIAL_BODY = {
  room: { length: 8, width: 6, height: 3, doors: [], obstacles: [] },
  batteryWidth: 0.6,
  batteryDepth: 0.8,
  batteryHeight: 2,
  batteryCount: 12,
  systemVoltage: 48,
};

/** A valid ruSlottingBodySchema body; `checkRuSlottingInputs` is mocked null. */
const EQUIPMENT_BODY = {
  demand: { explicit: [{ componentId: "generic-meter-panel-1u", quantity: 1 }] },
};

function sessionAuth(): unknown {
  return {
    success: true,
    anon: false,
    tenant: TENANT,
    context: {
      authMethod: "session",
      userId: "user-42",
      email: "u@e.com",
      tenantId: "ebatt",
      role: "user",
      rateLimitTier: "free",
    },
  };
}

function anonAuth(): unknown {
  return {
    success: true,
    anon: true,
    tenant: TENANT,
    context: { authMethod: "anon", tenantId: "ebatt", anonId: ANON_ID },
  };
}

function makeRequest(path: string, body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`https://ebatt.ai${path}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers },
  });
}

/** Await every scheduled promise so the recorder call is observable (A1). */
async function settleScheduled(): Promise<void> {
  for (const call of scheduleMock.mock.calls) await call[0];
}

function recordedInput(): Record<string, unknown> {
  expect(recordMock).toHaveBeenCalledTimes(1);
  return recordMock.mock.calls[0][1] as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  recordMock.mockResolvedValue(undefined);
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: {} } };
  mockAuth.mockResolvedValue(sessionAuth());
  mockIeeeEngine.mockReturnValue(ENGINE_RESULT);
  mockH2Engine.mockReturnValue(ENGINE_RESULT);
  mockSpatialEngine.mockReturnValue({ candidates: [], bestCandidate: null });
  mockRuEngine.mockReturnValue({ candidates: [] });
  mockRuInputs.mockReturnValue(null);
  mockComponents.mockResolvedValue([]);
  mockQuota.mockResolvedValue({ allowed: true, used: 1, remaining: 2, limit: 3 });
});

describe("POST /api/v1/calculate/ieee485 — usage recording (EBATT-883)", () => {
  it("case 1: a successful compute records one calc.ieee485 event with the session context", async () => {
    const res = await postIEEE485(makeRequest("/api/v1/calculate/ieee485", IEEE485_BODY));
    expect(res.status).toBe(200);
    await settleScheduled();

    expect(scheduleMock).toHaveBeenCalledTimes(1);
    expect(scheduleMock.mock.calls[0][1]).toBe("usage_event_schedule_failed");
    expect(recordedInput()).toEqual({
      tenantId: "ebatt",
      userId: "user-42",
      anonId: null,
      orgId: null,
      email: "u@e.com",
      isOperatorOrgMember: false,
      kind: "calc.ieee485",
      synthetic: false,
    });
  });

  it("case 2: a validation failure returns 400 and records nothing", async () => {
    const res = await postIEEE485(makeRequest("/api/v1/calculate/ieee485", { nope: true }));
    expect(res.status).toBe(400);
    await settleScheduled();
    expect(recordMock).not.toHaveBeenCalled();
    expect(scheduleMock).not.toHaveBeenCalled();
  });

  it("case 3: a null engine result returns 400 and records nothing", async () => {
    mockIeeeEngine.mockReturnValueOnce(null);
    const res = await postIEEE485(makeRequest("/api/v1/calculate/ieee485", IEEE485_BODY));
    expect(res.status).toBe(400);
    await settleScheduled();
    expect(recordMock).not.toHaveBeenCalled();
    expect(scheduleMock).not.toHaveBeenCalled();
  });

  it("case 8: x-ebatt-synthetic: 1 records synthetic: true", async () => {
    const res = await postIEEE485(
      makeRequest("/api/v1/calculate/ieee485", IEEE485_BODY, { "x-ebatt-synthetic": "1" }),
    );
    expect(res.status).toBe(200);
    await settleScheduled();
    expect(recordedInput().synthetic).toBe(true);
  });

  it("case 9: user-agent ebatt-ra-1-probe records synthetic: true", async () => {
    const res = await postIEEE485(
      makeRequest("/api/v1/calculate/ieee485", IEEE485_BODY, { "user-agent": "ebatt-ra-1-probe" }),
    );
    expect(res.status).toBe(200);
    await settleScheduled();
    expect(recordedInput().synthetic).toBe(true);
  });
});

describe("POST /api/v1/calculate/h2-venting — usage recording (EBATT-883)", () => {
  it("case 4: a successful compute records one calc.h2venting event", async () => {
    const res = await postH2Venting(makeRequest("/api/v1/calculate/h2-venting", H2_BODY));
    expect(res.status).toBe(200);
    await settleScheduled();
    expect(recordedInput().kind).toBe("calc.h2venting");
    expect(recordedInput().synthetic).toBe(false);
  });
});

describe("POST /api/v1/spatial/optimize — usage recording (EBATT-883)", () => {
  it("case 5: a successful optimize records one calc.spatial event", async () => {
    const res = await postSpatial(makeRequest("/api/v1/spatial/optimize", SPATIAL_BODY));
    expect(res.status).toBe(200);
    await settleScheduled();
    expect(recordedInput().kind).toBe("calc.spatial");
    expect(recordedInput().synthetic).toBe(false);
  });
});

describe("POST /api/v1/equipment-racks/optimize — usage recording (EBATT-883)", () => {
  it("case 6: a successful optimize records one calc.equipmentrack event", async () => {
    const res = await postEquipmentRacks(
      makeRequest("/api/v1/equipment-racks/optimize", EQUIPMENT_BODY),
    );
    expect(res.status).toBe(200);
    await settleScheduled();
    expect(recordedInput().kind).toBe("calc.equipmentrack");
    expect(recordedInput().synthetic).toBe(false);
  });
});

describe("POST /api/v1/calculate/ieee485 — anonymous usage recording (EBATT-883)", () => {
  it("case 7: an anonymous success passes the request anonId and a null userId", async () => {
    mockAuth.mockResolvedValueOnce(anonAuth());
    const res = await postIEEE485(makeRequest("/api/v1/calculate/ieee485", IEEE485_BODY));
    expect(res.status).toBe(200);
    await settleScheduled();

    const input = recordedInput();
    expect(input.anonId).toBe(ANON_ID);
    expect(input.userId).toBeNull();
    expect(input.email).toBeNull();
    expect(input.kind).toBe("calc.ieee485");
  });
});
