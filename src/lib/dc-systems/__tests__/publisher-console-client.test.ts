/**
 * EBATT-680 Sprint 1 + Sprint 3 + Sprint 4: publisher console request builders.
 *
 * Node environment: no React render, no jsdom. Proves the query builder's key
 * order and omission, the shipped-envelope parsing, the two constants the
 * screen relies on (the console path and the 1000-row truncation literal), and
 * Sprint 3's withdraw init, write-role mirror and acting-role read, and Sprint
 * 4's upload request builder (query order, content types, vintage parity) plus
 * the preview view's assignability to the server result type.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `publisher-upsert` (imported for the role-mirror equality) is server-only.
vi.mock("server-only", () => ({}));

import {
  PUBLISHER_API,
  PUBLISHER_CONSOLE_PATH,
  PUBLISHER_WRITE_ROLES,
  callConsoleApi,
  canWriteCatalogue,
  UPLOAD_VINTAGE_PATTERN,
  fetchMembershipRole,
  listQueryString,
  ownRowSummary,
  postPublisherUpload,
  rankingPreviewRequest,
  uploadActionCount,
  uploadRequest,
  withdrawRequestInit,
  type PublisherRankingView,
  type PublisherUploadView,
} from "@/lib/dc-systems/publisher-console-client";
import type { DcRecommendApiResult } from "@/lib/dc-systems/configurator-form";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
import { dataVintageSchema } from "@/lib/dc-systems/schemas";
import { PUBLISHER_LIST_LIMIT } from "@/lib/dc-systems/publisher-console-queries";
import {
  CATALOGUE_WRITE_ROLES,
  type PublisherUpsertResult,
} from "@/lib/dc-systems/publisher-upsert";
import { PUBLISHER_LIST_LIMIT_TEXT } from "@/components/publisher/PublisherSystemsTable";

const FALLBACK_MESSAGE = "The request failed. Reload the page and try again.";

const response = (status: number, body: unknown, ok = status >= 200 && status < 300) => ({
  ok,
  status,
  json: async () => body,
});

let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("listQueryString (EBATT-680)", () => {
  it("emits only set keys, in status, batteryVoltage, systemCode order", () => {
    expect(listQueryString({ status: "live" })).toBe("?status=live");
    expect(
      listQueryString({ status: "all", batteryVoltage: 48, systemCode: "RA680-H" }),
    ).toBe("?status=all&batteryVoltage=48&systemCode=RA680-H");
    expect(listQueryString({ status: "published", systemCode: "RA680-A" })).toBe(
      "?status=published&systemCode=RA680-A",
    );
  });
});

describe("callConsoleApi (EBATT-680)", () => {
  it("returns the server message verbatim on a non-2xx response", async () => {
    mockFetch.mockResolvedValue(
      response(403, { success: false, error: { message: "Your organisation does not hold C1." } }),
    );

    await expect(callConsoleApi("/api/v1/publisher/standard-systems")).resolves.toEqual({
      ok: false,
      status: 403,
      message: "Your organisation does not hold C1.",
    });
  });

  it("falls back when the body is not JSON", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError("Unexpected token <");
      },
    });

    await expect(callConsoleApi("/api/v1/publisher/standard-systems")).resolves.toEqual({
      ok: false,
      status: 502,
      message: FALLBACK_MESSAGE,
    });
  });

  it("refuses a 200 envelope whose success is false", async () => {
    mockFetch.mockResolvedValue(response(200, { success: false, error: { message: "Denied." } }));

    await expect(callConsoleApi("/api/v1/publisher/standard-systems")).resolves.toEqual({
      ok: false,
      status: 200,
      message: "Denied.",
    });
  });

  it("returns the result only for success true with a result", async () => {
    mockFetch.mockResolvedValue(
      response(200, { success: true, result: { orgId: "org_kereru", rows: [], truncated: false } }),
    );

    await expect(callConsoleApi("/api/v1/publisher/standard-systems")).resolves.toEqual({
      ok: true,
      result: { orgId: "org_kereru", rows: [], truncated: false },
    });
  });

  it("reports a rejected fetch as status 0 with the fallback message", async () => {
    mockFetch.mockRejectedValue(new Error("network down"));

    await expect(callConsoleApi("/api/v1/publisher/standard-systems")).resolves.toEqual({
      ok: false,
      status: 0,
      message: FALLBACK_MESSAGE,
    });
  });
});

describe("console constants (EBATT-680)", () => {
  it("pins the truncation literal to the server's list limit", () => {
    expect(PUBLISHER_LIST_LIMIT_TEXT).toBe(PUBLISHER_LIST_LIMIT);
  });

  it("uses the route path for both the page redirect and the list call", () => {
    expect(PUBLISHER_CONSOLE_PATH).toBe("/publisher/standard-systems");
    expect(PUBLISHER_API).toBe("/api/v1/publisher/standard-systems");
  });
});

describe("withdraw + role helpers (EBATT-680 Sprint 3)", () => {
  it("pins the client write-role mirror to the server's CATALOGUE_WRITE_ROLES", () => {
    expect([...PUBLISHER_WRITE_ROLES]).toEqual([...CATALOGUE_WRITE_ROLES]);
  });

  it("allows only owner and admin to write the catalogue", () => {
    expect(canWriteCatalogue("owner")).toBe(true);
    expect(canWriteCatalogue("admin")).toBe(true);
    expect(canWriteCatalogue("member")).toBe(false);
    expect(canWriteCatalogue("viewer")).toBe(false);
    expect(canWriteCatalogue(null)).toBe(false);
    expect(canWriteCatalogue("")).toBe(false);
  });

  it("builds the strict one-key withdraw body", () => {
    const init = withdrawRequestInit("X");

    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toStrictEqual({ systemCode: "X" });
  });

  it("reads the acting membership role, or null when the read fails", async () => {
    mockFetch.mockResolvedValue(
      response(200, { success: true, result: { membershipRole: "admin" } }),
    );
    await expect(fetchMembershipRole()).resolves.toBe("admin");
    expect(mockFetch.mock.calls[0][0]).toBe("/api/v1/orgs/current");

    mockFetch.mockResolvedValue(response(401, { success: false, error: { message: "No session" } }));
    await expect(fetchMembershipRole()).resolves.toBeNull();

    mockFetch.mockResolvedValue(response(200, { success: true, result: {} }));
    await expect(fetchMembershipRole()).resolves.toBeNull();

    mockFetch.mockRejectedValue(new Error("network down"));
    await expect(fetchMembershipRole()).resolves.toBeNull();
  });
});

describe("upload request builder (EBATT-680 Sprint 4)", () => {
  it("T4.9 sends a CSV as text/csv with mode, hash and vintage in that order", () => {
    const preview = uploadRequest(
      { kind: "csv", text: "a,b", dataVintage: "2026" },
      "preview",
    );
    expect(preview.path).toBe(
      "/api/v1/publisher/standard-systems/upload?mode=preview&data_vintage=2026",
    );
    expect((preview.init.headers as Record<string, string>)["content-type"]).toBe("text/csv");
    expect(preview.init.body).toBe("a,b");

    const confirm = uploadRequest(
      { kind: "csv", text: "a,b", dataVintage: "2026" },
      "confirm",
      "h",
    );
    expect(confirm.path).toBe(
      "/api/v1/publisher/standard-systems/upload?mode=confirm&previewHash=h&data_vintage=2026",
    );
  });

  it("T4.9 sends a row as JSON with no data_vintage query parameter", () => {
    const row = { system_code: "PB-1", battery_voltage: "48" };
    const request = uploadRequest({ kind: "row", dataVintage: "2025-2026", row }, "preview");

    expect(request.path).toBe("/api/v1/publisher/standard-systems/upload?mode=preview");
    expect(request.path).not.toContain("data_vintage");
    expect((request.init.headers as Record<string, string>)["content-type"]).toBe(
      "application/json",
    );
    expect(JSON.parse(String(request.init.body))).toStrictEqual({
      dataVintage: "2025-2026",
      row,
    });
  });

  it("T4.10 accepts a PublisherUpsertResult as a PublisherUploadView", () => {
    const v: PublisherUploadView = {} as PublisherUpsertResult;

    expect(v).toBeDefined();
  });

  it("T4.12 pins the client vintage regex to the route's dataVintageSchema", () => {
    for (const value of ["2026", "2025-2026", "26", "2026-", "2026-27", " 2026"]) {
      expect([value, UPLOAD_VINTAGE_PATTERN.test(value)]).toEqual([
        value,
        dataVintageSchema.safeParse(value).success,
      ]);
    }
  });

  it("T4.13 counts new, changed and withdrawn but not unchanged rows", () => {
    const view = {
      counts: { new: 2, changed: 3, unchanged: 9, withdrawn: 4 },
    } as PublisherUploadView;

    expect(uploadActionCount(view)).toBe(9);
  });

  it("T4.14 posts through callConsoleApi and returns the envelope result", async () => {
    const result = {
      mode: "preview",
      dataVintage: "2026",
      counts: { new: 1, changed: 0, unchanged: 0, withdrawn: 0 },
      diff: { new: [], changed: [], unchanged: [], withdrawn: [] },
      warnings: [],
      firstPublication: false,
      previewHash: "a".repeat(64),
      written: false,
    };
    mockFetch.mockResolvedValue(response(200, { success: true, result }));

    await expect(
      postPublisherUpload({ kind: "csv", text: "a,b", dataVintage: "2026" }, "preview"),
    ).resolves.toEqual({ ok: true, result });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe(
      "/api/v1/publisher/standard-systems/upload?mode=preview&data_vintage=2026",
    );
    expect(mockFetch.mock.calls[0][1]).toMatchObject({
      method: "POST",
      headers: { "content-type": "text/csv" },
      body: "a,b",
      credentials: "include",
      cache: "no-store",
    });
  });
});

describe("ranking preview helpers (EBATT-680 Sprint 6)", () => {
  const BODY = {
    calculation: {
      nominalBatteryVoltage: 48,
      futureGrowthContingencyPercent: 10,
      designMarginPercent: 10,
      batteryTemperatureDegreesC: 25,
      depthOfDischargePercent: 85,
      rechargeRatePercent: 10,
      loads: [{ isContinuous: true, powerWatts: 2000, durationMinutes: 240 }],
    },
    landedCostCurrency: "USD" as const,
  };

  const option = (id: number, withheld = false): DcRecommendOptionPayload =>
    ({ system: { id }, ...(withheld ? { priceOnRequest: true } : {}) }) as unknown as DcRecommendOptionPayload;

  const rankingView = (overrides: Partial<PublisherRankingView> = {}): PublisherRankingView => ({
    requirement: {} as DcRecommendApiResult["requirement"],
    recommendation: {
      cheapest: null,
      smallest: null,
      candidateCount: 0,
      deliveryEstimated: false,
    },
    skippedOriginRows: 0,
    ownRowIds: [1, 2],
    ownPicks: { cheapest: false, smallest: false },
    ...overrides,
  });

  it("T6.2b builds the screen's ranking request", () => {
    const { path, init } = rankingPreviewRequest(BODY);

    expect(path).toBe("/api/v1/publisher/standard-systems/ranking-preview");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toStrictEqual(BODY);
  });

  it("T6.5 states how many own rows matched and appear in the options", () => {
    const view = rankingView({
      recommendation: {
        cheapest: null,
        smallest: null,
        candidateCount: 3,
        deliveryEstimated: false,
        options: [option(2), option(9)],
      },
    });

    expect(ownRowSummary(view)).toBe(
      "2 of your published rows matched this requirement's catalogue filter; 1 appear in the options list.",
    );
  });

  it("T6.5 appends both picks when the organisation holds them", () => {
    const view = rankingView({
      ownPicks: { cheapest: true, smallest: true },
      recommendation: { cheapest: null, smallest: null, candidateCount: 3, deliveryEstimated: false },
    });

    expect(ownRowSummary(view)).toBe(
      "2 of your published rows matched this requirement's catalogue filter; 0 appear in the options list; yours: the cheapest priced pick and the smallest pick.",
    );
  });

  it("T6.5c states how many own options are price on request (K = 1, no picks)", () => {
    const view = rankingView({
      ownRowIds: [1, 2],
      recommendation: {
        cheapest: null,
        smallest: null,
        candidateCount: 3,
        deliveryEstimated: false,
        options: [option(2, true), option(9)],
      },
    });

    expect(ownRowSummary(view)).toBe(
      "2 of your published rows matched this requirement's catalogue filter; 1 appear in the options list; 1 of them are shown as price on request because their data vintage ended more than 24 months ago.",
    );
  });

  it("T6.5d states the withheld count before the picks clause (K = 2, picks present)", () => {
    const view = rankingView({
      ownRowIds: [1, 2],
      ownPicks: { cheapest: true, smallest: false },
      recommendation: {
        cheapest: null,
        smallest: null,
        candidateCount: 3,
        deliveryEstimated: false,
        options: [option(1, true), option(2, true)],
      },
    });

    expect(ownRowSummary(view)).toBe(
      "2 of your published rows matched this requirement's catalogue filter; 2 appear in the options list; 2 of them are shown as price on request because their data vintage ended more than 24 months ago; yours: the cheapest priced pick.",
    );
  });

  it("T6.5e counts only withheld own options, not another publisher's (K = 1 of 2)", () => {
    const view = rankingView({
      ownRowIds: [1, 2],
      recommendation: {
        cheapest: null,
        smallest: null,
        candidateCount: 3,
        deliveryEstimated: false,
        options: [option(1), option(2, true), option(7, true)],
      },
    });

    expect(ownRowSummary(view)).toBe(
      "2 of your published rows matched this requirement's catalogue filter; 2 appear in the options list; 1 of them are shown as price on request because their data vintage ended more than 24 months ago.",
    );
  });

  it("T6.5b accepts a PublisherRankingView as a DcRecommendApiResult", () => {
    const v: DcRecommendApiResult = {} as PublisherRankingView;
    expect(v).toBeDefined();
  });
});
