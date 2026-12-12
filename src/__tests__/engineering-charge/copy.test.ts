/**
 * EBATT-894 Sprint 2: the drafted engineering-charge wording and the amount formatter. The
 * strings below are the programme plan's drafted text (plan §9); the owner has NOT approved them.
 * Every expectation is transcribed from the same SPEC §5 source, not retyped to taste.
 */
import { describe, expect, it } from "vitest";
import {
  BUYER_COPY,
  CHARGE_ERRORS,
  CONTACT_CONSENT_VERSION,
  CREDIT_LINE_DESCRIPTION,
  ENGINEERING_CHARGE_WORDING_VERSION,
  VENDOR_COPY,
  WAIVER_BASIS_LABELS,
  formatChargeAmount,
} from "@/lib/engineering-charge/copy";
import { PRICE_CURRENCIES } from "@/lib/quotes/response-schemas";
import { WAIVER_BASES } from "@/lib/engineering-charge/types";

const N = "RA Vendor";
const AMOUNT = "A$1,234.56";
const DATE = "5 Dec 2026";
const NOTE = "RA note";
const EMAIL = "ra@e2e.invalid";
const BUYER_NAME = "RA Buyer";
const TERMS = "RA terms";
const CURRENCY = "AUD";

const SUPPLIED_VALUES = [N, AMOUNT, DATE, NOTE, EMAIL, BUYER_NAME, TERMS, CURRENCY];

const rendered: Record<string, string> = {
  "S-1 heading": BUYER_COPY.heading(N),
  "S-2 intro": BUYER_COPY.intro(N),
  "S-3 askButton": BUYER_COPY.askButton(N),
  "S-4 noteLabel": BUYER_COPY.noteLabel(N),
  "S-5 requested": BUYER_COPY.requested(N, DATE),
  "S-6 offered": BUYER_COPY.offered(N, AMOUNT),
  "S-7 nonRefundable": BUYER_COPY.nonRefundable(N),
  "S-8 terms": BUYER_COPY.terms(N, TERMS),
  "S-9 consent": BUYER_COPY.consent(N),
  "S-10 acceptButton": BUYER_COPY.acceptButton(AMOUNT),
  "S-11 declineButton": BUYER_COPY.declineButton,
  "S-11a withdrawButton": BUYER_COPY.withdrawButton,
  "S-12 accepted": BUYER_COPY.accepted(N, AMOUNT, DATE),
  "S-13 waived": BUYER_COPY.waived(N),
  "S-14 received": BUYER_COPY.received(N, DATE),
  "S-15 delivered": BUYER_COPY.delivered(N, DATE),
  "S-15 deliveredLink": BUYER_COPY.deliveredLink,
  "S-16 vendorClosed": BUYER_COPY.vendorClosed(N, DATE, NOTE),
  "S-17 declined": BUYER_COPY.declined(DATE),
  "S-18 withdrawn": BUYER_COPY.withdrawn(DATE),
  "S-19 chargeChanged": BUYER_COPY.chargeChanged(N),
  "S-20 disputes": BUYER_COPY.disputes(N),
  "S-21 creditPromise": BUYER_COPY.creditPromise(N, AMOUNT),
  "S-23 creditApplied": BUYER_COPY.creditApplied(N, AMOUNT),
  "V-1 heading": VENDOR_COPY.heading,
  "V-2 requested": VENDOR_COPY.requested(BUYER_NAME, DATE),
  "V-3 chargeLabel": VENDOR_COPY.chargeLabel,
  "V-3 currencyLabel": VENDOR_COPY.currencyLabel,
  "V-4 termsLabel": VENDOR_COPY.termsLabel,
  "V-5 sendButton": VENDOR_COPY.sendButton,
  "V-6 waiveButton": VENDOR_COPY.waiveButton,
  "V-7 waiverBasisLabel": VENDOR_COPY.waiverBasisLabel,
  "V-8 waiverNoteLabel": VENDOR_COPY.waiverNoteLabel,
  "V-9 accepted": VENDOR_COPY.accepted(AMOUNT, DATE, EMAIL),
  "V-10 receivedButton": VENDOR_COPY.receivedButton,
  "V-11 deliverLabel": VENDOR_COPY.deliverLabel,
  "V-11 deliverButton": VENDOR_COPY.deliverButton,
  "V-12 closeLabel": VENDOR_COPY.closeLabel,
  "V-12 closeNoteLabel": VENDOR_COPY.closeNoteLabel,
  "V-13 noShare": VENDOR_COPY.noShare,
  "V-14 defaultsHeading": VENDOR_COPY.defaultsHeading(N),
  "V-15 defaultsHelp": VENDOR_COPY.defaultsHelp,
  "V-16 creditNotice": VENDOR_COPY.creditNotice(AMOUNT),
  "X-1 notFound": CHARGE_ERRORS.notFound,
  "X-2 role": CHARGE_ERRORS.role,
  "X-3 state": CHARGE_ERRORS.state,
  "X-5 body": CHARGE_ERRORS.body,
  "X-6 creditMissing": CHARGE_ERRORS.creditMissing,
  "X-7 creditCurrency": CHARGE_ERRORS.creditCurrency(CURRENCY),
};

const expected: Record<string, string> = {
  "S-1 heading": "Firm price from RA Vendor",
  "S-2 intro":
    "RA Vendor can prepare a detailed preliminary design and a fixed, firm price for a customised system. It may charge a one-off engineering fee for that design work, or waive it.",
  "S-3 askButton": "Ask RA Vendor for a firm price",
  "S-4 noteLabel": "Anything RA Vendor should know (optional)",
  "S-5 requested":
    "You asked on 5 Dec 2026. RA Vendor will tell you its engineering charge, or that it is waived, before it starts.",
  "S-6 offered": "RA Vendor's engineering charge for this design: A$1,234.56",
  "S-7 nonRefundable":
    "RA Vendor states that this charge is non-refundable. The charge is RA Vendor's: RA Vendor sets it, invoices you and collects it. eBatt Limited takes no share of it and processes no payment for it.",
  "S-8 terms": "Terms from RA Vendor: RA terms",
  "S-9 consent":
    "Share my name, company and email address with RA Vendor so that it can invoice me.",
  "S-10 acceptButton": "Accept the A$1,234.56 charge",
  "S-11 declineButton": "Decline",
  "S-11a withdrawButton": "Withdraw request",
  "S-12 accepted":
    "You accepted a charge of A$1,234.56 on 5 Dec 2026. RA Vendor will invoice you; eBatt takes no payment.",
  "S-13 waived": "RA Vendor has waived its engineering charge for this request.",
  "S-14 received": "RA Vendor recorded that it received your payment on 5 Dec 2026.",
  "S-15 delivered": "RA Vendor issued its firm quote on 5 Dec 2026.",
  "S-15 deliveredLink": "View the quote",
  "S-16 vendorClosed": "RA Vendor closed this request on 5 Dec 2026. Its note: RA note",
  "S-17 declined": "You declined this charge on 5 Dec 2026.",
  "S-18 withdrawn": "You withdrew this request on 5 Dec 2026.",
  "S-19 chargeChanged":
    "RA Vendor has changed its charge. Check the new amount before you accept.",
  "S-20 disputes":
    "If RA Vendor does not deliver, take it up with RA Vendor. eBatt records what each side did here and does not decide disputes.",
  "S-21 creditPromise":
    "If you go on to order from RA Vendor on the firm quote this charge pays for, the A$1,234.56 you paid is credited against that order, as its own line on the quote. A charge you do not pay is not credited.",
  "S-23 creditApplied":
    "The A$1,234.56 you paid is credited on this quote. RA Vendor invoices the order net of it.",
  "V-1 heading": "Engineering charge",
  "V-2 requested": "RA Buyer asked for a firm price on 5 Dec 2026.",
  "V-3 chargeLabel": "Charge",
  "V-3 currencyLabel": "Currency",
  "V-4 termsLabel":
    "Terms shown to the buyer (optional), for example whether the charge is credited against an order",
  "V-5 sendButton": "Send the charge to the buyer",
  "V-6 waiveButton": "Waive the charge",
  "V-7 waiverBasisLabel": "Why (private: never shown to the buyer)",
  "V-8 waiverNoteLabel": "Private note (optional)",
  "V-9 accepted": "The buyer accepted A$1,234.56 on 5 Dec 2026. Invoice them at ra@e2e.invalid.",
  "V-10 receivedButton": "Record payment received",
  "V-11 deliverLabel": "Link the firm quote you issued",
  "V-11 deliverButton": "Mark delivered",
  "V-12 closeLabel": "Close without a firm quote",
  "V-12 closeNoteLabel": "Note to the buyer",
  "V-13 noShare":
    "eBatt takes no share of this charge and processes no payment for it. You invoice the buyer directly.",
  "V-14 defaultsHeading": "Default engineering charge for RA Vendor",
  "V-15 defaultsHelp":
    "Fills in the charge on each new request. You can change it every time, and nothing is charged automatically.",
  "V-16 creditNotice":
    "Every quote you create for this request from now on carries a credit line of minus A$1,234.56. You invoice the order net of it.",
  "X-1 notFound": "Not found",
  "X-2 role": "Your role cannot change this request",
  "X-3 state": "This request cannot change that way now",
  "X-5 body": "Invalid request body",
  "X-6 creditMissing":
    "The firm quote must carry the engineering charge credit line before you mark it delivered.",
  "X-7 creditCurrency":
    "This quote's currency differs from the charge you received, so the credit cannot be applied. Quote in AUD.",
};

const renderedStrings = Object.values(rendered);

describe("engineering-charge copy (EBATT-894)", () => {
  it("6: every S/V/X string renders its drafted literal", () => {
    expect(rendered).toEqual(expected);
    expect(Object.keys(rendered)).toHaveLength(49);
  });

  it("7: the wording version and the credit line description are pinned", () => {
    expect(ENGINEERING_CHARGE_WORDING_VERSION).toBe("ec-wording@1");
    expect(CONTACT_CONSENT_VERSION).toBe(ENGINEERING_CHARGE_WORDING_VERSION);
    expect(CREDIT_LINE_DESCRIPTION).toBe("Engineering charge credit");
  });

  it("8: no rendered string names the tenant or carries an unsupplied digit", () => {
    for (const value of renderedStrings) {
      expect(value).not.toMatch(/\bkereru\b/i);
      let residual = value;
      for (const supplied of SUPPLIED_VALUES) residual = residual.split(supplied).join("");
      expect(residual, value).not.toMatch(/\d/);
    }
  });

  it("9: no rendered string makes a commercial or verification claim", () => {
    for (const value of renderedStrings) {
      expect(value).not.toMatch(/verif|commission|percent|%|\brate\b/i);
    }
  });

  it("10: the amount formatter renders two decimals for every price currency", () => {
    expect(formatChargeAmount(123456, "AUD")).toContain("1,234.56");
    for (const currency of PRICE_CURRENCIES) {
      expect(formatChargeAmount(123456, currency)).toContain("1,234.56");
    }
  });

  it("11: the waiver basis labels cover every basis in order", () => {
    expect(Object.keys(WAIVER_BASIS_LABELS)).toEqual([...WAIVER_BASES]);
  });
});
