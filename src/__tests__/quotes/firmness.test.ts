/**
 * EBATT-664 (MT_P1A_S3R) Sprint 3: the firmness rule (02 I13).
 *
 * Pure cases with an injected `now`: a quote is firm only when tax is resolved, every line is
 * confirmed, no line failed an engine check and `valid_until` has not passed. Each failing cause
 * contributes exactly one stable token, in the documented order.
 *
 * Proves: the firm/indicative boundary, each single cause, duplicate collapse, the fixed reason
 * order and the inclusive end-of-day `valid_until` boundary.
 * Does NOT prove: persistence or routing (Sprints 4–7).
 */
import { describe, expect, it } from "vitest";
import { computeFirmness, type FirmnessInput } from "@/lib/quotes/firmness";
import type { EngineCheck, QuoteLine } from "@/lib/quotes/quote-types";

type Line = Pick<QuoteLine, "confirmation" | "engineCheck">;

const confirmed: Line = { confirmation: "confirmed", engineCheck: null };

function line(
  confirmation: QuoteLine["confirmation"] = "confirmed",
  engineCheck: EngineCheck | null = null,
): Line {
  return { confirmation, engineCheck };
}

const now = new Date("2026-11-01T00:00:00Z");

function input(over: Partial<FirmnessInput> = {}): FirmnessInput {
  return {
    lines: [confirmed, confirmed],
    validUntil: "2026-12-31",
    taxResolved: true,
    now,
    ...over,
  };
}

describe("computeFirmness", () => {
  it("is firm only when every cause is clear", () => {
    expect(computeFirmness(input())).toEqual({ firmness: "firm", reasons: [] });
  });

  it("adds exactly its own token for each single cause", () => {
    expect(computeFirmness(input({ lines: [confirmed, line("indicative")] }))).toEqual({
      firmness: "indicative",
      reasons: ["line_unconfirmed"],
    });
    expect(computeFirmness(input({ lines: [confirmed, line("confirmed", "fail")] }))).toEqual({
      firmness: "indicative",
      reasons: ["engine_check_failed"],
    });
    expect(computeFirmness(input({ validUntil: null }))).toEqual({
      firmness: "indicative",
      reasons: ["valid_until_missing"],
    });
    expect(computeFirmness(input({ validUntil: "2026-10-31" }))).toEqual({
      firmness: "indicative",
      reasons: ["valid_until_passed"],
    });
    expect(computeFirmness(input({ taxResolved: false }))).toEqual({
      firmness: "indicative",
      reasons: ["tax_unresolved"],
    });
  });

  it("keeps a quote firm when an engine check only warns", () => {
    expect(computeFirmness(input({ lines: [line("confirmed", "warn")] }))).toEqual({
      firmness: "firm",
      reasons: [],
    });
    expect(computeFirmness(input({ lines: [line("confirmed", "pass")] }))).toEqual({
      firmness: "firm",
      reasons: [],
    });
  });

  it("returns duplicates of one cause once", () => {
    expect(
      computeFirmness(
        input({ lines: [line("indicative"), line("indicative"), line("confirmed", "fail"), line("confirmed", "fail")] }),
      ),
    ).toEqual({
      firmness: "indicative",
      reasons: ["line_unconfirmed", "engine_check_failed"],
    });
  });

  it("returns every cause in the documented order", () => {
    expect(
      computeFirmness(
        input({
          lines: [line("indicative", "fail")],
          validUntil: null,
          taxResolved: false,
        }),
      ),
    ).toEqual({
      firmness: "indicative",
      reasons: [
        "tax_unresolved",
        "line_unconfirmed",
        "engine_check_failed",
        "valid_until_missing",
      ],
    });
  });

  it("treats valid_until as inclusive of its whole UTC day", () => {
    const boundary = { validUntil: "2026-11-07", lines: [confirmed], taxResolved: true };
    expect(computeFirmness({ ...boundary, now: new Date("2026-11-07T23:59:59.998Z") })).toEqual({
      firmness: "firm",
      reasons: [],
    });
    expect(computeFirmness({ ...boundary, now: new Date("2026-11-07T23:59:59.999Z") })).toEqual({
      firmness: "indicative",
      reasons: ["valid_until_passed"],
    });
  });
});
