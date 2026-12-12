/**
 * EBATT-719 Sprint 1 (amendment A1): the read-time D1 lookup.
 *
 * `getBatteryReviewStatus` is a plain by-id read under the ADR-026 visibility
 * clause; `getSelectedBatteryReviewStatus` short-circuits before any read when
 * the project names no catalogue battery and fails closed when the read throws.
 * `storedBatteryId` is the JSON helper the Sprint 6 routes consume.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { BatteryVisibility } from "../visibility";
import {
  getBatteryReviewStatus,
  getSelectedBatteryReviewStatus,
  storedBatteryId,
} from "../review-status-lookup";

const visibilityMocks = vi.hoisted(() => ({
  batteryVisibilityForTenantId: vi.fn(),
}));

vi.mock("../visibility", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../visibility")>()),
  batteryVisibilityForTenantId: visibilityMocks.batteryVisibilityForTenantId,
}));

function createMockDb() {
  const mockStatement = {
    bind: vi.fn().mockReturnThis(),
    first: vi.fn(),
    all: vi.fn(),
    run: vi.fn(),
  };

  const db = {
    prepare: vi.fn().mockReturnValue(mockStatement),
    batch: vi.fn(),
    dump: vi.fn(),
    exec: vi.fn(),
    _statement: mockStatement,
  };

  return db;
}

afterEach(() => {
  vi.restoreAllMocks();
});

const KERERU: BatteryVisibility = { tenantId: "kereru", scope: "tenant_plus_global" };
const EBATT: BatteryVisibility = { tenantId: "ebatt", scope: "tenant_plus_global" };

describe("getBatteryReviewStatus", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
  });

  it("should read one row by id under the visibility clause, binds first and id last", async () => {
    db._statement.first.mockResolvedValue({ review_status: "unreviewed" });

    await expect(getBatteryReviewStatus(db as never, KERERU, 812)).resolves.toBe("unreviewed");

    expect(db.prepare).toHaveBeenCalledTimes(1);
    const sql = db.prepare.mock.calls[0][0] as string;
    expect(sql).toContain("FROM batteries");
    expect(sql).toContain("b.id = ?");
    expect(db._statement.bind.mock.calls[0]).toEqual(["kereru", "ebatt", 812]);
  });

  it("should bind only the tenant for a single-tenant scope", async () => {
    db._statement.first.mockResolvedValue({ review_status: "verified" });

    await expect(getBatteryReviewStatus(db as never, EBATT, 7)).resolves.toBe("verified");
    expect(db._statement.bind.mock.calls[0]).toEqual(["ebatt", 7]);
  });

  it("should return 'unavailable' for a missing row", async () => {
    db._statement.first.mockResolvedValue(null);
    await expect(getBatteryReviewStatus(db as never, KERERU, 812)).resolves.toBe("unavailable");
  });

  it("should return 'unavailable' for an unknown stored status", async () => {
    db._statement.first.mockResolvedValue({ review_status: "approved" });
    await expect(getBatteryReviewStatus(db as never, KERERU, 812)).resolves.toBe("unavailable");
  });
});

describe("getSelectedBatteryReviewStatus", () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    db = createMockDb();
    visibilityMocks.batteryVisibilityForTenantId.mockReset();
  });

  it("should return null without any read when no catalogue battery is named", async () => {
    for (const batteryId of [null, "", "bat-1", undefined]) {
      await expect(
        getSelectedBatteryReviewStatus({ DB: db as never }, "kereru", batteryId),
      ).resolves.toBeNull();
    }
    expect(db.prepare).not.toHaveBeenCalled();
    expect(visibilityMocks.batteryVisibilityForTenantId).not.toHaveBeenCalled();
  });

  it("should read the visible battery's status for the project's tenant", async () => {
    visibilityMocks.batteryVisibilityForTenantId.mockResolvedValue(KERERU);
    db._statement.first.mockResolvedValue({ review_status: "unreviewed" });

    await expect(
      getSelectedBatteryReviewStatus({ DB: db as never }, "kereru", "812"),
    ).resolves.toBe("unreviewed");
    expect(visibilityMocks.batteryVisibilityForTenantId).toHaveBeenCalledWith("kereru", {
      DB: db,
    });
    expect(db._statement.bind.mock.calls[0]).toEqual(["kereru", "ebatt", 812]);
  });

  it("should fail closed to 'unavailable' and log when the visibility read rejects", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    visibilityMocks.batteryVisibilityForTenantId.mockRejectedValue(new Error("tenants unavailable"));

    await expect(
      getSelectedBatteryReviewStatus({ DB: db as never }, "kereru", "812"),
    ).resolves.toBe("unavailable");
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain("battery_review_status_read_failed");
  });

  it("should fail closed to 'unavailable' and log when the battery read throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    visibilityMocks.batteryVisibilityForTenantId.mockResolvedValue(KERERU);
    db._statement.first.mockRejectedValue(new Error("batteries unavailable"));

    await expect(
      getSelectedBatteryReviewStatus({ DB: db as never }, "kereru", "812"),
    ).resolves.toBe("unavailable");
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe("storedBatteryId", () => {
  it("should read the batteryId of a stored selected_battery_json", () => {
    expect(storedBatteryId('{"batteryId":"812"}')).toBe("812");
    expect(storedBatteryId('{"batteryId":7190001}')).toBe(7190001);
  });

  it("should return null for every payload without a usable batteryId", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(storedBatteryId("{}")).toBeNull();
    expect(storedBatteryId("null")).toBeNull();
    expect(storedBatteryId("[]")).toBeNull();
    expect(storedBatteryId("7")).toBeNull();
    expect(storedBatteryId("not json")).toBeNull();
    expect(storedBatteryId(null)).toBeNull();
    // Only the unparseable payload is logged; a plain NULL is a normal state.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("selected_battery_json_unparseable");
  });
});
