/**
 * The firmness rule (02 I13; EBATT-664 Sprint 3, ADR-048).
 *
 * A quote is `firm` only when its tax is resolved, every line is confirmed, no line failed an
 * engine check and `valid_until` has not passed. Each failing cause contributes its stable token
 * once, in the fixed order below, so a reason list can be compared and rendered without drift.
 */
import type { Firmness, FirmnessReason, QuoteLine } from "./quote-types";

export interface FirmnessInput {
  lines: Pick<QuoteLine, "confirmation" | "engineCheck">[];
  validUntil: string | null;
  taxResolved: boolean;
  now?: Date;
}

export function computeFirmness(
  input: FirmnessInput,
): { firmness: Firmness; reasons: FirmnessReason[] } {
  const reasons: FirmnessReason[] = [];
  if (!input.taxResolved) reasons.push("tax_unresolved");
  if (input.lines.some((line) => line.confirmation !== "confirmed")) {
    reasons.push("line_unconfirmed");
  }
  if (input.lines.some((line) => line.engineCheck === "fail")) {
    reasons.push("engine_check_failed");
  }
  if (input.validUntil === null) {
    reasons.push("valid_until_missing");
  } else {
    const at = input.now ?? new Date();
    // valid_until is inclusive of its whole UTC day.
    if (Date.parse(`${input.validUntil}T23:59:59.999Z`) <= at.getTime()) {
      reasons.push("valid_until_passed");
    }
  }
  return { firmness: reasons.length === 0 ? "firm" : "indicative", reasons };
}
