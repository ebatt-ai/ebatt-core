import { describe, expect, it } from "vitest";
import {
  TYPICAL_ORDER_OF_DOCUMENTS,
  orderOfDocumentsLines,
} from "@/lib/legal/order-of-documents";

/**
 * EBATT-869. The settled order of documents of the Letter of Intent template `loi@1`, the one
 * copy both the guidance page and P04 read. Every literal is pinned here on purpose: importing
 * the expected text from the constant would pin nothing. A copy change edits the constant, this
 * test and the probe together; never edit the words to make this test pass.
 */

const TITLE = "Typical order of documents for an equipment purchase";
const MANDATORY_LAW_NOTE =
  "Laws and codes that are mandatory where the equipment is made, shipped or installed always apply. Nothing in this order overrides them.";
const CONFLICT_RULE =
  "Otherwise, if two documents disagree, the one higher in this list applies.";
const LABELS = [
  "Purchase order changes signed after award (the latest first)",
  "Agreed clarifications and deviations, including the vendor's better guarantees",
  "Purchase order and its schedules: scope, tag list, quantities, price, payment and delivery only",
  "Special conditions of purchase",
  "General terms and conditions",
  "Equipment datasheets and drawings, even when attached to a requisition",
  "Project specifications, even when attached to a requisition",
  "Company standards and codes the Buyer chose",
  "The vendor's technical proposal: accepted technical pages only",
  "The vendor's standard product specifications, only to fill gaps",
] as const;
const DEVIATION_RULE =
  "A deviation or schedule changes the terms on liability, indemnity, warranty or intellectual property only if it names the clause it changes.";
const WARRANTY_RULE =
  "A longer warranty in the deviations must name the warranty clause it changes.";
const LAST_RANK_RULE =
  "A vendor's promise that is in neither the deviations nor the purchase order ranks with the vendor's own documents, at the bottom of this list.";
const NOT_LEGAL_ADVICE =
  "This is general guidance, not legal advice. Companies rank documents differently. The signed contract decides.";

/** Named companies and standard-form families the PRD forbids on the page and in the constant. */
const FORBIDDEN_NAMES = [
  "FIDIC",
  "NEC",
  "JCT",
  "AIA",
  "ConsensusDocs",
  "ICC",
  "Siemens",
  "ABB",
  "Schneider Electric",
  "Eaton",
  "Vertiv",
];

describe("TYPICAL_ORDER_OF_DOCUMENTS (EBATT-869)", () => {
  it("has ten ranks, numbered 1..10 in order", () => {
    const ranks = TYPICAL_ORDER_OF_DOCUMENTS.ranks;
    expect(ranks).toHaveLength(10);
    expect(ranks.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("carries the ten settled rank labels, in order", () => {
    expect(TYPICAL_ORDER_OF_DOCUMENTS.ranks.map((entry) => entry.label)).toEqual([...LABELS]);
  });

  it("pins the title, the mandatory-law note, the conflict rule and every rule", () => {
    expect(TYPICAL_ORDER_OF_DOCUMENTS.title).toBe(TITLE);
    expect(TYPICAL_ORDER_OF_DOCUMENTS.mandatoryLawNote).toBe(MANDATORY_LAW_NOTE);
    expect(TYPICAL_ORDER_OF_DOCUMENTS.conflictRule).toBe(CONFLICT_RULE);
    expect(TYPICAL_ORDER_OF_DOCUMENTS.deviationRule).toBe(DEVIATION_RULE);
    expect(TYPICAL_ORDER_OF_DOCUMENTS.warrantyRule).toBe(WARRANTY_RULE);
    expect(TYPICAL_ORDER_OF_DOCUMENTS.lastRankRule).toBe(LAST_RANK_RULE);
    expect(TYPICAL_ORDER_OF_DOCUMENTS.notLegalAdvice).toBe(NOT_LEGAL_ADVICE);
  });

  it("orderOfDocumentsLines() reproduces the settled order, numbered 1..10", () => {
    expect(orderOfDocumentsLines()).toEqual([...TYPICAL_ORDER_OF_DOCUMENTS.ranks]);
  });

  it("renumbers a reordered list by position, not by its original ranks", () => {
    const reversed = [...TYPICAL_ORDER_OF_DOCUMENTS.ranks].reverse();
    const lines = orderOfDocumentsLines(reversed);
    expect(lines.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(lines.map((entry) => entry.label)).toEqual([...LABELS].reverse());
  });

  it("names no company and no standard form", () => {
    const text = [
      TYPICAL_ORDER_OF_DOCUMENTS.title,
      TYPICAL_ORDER_OF_DOCUMENTS.mandatoryLawNote,
      TYPICAL_ORDER_OF_DOCUMENTS.conflictRule,
      ...TYPICAL_ORDER_OF_DOCUMENTS.ranks.map((entry) => entry.label),
      TYPICAL_ORDER_OF_DOCUMENTS.deviationRule,
      TYPICAL_ORDER_OF_DOCUMENTS.warrantyRule,
      TYPICAL_ORDER_OF_DOCUMENTS.lastRankRule,
      TYPICAL_ORDER_OF_DOCUMENTS.notLegalAdvice,
    ].join(" \n ");
    const forbidden = new RegExp(`\\b(?:${FORBIDDEN_NAMES.join("|")})\\b`, "i");
    expect(text).not.toMatch(forbidden);
  });

  it("does not say 'section 7A' in any user-facing value", () => {
    expect(JSON.stringify(TYPICAL_ORDER_OF_DOCUMENTS)).not.toMatch(/section\s*7A/i);
  });
});
