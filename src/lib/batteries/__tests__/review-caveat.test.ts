/**
 * EBATT-719 Sprint 1: the wording, the id parse and the browser read.
 *
 * The exact strings are load-bearing — the project card, every printed document
 * of sprints 2–6 and the §8.A probe all key on them — so they are asserted
 * character for character (spec §4.1, decision D7).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  batteryReviewCaveat,
  batteryReviewStatusLine,
  catalogueBatteryId,
  fetchBatteryReviewStatus,
  parseReviewStatus,
} from "../review-caveat";

afterEach(() => {
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("batteryReviewStatusLine", () => {
  it("should render the four states with the exact surface wording", () => {
    expect(batteryReviewStatusLine("unreviewed")).toBe("Battery data review status: unreviewed");
    expect(batteryReviewStatusLine("verified")).toBe("Battery data review status: verified");
    expect(batteryReviewStatusLine("flagged")).toBe("Battery data review status: flagged");
    expect(batteryReviewStatusLine("unavailable")).toBe("Battery data review status: not available");
  });
});

describe("batteryReviewCaveat", () => {
  it("should append the datasheet caveat with an ASCII space-hyphen-space", () => {
    expect(batteryReviewCaveat("unreviewed")).toBe(
      "Battery data review status: unreviewed - verify against the manufacturer datasheet",
    );
    expect(batteryReviewCaveat("flagged")).toBe(
      "Battery data review status: flagged - verify against the manufacturer datasheet",
    );
    expect(batteryReviewCaveat("unavailable")).toBe(
      "Battery data review status: not available - verify against the manufacturer datasheet",
    );
  });

  it("should return null for a verified battery and for no state", () => {
    expect(batteryReviewCaveat("verified")).toBeNull();
    expect(batteryReviewCaveat(null)).toBeNull();
    expect(batteryReviewCaveat(undefined)).toBeNull();
  });
});

describe("parseReviewStatus", () => {
  it("should accept only the review vocabulary", () => {
    expect(parseReviewStatus("unreviewed")).toBe("unreviewed");
    expect(parseReviewStatus("verified")).toBe("verified");
    expect(parseReviewStatus("flagged")).toBe("flagged");
  });

  it("should reject every other value, including the documented 'approved'", () => {
    expect(parseReviewStatus("approved")).toBeNull();
    expect(parseReviewStatus("")).toBeNull();
    expect(parseReviewStatus(null)).toBeNull();
    expect(parseReviewStatus(undefined)).toBeNull();
    expect(parseReviewStatus(1)).toBeNull();
  });
});

describe("catalogueBatteryId", () => {
  it("should parse a positive integer id from a string or a number", () => {
    expect(catalogueBatteryId("812")).toBe(812);
    expect(catalogueBatteryId(812)).toBe(812);
  });

  it("should reject non-catalogue values", () => {
    for (const value of [
      null,
      undefined,
      "",
      "0",
      "-3",
      "12a",
      "1.5",
      "99999999999999999",
      true,
      {},
    ]) {
      expect(catalogueBatteryId(value), String(value)).toBeNull();
    }
  });
});

describe("fetchBatteryReviewStatus", () => {
  it("should not call fetch for a non-catalogue id", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(fetchBatteryReviewStatus("bat-1", fetchImpl)).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("should read the status from GET /api/v1/batteries/{id} with include credentials", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ success: true, result: { battery: { review_status: "verified" } } }),
    );

    await expect(fetchBatteryReviewStatus("812", fetchImpl)).resolves.toBe("verified");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe("/api/v1/batteries/812");
    expect(fetchImpl.mock.calls[0][1]).toEqual({ credentials: "include", cache: "no-store" });
  });

  it("should fail closed to 'unavailable' on a non-2xx response", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ success: false }, 404));
    await expect(fetchBatteryReviewStatus(812, fetchImpl)).resolves.toBe("unavailable");
  });

  it("should fail closed to 'unavailable' and warn when the fetch rejects", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("network down"));

    await expect(fetchBatteryReviewStatus(812, fetchImpl)).resolves.toBe("unavailable");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("battery_review_status_fetch_failed");
  });

  it("should fail closed to 'unavailable' for an unknown review_status", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ result: { battery: { review_status: "approved" } } }),
    );
    await expect(fetchBatteryReviewStatus(812, fetchImpl)).resolves.toBe("unavailable");
  });

  it("should fail closed to 'unavailable' for an empty envelope", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({}));
    await expect(fetchBatteryReviewStatus(812, fetchImpl)).resolves.toBe("unavailable");
  });
});
