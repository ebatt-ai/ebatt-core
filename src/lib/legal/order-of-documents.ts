/**
 * The settled order of documents of the Letter of Intent template `loi@1`
 * (PRD 2026-12-03, section 7A; owner decision OD-B7).
 *
 * This is the ONE copy of the list. The public guidance page and the Letter of Intent
 * (P04) both read it. It is a TYPICAL order, never "the standard order", and the page and
 * the letter must keep saying so. No company or standard form is named here.
 */

export interface OrderOfDocumentRank {
  /** Position in the settled typical order: 1–10. */
  readonly rank: number;
  /** The rank's text, exactly as section 7A states it. */
  readonly label: string;
}

export interface TypicalOrderOfDocuments {
  /** The page's only <h1> and the subject of the list. */
  readonly title: string;
  /** The note that mandatory law always applies. */
  readonly mandatoryLawNote: string;
  /** How the list resolves a disagreement between two documents. */
  readonly conflictRule: string;
  /** The ten ranks in the settled order. */
  readonly ranks: readonly OrderOfDocumentRank[];
  /** The rule for a deviation or schedule that changes a term. */
  readonly deviationRule: string;
  /** The warning that a longer warranty must name the warranty clause it changes. */
  readonly warrantyRule: string;
  /** The warning that a promise in neither the deviations nor the purchase order ranks last. */
  readonly lastRankRule: string;
  /** The limits of the page: general guidance, companies differ, the signed contract decides. */
  readonly notLegalAdvice: string;
}

export const TYPICAL_ORDER_OF_DOCUMENTS: TypicalOrderOfDocuments = {
  title: "Typical order of documents for an equipment purchase",
  mandatoryLawNote:
    "Laws and codes that are mandatory where the equipment is made, shipped or installed always apply. Nothing in this order overrides them.",
  conflictRule:
    "Otherwise, if two documents disagree, the one higher in this list applies.",
  ranks: [
    { rank: 1, label: "Purchase order changes signed after award (the latest first)" },
    {
      rank: 2,
      label:
        "Agreed clarifications and deviations, including the vendor's better guarantees",
    },
    {
      rank: 3,
      label:
        "Purchase order and its schedules: scope, tag list, quantities, price, payment and delivery only",
    },
    { rank: 4, label: "Special conditions of purchase" },
    { rank: 5, label: "General terms and conditions" },
    {
      rank: 6,
      label:
        "Equipment datasheets and drawings, even when attached to a requisition",
    },
    {
      rank: 7,
      label:
        "Project specifications, even when attached to a requisition",
    },
    { rank: 8, label: "Company standards and codes the Buyer chose" },
    {
      rank: 9,
      label:
        "The vendor's technical proposal: accepted technical pages only",
    },
    {
      rank: 10,
      label:
        "The vendor's standard product specifications, only to fill gaps",
    },
  ],
  deviationRule:
    "A deviation or schedule changes the terms on liability, indemnity, warranty or intellectual property only if it names the clause it changes.",
  warrantyRule:
    "A longer warranty in the deviations must name the warranty clause it changes.",
  lastRankRule:
    "A vendor's promise that is in neither the deviations nor the purchase order ranks with the vendor's own documents, at the bottom of this list.",
  notLegalAdvice:
    "This is general guidance, not legal advice. Companies rank documents differently. The signed contract decides.",
};

/**
 * The list in reading order, numbered by position. The default is the constant's settled
 * order. Pass a reordered array of the same rank entries to render the buyer's chosen order:
 * numbers always run 1..N in the order given, so a reordered list is never misnumbered.
 */
export function orderOfDocumentsLines(
  order: readonly OrderOfDocumentRank[] = TYPICAL_ORDER_OF_DOCUMENTS.ranks,
): readonly OrderOfDocumentRank[] {
  return order.map((entry, index) => ({ rank: index + 1, label: entry.label }));
}
