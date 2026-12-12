/**
 * EBATT-870 Sprint 1 — the pure `loi@1` renderer.
 *
 * The T1 fixture pins the whole body byte-for-byte against plan §3.7, including the operator
 * amendments: labelled buyer address/phone (amendment 4), `oneLine()` on every interpolation
 * (amendment 3), the end-date bounds (amendment 6) and "1 week" (amendment 7).
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  LETTER_CLAUSE_7,
  LETTER_CLAUSE_7_CONSENT_VERSION,
  LETTER_TEMPLATE_VERSION,
  LETTER_VALIDITY_DAYS,
  defaultOrder,
  hashLetterText,
  letterWaitingCopy,
  oneLine,
  orderEntries,
  renderLetterOfIntent,
  resolveEndDate,
  resolveOrder,
  type LetterAgreementSummary,
  type LetterChoices,
  type LetterContext,
  type LetterWaitingState,
} from "@/lib/quotes/letter-of-intent";
import { TYPICAL_ORDER_OF_DOCUMENTS } from "@/lib/legal/order-of-documents";

const baseContext: LetterContext = {
  quoteId: "q_abc-def-123",
  responseId: "resp-1",
  buyerNameDefault: "Ada Lovelace",
  buyerCompany: "Analytical Engines Ltd",
  buyerEmail: "ada@example.com",
  supplierCompany: "Acme Power",
  projectTitle: "Battery bank replacement",
  deliveryTo: "Manchester",
  quoteReference: "Q-2026-001",
  quoteDate: "2026-11-30",
  letterDate: "2026-12-03",
  currency: "USD",
  goods: [
    { description: "Battery module", quantity: 2, unitPrice: 500, lineTotal: 1000 },
    { description: "Rack", quantity: 1, unitPrice: 250.5, lineTotal: 250.5 },
  ],
  total: 1250.5,
  leadTimeDays: 10,
  incoterm: "DAP",
};

const baseChoices: LetterChoices = {
  endDate: "2027-01-02",
  order: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  signatoryName: "Ada Lovelace",
  signatoryTitle: "Chief Engineer",
  buyerAddress: "12 Main St",
  buyerPhone: "+44 20 0000 0000",
};

function makeContext(overrides: Partial<LetterContext> = {}): LetterContext {
  return { ...baseContext, ...overrides };
}

function makeChoices(overrides: Partial<LetterChoices> = {}): LetterChoices {
  return { ...baseChoices, order: [...baseChoices.order], ...overrides };
}

function clause(body: string, number: number): string {
  return body.split("\n").find((line) => line.startsWith(`${number}. `)) ?? "";
}

function attachmentRanks(body: string): string[] {
  const numbered = body.split("\n").filter((line) => /^\d+\. /.test(line));
  return numbered.slice(-10);
}

function rankLabel(rank: number): string {
  return TYPICAL_ORDER_OF_DOCUMENTS.ranks[rank - 1].label;
}

function expectedBody(): string {
  const attachment = TYPICAL_ORDER_OF_DOCUMENTS.ranks
    .map((rank, index) => `${index + 1}. ${rank.label}`)
    .join("\n");
  return [
    "LETTER OF INTENT",
    "Reference LOI-QABCDEF1 · Date 2026-12-03",
    "",
    "From (Buyer): Ada Lovelace, Chief Engineer, Analytical Engines Ltd, address: 12 Main St, ada@example.com, phone: +44 20 0000 0000",
    "To (Supplier): Acme Power, contact: to be agreed, address: to be agreed",
    "Project: Battery bank replacement · Delivery to: Manchester",
    "",
    "1. Intention. Following the Supplier's quotation Q-2026-001 dated 2026-11-30, the Buyer intends to buy the goods below from the Supplier.",
    "2. Goods and price. 2 × Battery module at USD 500.00 each; 1 × Rack at USD 250.50 each. Total USD 1,250.50. Taxes, duties and delivery: as stated in the quotation.",
    "3. Delivery. Lead time 2 weeks. Delivery term: DAP (named place to be agreed).",
    "4. Order of documents. The Buyer proposes that the purchase order or contract use the order of documents attached to this letter. If the signed purchase order or contract sets a different order, that order applies instead.",
    "5. Next step. The Buyer and the Supplier will work in good faith to agree a purchase order or contract by 2027-01-02. Payment, warranty, inspection, governing law and dispute terms are to be agreed there.",
    "6. Status. The Buyer has selected the Supplier and intends to place an order, subject to agreeing a purchase order or contract. This letter is not a purchase order or a contract of sale and commits neither party to buy or sell. Only clause 7 is binding. The Supplier should not start work or buy materials in reliance on this letter alone.",
    "7. Confidentiality. Each party keeps the other's non-public information confidential and uses it only for this purchase, for two years from this date, except where the law requires disclosure. The Supplier agrees to this clause before this letter is opened to it.",
    "8. Validity. This letter lapses on the date in clause 5 unless both parties extend it in writing. Clause 7 continues after this letter ends.",
    "9. eBatt. eBatt Limited operates the platform that issued this letter. It is not a party to the sale, an agent of either party or a guarantor.",
    "",
    "Authorised for the Buyer by Ada Lovelace, Chief Engineer. The signatory confirms authority to issue this letter. Authorised electronically on 2026-12-03 (UTC).",
    "",
    "Attachment: proposed order of documents",
    `${TYPICAL_ORDER_OF_DOCUMENTS.mandatoryLawNote} ${TYPICAL_ORDER_OF_DOCUMENTS.conflictRule}`,
    attachment,
    "",
    TYPICAL_ORDER_OF_DOCUMENTS.deviationRule,
  ].join("\n");
}

describe("renderLetterOfIntent", () => {
  it("T1 should render the whole loi@1 body byte-exactly", () => {
    expect(renderLetterOfIntent(baseContext, baseChoices)).toBe(expectedBody());
  });

  it("T2 should hash the same text identically and match an independent SHA-256", async () => {
    const body = renderLetterOfIntent(baseContext, baseChoices);
    const first = await hashLetterText(body);
    const second = await hashLetterText(body);
    const independent = createHash("sha256").update(body, "utf8").digest("hex");

    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).toBe(independent);
  });

  it("T3 should change the hash and clause 5 when only the end date changes", async () => {
    const original = await hashLetterText(renderLetterOfIntent(baseContext, baseChoices));
    const changed = renderLetterOfIntent(baseContext, makeChoices({ endDate: "2027-02-01" }));

    expect(clause(changed, 5)).toContain("by 2027-02-01");
    expect(await hashLetterText(changed)).not.toBe(original);
  });

  it("T4 should render the ten ranks in the buyer's chosen order, numbered 1..10", () => {
    const reversed = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
    const body = renderLetterOfIntent(baseContext, makeChoices({ order: reversed }));
    const expected = reversed.map((rank, index) => `${index + 1}. ${rankLabel(rank)}`);

    expect(attachmentRanks(body)).toEqual(expected);
  });

  it("T8 should print to be agreed for an unknown lead time or incoterm, and 1 week for one week", () => {
    expect(clause(renderLetterOfIntent(makeContext({ leadTimeDays: null }), baseChoices), 3)).toContain(
      "Lead time to be agreed",
    );
    expect(clause(renderLetterOfIntent(makeContext({ leadTimeDays: 0 }), baseChoices), 3)).toContain(
      "Lead time to be agreed",
    );
    expect(clause(renderLetterOfIntent(makeContext({ leadTimeDays: 1 }), baseChoices), 3)).toContain(
      "Lead time 1 week.",
    );
    expect(clause(renderLetterOfIntent(makeContext({ leadTimeDays: 8 }), baseChoices), 3)).toContain(
      "Lead time 2 weeks.",
    );
    expect(clause(renderLetterOfIntent(makeContext({ incoterm: null }), baseChoices), 3)).toContain(
      "Delivery term: to be agreed.",
    );
  });

  it("T9 should render the P07 labels in the default order", () => {
    const body = renderLetterOfIntent(baseContext, baseChoices);
    const labels = attachmentRanks(body).map((line) => line.replace(/^\d+\. /, ""));

    expect(labels).toEqual(TYPICAL_ORDER_OF_DOCUMENTS.ranks.map((rank) => rank.label));
  });

  it("T10 should keep exactly nine clauses when a value contains a newline and a fake clause", () => {
    const body = renderLetterOfIntent(
      makeContext({ projectTitle: "X\n10. Payment." }),
      makeChoices({ signatoryName: "Ada\n10. Payment." }),
    );
    const beforeAttachment = body.split("\n\nAttachment: proposed order of documents")[0];
    const numbered = beforeAttachment.split("\n").filter((line) => /^[1-9]\. /.test(line));

    expect(numbered).toHaveLength(9);
    expect(body.split("\n").some((line) => line.startsWith("10. Payment."))).toBe(false);
    expect(body).toContain("Ada 10. Payment.");
    expect(body).toContain("Project: X 10. Payment.");
  });

  it("T11 should label blank buyer address and phone as to be agreed and print given values", () => {
    const blank = renderLetterOfIntent(
      baseContext,
      makeChoices({ buyerAddress: "", buyerPhone: "" }),
    );
    expect(blank).toContain("address: to be agreed, ada@example.com, phone: to be agreed");
    expect(blank).toContain("To (Supplier): Acme Power, contact: to be agreed, address: to be agreed");

    const given = renderLetterOfIntent(baseContext, baseChoices);
    expect(given).toContain("address: 12 Main St");
    expect(given).toContain("phone: +44 20 0000 0000");
  });

  it("T12 should format money deterministically without Intl", () => {
    const whole = renderLetterOfIntent(
      makeContext({
        currency: "USD",
        goods: [{ description: "Module", quantity: 1, unitPrice: 1000, lineTotal: 1000 }],
        total: 1000,
      }),
      baseChoices,
    );
    expect(clause(whole, 2)).toContain("at USD 1,000.00 each. Total USD 1,000.00.");

    const fractional = renderLetterOfIntent(makeContext({ currency: "EUR", total: 1234.5 }), baseChoices);
    expect(clause(fractional, 2)).toContain("Total EUR 1,234.50.");

    const small = renderLetterOfIntent(makeContext({ currency: "USD", total: 0.05 }), baseChoices);
    expect(clause(small, 2)).toContain("Total USD 0.05.");
  });

  it("T13 should cap an interpolated field and an address at their limits", () => {
    const longName = "A".repeat(250);
    const longAddress = "B".repeat(350);
    const body = renderLetterOfIntent(
      baseContext,
      makeChoices({ signatoryName: longName, buyerAddress: longAddress }),
    );

    expect(body).toContain(`From (Buyer): ${"A".repeat(200)},`);
    expect(body).not.toContain("A".repeat(201));
    expect(body).toContain(`address: ${"B".repeat(300)},`);
    expect(body).not.toContain("B".repeat(301));
  });

  it("T14 should render to be agreed for an empty goods list", () => {
    const body = renderLetterOfIntent(makeContext({ goods: [], total: 100 }), baseChoices);

    expect(clause(body, 2)).toContain("2. Goods and price. to be agreed. Total USD 100.00.");
  });
});

describe("resolveOrder", () => {
  it("T5 should return the default for null and refuse anything that is not a permutation of 1..10", () => {
    expect(resolveOrder(null)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(defaultOrder()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(resolveOrder([1, 1, 3, 4, 5, 6, 7, 8, 9, 10])).toBeNull();
    expect(resolveOrder([1, 2, 3, 4, 5, 6, 7, 8, 9])).toBeNull();
    expect(resolveOrder([0, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toBeNull();
    expect(resolveOrder([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])).toBeNull();
    expect(resolveOrder([1, 2, 3, 4, 5, 6, 7, 8, 9, 10.5])).toBeNull();
  });

  it("should copy the caller's array rather than return it", () => {
    const requested = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
    const resolved = resolveOrder(requested);
    expect(resolved).toEqual(requested);
    expect(resolved).not.toBe(requested);
  });
});

describe("resolveEndDate", () => {
  const letterDate = "2026-12-03";

  it("T6 should refuse a date on or before the letter date, a malformed date and an impossible date", () => {
    expect(resolveEndDate(letterDate, letterDate)).toBeNull();
    expect(resolveEndDate(letterDate, "2026-12-02")).toBeNull();
    expect(resolveEndDate(letterDate, "2027-1-1")).toBeNull();
    expect(resolveEndDate(letterDate, "2027-02-30")).toBeNull();
    expect(resolveEndDate(letterDate, "2027-12-04")).toBeNull();
  });

  it("T6 should accept the day after and the inclusive 365-day ceiling", () => {
    expect(resolveEndDate(letterDate, "2026-12-04")).toBe("2026-12-04");
    expect(resolveEndDate(letterDate, "2027-12-03")).toBe("2027-12-03");
  });

  it("T7 should default to the letter date plus 30 days", () => {
    expect(resolveEndDate(letterDate, null)).toBe("2027-01-02");
    expect(LETTER_VALIDITY_DAYS).toBe(30);
  });

  it("should refuse a letter date that is not a real calendar date", () => {
    expect(resolveEndDate("2027-02-30", null)).toBeNull();
  });
});

describe("orderEntries", () => {
  it("should map a default order to the ten P07 entries and renumber by position", () => {
    const entries = orderEntries(defaultOrder());
    expect(entries).toHaveLength(10);
    expect(entries.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(entries[0].label).toBe(TYPICAL_ORDER_OF_DOCUMENTS.ranks[0].label);
  });
});

describe("template version", () => {
  it("should name the settled version", () => {
    expect(LETTER_TEMPLATE_VERSION).toBe("loi@1");
  });
});

describe("clause 7 constant", () => {
  it("should be the exact sentence the rendered body prints as clause 7", () => {
    const body = renderLetterOfIntent(baseContext, baseChoices);
    expect(clause(body, 7)).toBe(`7. Confidentiality. ${LETTER_CLAUSE_7}`);
    expect(LETTER_CLAUSE_7).toContain("two years from this date");
    expect(LETTER_CLAUSE_7_CONSENT_VERSION).toBe("loi-clause7@1");
  });
});

describe("oneLine hidden-character hardening (amendment 13)", () => {
  it("should turn C1 controls into a space and remove bidi and zero-width characters", () => {
    expect(oneLine("A\u200Bb\u202Ec\u0085d\uFEFFe")).toBe("Abc de");
    expect(oneLine("\u2060\u200Ftrim\u202Ame\u2069")).toBe("trimme");
  });

  it("should leave ordinary text byte-for-byte unchanged", async () => {
    const ordinary = "12 Main St, Manchester — O'Brien & Sons (Unit 2)";
    expect(oneLine(ordinary)).toBe(ordinary);
    await expect(
      hashLetterText(renderLetterOfIntent(baseContext, baseChoices)),
    ).resolves.toMatch(/^[0-9a-f]{64}$/);
  });

  it("should strip a hidden character so the body and hash match the same text typed plainly", async () => {
    const ordinary = renderLetterOfIntent(baseContext, baseChoices);
    const corrupted = renderLetterOfIntent(
      baseContext,
      makeChoices({ signatoryName: "Ada \u202ELovelace" }),
    );
    expect(corrupted).toContain("Ada Lovelace");
    expect(corrupted).not.toContain("\u202E");
    expect(await hashLetterText(corrupted)).toBe(await hashLetterText(ordinary));
  });
});

describe("letterWaitingCopy", () => {
  const agreement: LetterAgreementSummary = {
    name: "Sam Supplier",
    title: "Director",
    agreedAt: "2026-12-03T11:05:00.000Z",
  };

  it("should say waiting while pending and emailed only once sent", () => {
    expect(letterWaitingCopy("pending")).toBe("Waiting for the supplier to agree to clause 7.");
    expect(letterWaitingCopy("sent")).toBe("We emailed the supplier.");
  });

  it("should name the retry for a failed send and the support route after the final failure", () => {
    expect(letterWaitingCopy("failed")).toBe(
      "We could not email the supplier yet; we will retry.",
    );
    expect(letterWaitingCopy("failed_final")).toBe(
      "We could not email the supplier. Please contact eBatt support.",
    );
  });

  it("should render the agreement beside the letter for agreed, and the lapsed sentence", () => {
    expect(letterWaitingCopy("agreed", agreement)).toBe(
      "Clause 7 agreed for the Supplier by Sam Supplier, Director, 2026-12-03 11:05 UTC.",
    );
    expect(letterWaitingCopy("agreed")).toBe("Clause 7 agreed for the Supplier.");
    expect(letterWaitingCopy("lapsed")).toBe(
      "This letter has lapsed; the supplier can no longer agree to clause 7.",
    );
  });

  it("should be exhaustive over the six states", () => {
    const states: LetterWaitingState[] = ["pending", "sent", "failed", "failed_final", "lapsed", "agreed"];
    for (const state of states) expect(letterWaitingCopy(state).length).toBeGreaterThan(0);
  });
});
