// EBATT-593 Sprint 1: the three response helpers Sprint 6's equipment path uses.
// EBATT-588 Sprint 3: settleRestoreOneShot, the EBATT-296 one-shot decision table (S1–S7).
import { describe, expect, it } from "vitest";

import {
  SIGN_IN_CTA,
  accessFailure,
  formatRuPruneSummary,
  issueEnvelopeMessage,
  settleRestoreOneShot,
  type GenerationRunKind,
} from "../generate-paths/generate-context";

const quota429 = (limit?: string): Response =>
  new Response(null, { status: 429, headers: limit ? { "X-Anon-Quota-Limit": limit } : {} });

describe("accessFailure", () => {
  it("should return the sign-in copy and CTA on a 401", () => {
    expect(accessFailure(new Response(null, { status: 401 }), "layouts")).toEqual({
      message: "Sign in to generate a layout.",
      cta: SIGN_IN_CTA,
    });
  });

  it("should name the limit and the noun on an anon-quota 429", () => {
    // Byte-equal to the inline copy in useLayoutGeneration.ts runRackPlacement.
    expect(accessFailure(quota429("3"), "layouts")).toEqual({
      message: "You have used your 3 free layouts. Sign in to continue.",
      cta: SIGN_IN_CTA,
    });
    expect(accessFailure(quota429("3"), "rack elevations")?.message).toBe(
      "You have used your 3 free rack elevations. Sign in to continue.",
    );
  });

  it("should return null for a 429 without the quota header, a 200 and a 500", () => {
    expect(accessFailure(quota429(), "layouts")).toBeNull();
    expect(accessFailure(new Response(null, { status: 200 }), "layouts")).toBeNull();
    expect(accessFailure(new Response(null, { status: 500 }), "layouts")).toBeNull();
  });
});

describe("formatRuPruneSummary", () => {
  it("should list prune reasons in canonical order, not insertion order", () => {
    expect(formatRuPruneSummary({ evaluated: 3, feasible: 0, pruned: { heat: 1, ru_overflow: 2 } })).toBe(
      "0 feasible of 3 layouts (ru_overflow ×2, heat ×1)",
    );
  });

  it("should omit the parenthesis when nothing was pruned", () => {
    expect(formatRuPruneSummary({ evaluated: 3, feasible: 3, pruned: {} })).toBe("3 feasible of 3 layouts");
  });
});

describe("issueEnvelopeMessage", () => {
  it("should name every row with a plural verb for several ids", () => {
    expect(issueEnvelopeMessage({ code: "unknown_component", componentIds: ["a", "b"] })).toBe(
      "Catalogue rows a, b are not in this tenant's catalogue.",
    );
  });

  it("should name the single id for component_incomplete and wrong_component_class", () => {
    expect(issueEnvelopeMessage({ code: "component_incomplete", componentIds: ["psu-1"] })).toBe(
      "Catalogue row psu-1 is missing data the rack engine needs (u_height, module_slots, power_w or efficiency_pct).",
    );
    expect(issueEnvelopeMessage({ code: "wrong_component_class", componentIds: ["sub-2"] })).toBe(
      "Catalogue row sub-2 is used in the wrong role.",
    );
  });

  it("should return null for undefined, a Zod issues body and an unknown code", () => {
    expect(issueEnvelopeMessage(undefined)).toBeNull();
    expect(issueEnvelopeMessage({ issues: [{ path: ["demand"], message: "Required" }] })).toBeNull();
    expect(issueEnvelopeMessage({ code: "not_a_code", componentIds: ["a"] })).toBeNull();
  });

  it("should return null for an inherited key such as toString", () => {
    expect(issueEnvelopeMessage({ code: "toString", componentIds: ["x"] })).toBeNull();
  });

  it("should return null for an empty or non-string id list", () => {
    expect(issueEnvelopeMessage({ code: "unknown_component", componentIds: [] })).toBeNull();
    expect(issueEnvelopeMessage({ code: "unknown_component", componentIds: [1, 2] })).toBeNull();
  });
});

interface OneShotRow {
  kind: GenerationRunKind;
  restoring: boolean;
  persisted: number | null | undefined;
  armedBefore: boolean;
}

function settle(row: OneShotRow): { consumed: boolean; armed: boolean } {
  const restoreConsumedRef = { current: false };
  const lateRestoreArmedRef = { current: row.armedBefore };
  settleRestoreOneShot(row.kind, {
    restoreConsumedRef,
    persistedIndexRef: { current: row.persisted },
    restoringRef: { current: row.restoring },
    lateRestoreArmedRef,
  });
  return { consumed: restoreConsumedRef.current, armed: lateRestoreArmedRef.current };
}

describe("settleRestoreOneShot (EBATT-588 Sprint 3)", () => {
  it("S1: should consume on a manual commit whose saved index is known", () => {
    expect(settle({ kind: "manual", restoring: false, persisted: 2, armedBefore: false }))
      .toEqual({ consumed: true, armed: false });
  });
  it("S2: should consume and disarm on a manual commit whose saved index is known to be null", () => {
    expect(settle({ kind: "manual", restoring: false, persisted: null, armedBefore: true }))
      .toEqual({ consumed: true, armed: false });
  });
  it("S3: should arm, not consume, on a manual commit made while the saved index is unknown", () => {
    expect(settle({ kind: "manual", restoring: false, persisted: undefined, armedBefore: false }))
      .toEqual({ consumed: false, armed: true });
  });
  it("S4: should neither consume nor arm on the reopen redraw while the index is unknown", () => {
    expect(settle({ kind: "manual", restoring: true, persisted: undefined, armedBefore: false }))
      .toEqual({ consumed: false, armed: false });
  });
  it("S5: should not consume on the reopen redraw (the Sprint 1 rule)", () => {
    expect(settle({ kind: "manual", restoring: true, persisted: 2, armedBefore: false }))
      .toEqual({ consumed: false, armed: false });
  });
  it("S6: should disarm without consuming on an auto commit", () => {
    expect(settle({ kind: "auto", restoring: false, persisted: 2, armedBefore: true }))
      .toEqual({ consumed: false, armed: false });
  });
  it("S7: should consume without throwing when the context carries no armed ref", () => {
    const restoreConsumedRef = { current: false };
    expect(() => settleRestoreOneShot("manual", {
      restoreConsumedRef,
      persistedIndexRef: { current: 2 },
    })).not.toThrow();
    expect(restoreConsumedRef.current).toBe(true);
  });
});
