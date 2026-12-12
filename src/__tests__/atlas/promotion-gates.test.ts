/**
 * EBATT-317 Sprint 1 — full decision matrix for evaluatePromotionGates.
 * Deterministic in-memory cases pinning the seven-branch gate order (six reject
 * codes + the fall-through, EBATT-490 added `discharge_rows_missing`) + the two
 * pinned messages (chemistry_unsupported constant, source_balance decision-route
 * string). Non-pinned reviewer messages are asserted on stable `code`, not text.
 */
import { describe, it, expect } from "vitest";
import {
  DISCHARGE_ROWS_MISSING_MESSAGE,
  evaluatePromotionGates,
} from "@/lib/atlas/promotion-gates";
import {
  UNSUPPORTED_CHEMISTRY_MESSAGE,
  type ProductReadiness,
} from "@/lib/atlas/promotion-readiness";

/** All-green readiness baseline (specs complete, chemistry confirmed). */
function readiness(
  overrides: Partial<ProductReadiness> = {},
): ProductReadiness {
  return {
    specs_complete: true,
    missing_fields: [],
    chemistry_status: "confirmed",
    chemistry_mapped: "VRLA",
    discharge_row_count: 3,
    discharge_anchor_480_missing: false,
    ...overrides,
  };
}

/** All-pass gate inputs (approved manufacturer, no existing catalog row). */
function args(
  overrides: Partial<Parameters<typeof evaluatePromotionGates>[0]> = {},
): Parameters<typeof evaluatePromotionGates>[0] {
  return {
    readiness: readiness(),
    existingBatteryId: null,
    overwriteExisting: false,
    manufacturerStage: "approved",
    sourceBalanceSatisfied: 1,
    overrideSourceBalance: false,
    ...overrides,
  };
}

describe("evaluatePromotionGates", () => {
  it("rejects unsupported chemistry with the exact UNSUPPORTED_CHEMISTRY_MESSAGE", () => {
    const result = evaluatePromotionGates(
      args({ readiness: readiness({ chemistry_status: "unsupported", chemistry_mapped: null }) }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.code).toBe("chemistry_unsupported");
    expect(result.message).toBe(UNSUPPORTED_CHEMISTRY_MESSAGE);
  });

  it("rejects unconfirmed chemistry mapping", () => {
    const result = evaluatePromotionGates(
      args({ readiness: readiness({ chemistry_status: "unconfirmed" }) }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.code).toBe("chemistry_unconfirmed");
  });

  it("rejects incomplete specs and names the missing fields", () => {
    const missing = ["cell_count", "height_mm"];
    const result = evaluatePromotionGates(
      args({ readiness: readiness({ specs_complete: false, missing_fields: missing }) }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.code).toBe("specs_incomplete");
    expect(result.missing_fields).toEqual(missing);
    expect(result.message).toContain("cell_count");
  });

  it("rejects an existing catalog row when overwriteExisting is false", () => {
    const result = evaluatePromotionGates(
      args({ existingBatteryId: 42, overwriteExisting: false }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.code).toBe("exists_no_overwrite");
  });

  it("passes the overwrite gate when overwriteExisting is true for the same existing row", () => {
    const result = evaluatePromotionGates(
      args({ existingBatteryId: 42, overwriteExisting: true }),
    );
    expect(result.ok).toBe(true);
  });

  it("rejects source_balance=0 without override (unapproved manufacturer) with the exact decision-route message", () => {
    const result = evaluatePromotionGates(
      args({
        manufacturerStage: "discovered",
        sourceBalanceSatisfied: 0,
        overrideSourceBalance: false,
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.code).toBe("source_balance");
    expect(result.message).toBe(
      "source_balance_satisfied=0 — /query will refuse this manufacturer; pass override to force",
    );
  });

  it("passes source_balance=0 when overrideSourceBalance is true", () => {
    const result = evaluatePromotionGates(
      args({
        manufacturerStage: "discovered",
        sourceBalanceSatisfied: 0,
        overrideSourceBalance: true,
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("skips the source_balance gate for an already-approved manufacturer even when source_balance=0", () => {
    const result = evaluatePromotionGates(
      args({
        manufacturerStage: "approved",
        sourceBalanceSatisfied: 0,
        overrideSourceBalance: false,
      }),
    );
    expect(result.ok).toBe(true);
  });

  it("returns ok with the readiness echoed back when every gate passes", () => {
    const r = readiness();
    const result = evaluatePromotionGates(args({ readiness: r }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.readiness).toBe(r);
  });

  // EBATT-490 — the discharge-rows gate. Cases 3 and 4 pin the check's POSITION
  // (after specs_incomplete, before exists_no_overwrite), which decides the code
  // a product failing two gates at once receives.
  it("rejects zero discharge rows with the exact DISCHARGE_ROWS_MISSING_MESSAGE and no missing_fields", () => {
    const result = evaluatePromotionGates(
      args({ readiness: readiness({ discharge_row_count: 0 }) }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(409);
    expect(result.code).toBe("discharge_rows_missing");
    expect(result.message).toBe(DISCHARGE_ROWS_MISSING_MESSAGE);
    // reject()'s conditional spread OMITS the key — not merely undefined.
    expect("missing_fields" in result).toBe(false);
  });

  it("passes the discharge-rows gate at the boundary of a single row", () => {
    const result = evaluatePromotionGates(
      args({ readiness: readiness({ discharge_row_count: 1 }) }),
    );
    expect(result.ok).toBe(true);
  });

  it("prefers specs_incomplete over discharge_rows_missing (gate precedence)", () => {
    const result = evaluatePromotionGates(
      args({
        readiness: readiness({
          specs_complete: false,
          missing_fields: ["cell_count"],
          discharge_row_count: 0,
        }),
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("specs_incomplete");
  });

  it("prefers discharge_rows_missing over exists_no_overwrite (gate precedence)", () => {
    const result = evaluatePromotionGates(
      args({
        readiness: readiness({ discharge_row_count: 0 }),
        existingBatteryId: 42,
        overwriteExisting: false,
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("discharge_rows_missing");
  });

  it("prefers chemistry_unsupported over specs_incomplete (gate precedence)", () => {
    const result = evaluatePromotionGates(
      args({
        readiness: readiness({
          chemistry_status: "unsupported",
          chemistry_mapped: null,
          specs_complete: false,
          missing_fields: ["cell_count"],
        }),
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("chemistry_unsupported");
  });
});
