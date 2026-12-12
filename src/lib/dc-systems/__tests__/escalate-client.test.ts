/**
 * EBATT-684 Sprint 2 — escalateToStudio (spec §4.6, cases 9–12). `fetch` is stubbed with a
 * URL-routed recorder and restored after each case.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { escalateToStudio } from "../escalate-client";
import { buildDcSystemResult } from "../dc-persistence";
import type { DcConfiguratorFormState, DcRecommendApiResult } from "../configurator-form";
import type { DcPriceOnRequestOptionPayload, DcRecommendedSystemPayload } from "../types";

const ENSURE_URL = "/api/v1/project-context/ensure-default";
const escalateUrl = (id: string): string => `/api/v1/projects/${id}/design/from-standard-system`;

interface Call {
  url: string;
  init: RequestInit | undefined;
}

let calls: Call[];
let routes: Record<string, () => Response | Promise<Response>>;

function json(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const REC = { system: { id: 684001, name: "Std 110V" }, systemVersion: 2 } as unknown as DcRecommendedSystemPayload;

const RESULT = {
  requirement: { requiredAh: 100 },
  recommendation: { cheapest: REC, smallest: null, candidateCount: 1, deliveryEstimated: false },
  skippedOriginRows: 0,
} as unknown as DcRecommendApiResult;

const FORM: DcConfiguratorFormState = {
  loads: [],
  nominalBatteryVoltage: 110,
  depthOfDischargePercent: 80,
  batteryTemperatureDegreesC: 25,
  futureGrowthContingencyPercent: 10,
  designMarginPercent: "",
  rechargeRatePercent: 15,
  deliveryLocationId: "",
};

function bodyOf(call: Call): Record<string, unknown> {
  return JSON.parse(call.init?.body as string) as Record<string, unknown>;
}

beforeEach(() => {
  calls = [];
  routes = { [escalateUrl("pc-1")]: () => json(200, { success: true }) };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const handler = routes[url];
    if (!handler) throw new Error(`unexpected fetch ${url}`);
    return handler();
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EBATT-684 escalateToStudio", () => {
  it("9: should POST once to the project's escalation route with the pick identity and the form's input", async () => {
    const out = await escalateToStudio({ projectId: "pc-1", rec: REC, choice: "cheapest", result: RESULT, form: FORM });
    expect(out).toEqual({ ok: true, projectId: "pc-1" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(escalateUrl("pc-1"));
    expect(calls[0].init?.method).toBe("POST");
    const body = bodyOf(calls[0]);
    expect(Object.keys(body).sort()).toEqual(["choice", "input", "result", "standardSystemId", "version"]);
    expect(body.standardSystemId).toBe(684001);
    expect(body.version).toBe(2);
    expect(body.choice).toBe("cheapest");
    expect(body.input).toEqual(buildDcSystemResult(FORM, RESULT, "t").input);
    expect(body.result).toEqual({
      requirement: { requiredAh: 100 },
      recommendation: { cheapest: REC, smallest: null, candidateCount: 1 },
    });
  });

  it("10: should ensure a default project first when none is given, and stop signed_out on its 401", async () => {
    routes[ENSURE_URL] = () => json(200, { success: true, result: { id: "pc-new" } });
    routes[escalateUrl("pc-new")] = () => json(200, { success: true });
    const out = await escalateToStudio({ projectId: null, rec: REC, choice: "cheapest", result: RESULT, form: FORM });
    expect(out).toEqual({ ok: true, projectId: "pc-new" });
    expect(calls.map((c) => c.url)).toEqual([ENSURE_URL, escalateUrl("pc-new")]);

    calls = [];
    routes[ENSURE_URL] = () => json(401);
    const signedOut = await escalateToStudio({ projectId: null, rec: REC, choice: "cheapest", result: RESULT, form: FORM });
    expect(signedOut).toEqual({ ok: false, reason: "signed_out" });
    expect(calls.map((c) => c.url)).toEqual([ENSURE_URL]);
  });

  it("11: should map 409 to not_published, 500 and a thrown fetch to failed, and a versionless pick to not_published", async () => {
    const args = { projectId: "pc-1", rec: REC, choice: "cheapest" as const, result: RESULT, form: FORM };
    routes[escalateUrl("pc-1")] = () => json(409);
    expect(await escalateToStudio(args)).toEqual({ ok: false, reason: "not_published" });

    routes[escalateUrl("pc-1")] = () => json(500);
    expect(await escalateToStudio(args)).toEqual({ ok: false, reason: "failed" });

    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    routes[escalateUrl("pc-1")] = () => { throw new Error("offline"); };
    expect(await escalateToStudio(args)).toEqual({ ok: false, reason: "failed" });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(spy.mock.calls[0][0] as string)).toMatchObject({
      event: "dc_escalate_client_error",
      step: "escalate",
      error: "offline",
    });

    calls = [];
    const versionless = { ...REC, systemVersion: undefined } as DcRecommendedSystemPayload;
    expect(await escalateToStudio({ ...args, rec: versionless, projectId: null }))
      .toEqual({ ok: false, reason: "not_published" });
    expect(calls).toHaveLength(0);
  });

  it("12: should send input null when no form is given (the AI card)", async () => {
    await escalateToStudio({ projectId: "pc-1", rec: REC, choice: "cheapest", result: RESULT, form: null });
    expect(bodyOf(calls[0]).input).toBeNull();
  });

  it("13: should forward a price-on-request pick unchanged in recommendation.smallest", async () => {
    const HIDDEN = {
      system: { id: 684002 }, dataVintage: "2019-2020", reviewStatus: "unreviewed",
      priceOnRequest: true, systemVersion: 3,
    } as unknown as DcPriceOnRequestOptionPayload;
    const RESULT_HIDDEN = {
      requirement: { requiredAh: 100 },
      recommendation: { cheapest: null, smallest: HIDDEN, candidateCount: 1, deliveryEstimated: false },
      skippedOriginRows: 0,
    } as unknown as DcRecommendApiResult;

    const out = await escalateToStudio({ projectId: "pc-1", rec: HIDDEN, choice: "smallest", result: RESULT_HIDDEN, form: FORM });
    expect(out).toEqual({ ok: true, projectId: "pc-1" });
    const body = bodyOf(calls[0]);
    expect(body.standardSystemId).toBe(684002);
    expect(body.version).toBe(3);
    expect(body.choice).toBe("smallest");
    const result = body.result as { recommendation: { smallest: unknown } };
    expect(result.recommendation.smallest).toEqual(HIDDEN);
  });
});
