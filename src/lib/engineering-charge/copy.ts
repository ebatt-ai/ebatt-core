/**
 * Every user-facing engineering-charge string (EBATT-894; plan §9), as drafted on 2026-12-05.
 * NOT yet approved by the owner: his approval is a condition of switching a site on (plan §10).
 * The buyer's acceptance stores ENGINEERING_CHARGE_WORDING_VERSION (R10): change
 * S-6, S-7, S-9, S-10 or S-21 and the version changes too. S-7, S-9 and S-20 need a lawyer's
 * reading before any site is switched on (plan §12 Q4). Names come from tenants.display_name (R4).
 */
import type { WaiverBasis } from "./types";

export const ENGINEERING_CHARGE_WORDING_VERSION = "ec-wording@1";
/** S-9 is part of the versioned wording; stored as contact_consent_version at acceptance. */
export const CONTACT_CONSENT_VERSION = ENGINEERING_CHARGE_WORDING_VERSION;
/** S-22: the credit line's description on the firm quote (NR_S4 writes and checks it). */
export const CREDIT_LINE_DESCRIPTION = "Engineering charge credit";

/** Minor units → display text with the stored ISO code. Every PRICE_CURRENCIES code has 2 decimals. */
export function formatChargeAmount(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(amountMinor / 100);
}

type Name = string;

/** Buyer panel, S-1 … S-23 (S-22 is CREDIT_LINE_DESCRIPTION). */
export const BUYER_COPY = Object.freeze({
  heading: (n: Name): string => `Firm price from ${n}`, // S-1
  intro: (n: Name): string =>
    `${n} can prepare a detailed preliminary design and a fixed, firm price for a customised system. It may charge a one-off engineering fee for that design work, or waive it.`, // S-2
  askButton: (n: Name): string => `Ask ${n} for a firm price`, // S-3
  noteLabel: (n: Name): string => `Anything ${n} should know (optional)`, // S-4
  requested: (n: Name, date: string): string =>
    `You asked on ${date}. ${n} will tell you its engineering charge, or that it is waived, before it starts.`, // S-5
  offered: (n: Name, amount: string): string => `${n}'s engineering charge for this design: ${amount}`, // S-6
  nonRefundable: (n: Name): string =>
    `${n} states that this charge is non-refundable. The charge is ${n}'s: ${n} sets it, invoices you and collects it. eBatt Limited takes no share of it and processes no payment for it.`, // S-7
  terms: (n: Name, terms: string): string => `Terms from ${n}: ${terms}`, // S-8
  consent: (n: Name): string =>
    `Share my name, company and email address with ${n} so that it can invoice me.`, // S-9
  acceptButton: (amount: string): string => `Accept the ${amount} charge`, // S-10
  declineButton: "Decline", // S-11
  withdrawButton: "Withdraw request", // S-11a
  accepted: (n: Name, amount: string, date: string): string =>
    `You accepted a charge of ${amount} on ${date}. ${n} will invoice you; eBatt takes no payment.`, // S-12
  waived: (n: Name): string => `${n} has waived its engineering charge for this request.`, // S-13
  received: (n: Name, date: string): string =>
    `${n} recorded that it received your payment on ${date}.`, // S-14
  delivered: (n: Name, date: string): string => `${n} issued its firm quote on ${date}.`, // S-15
  deliveredLink: "View the quote", // S-15
  vendorClosed: (n: Name, date: string, note: string): string =>
    `${n} closed this request on ${date}. Its note: ${note}`, // S-16
  declined: (date: string): string => `You declined this charge on ${date}.`, // S-17
  withdrawn: (date: string): string => `You withdrew this request on ${date}.`, // S-18
  chargeChanged: (n: Name): string =>
    `${n} has changed its charge. Check the new amount before you accept.`, // S-19, X-4
  disputes: (n: Name): string =>
    `If ${n} does not deliver, take it up with ${n}. eBatt records what each side did here and does not decide disputes.`, // S-20
  creditPromise: (n: Name, amount: string): string =>
    `If you go on to order from ${n} on the firm quote this charge pays for, the ${amount} you paid is credited against that order, as its own line on the quote. A charge you do not pay is not credited.`, // S-21
  creditApplied: (n: Name, amount: string): string =>
    `The ${amount} you paid is credited on this quote. ${n} invoices the order net of it.`, // S-23
});

/** Vendor panel and defaults page, V-1 … V-16. */
export const VENDOR_COPY = Object.freeze({
  heading: "Engineering charge", // V-1
  requested: (buyerName: string, date: string): string =>
    `${buyerName} asked for a firm price on ${date}.`, // V-2 (the buyer's note follows when set)
  chargeLabel: "Charge", // V-3
  currencyLabel: "Currency", // V-3
  termsLabel:
    "Terms shown to the buyer (optional), for example whether the charge is credited against an order", // V-4
  sendButton: "Send the charge to the buyer", // V-5
  waiveButton: "Waive the charge", // V-6
  waiverBasisLabel: "Why (private: never shown to the buyer)", // V-7
  waiverNoteLabel: "Private note (optional)", // V-8
  accepted: (amount: string, date: string, email: string): string =>
    `The buyer accepted ${amount} on ${date}. Invoice them at ${email}.`, // V-9
  receivedButton: "Record payment received", // V-10
  deliverLabel: "Link the firm quote you issued", // V-11
  deliverButton: "Mark delivered", // V-11
  closeLabel: "Close without a firm quote", // V-12
  closeNoteLabel: "Note to the buyer", // V-12
  noShare:
    "eBatt takes no share of this charge and processes no payment for it. You invoice the buyer directly.", // V-13
  defaultsHeading: (n: Name): string => `Default engineering charge for ${n}`, // V-14
  defaultsHelp:
    "Fills in the charge on each new request. You can change it every time, and nothing is charged automatically.", // V-15
  creditNotice: (amount: string): string =>
    `Every quote you create for this request from now on carries a credit line of minus ${amount}. You invoice the order net of it.`, // V-16
});

/** V-7's options, in the owner's order. */
export const WAIVER_BASIS_LABELS: Readonly<Record<WaiverBasis, string>> = Object.freeze({
  relationship: "Relationship with the customer",
  project_size: "Size of the project",
  design_complexity: "Complexity of the design",
  design_effort: "Design effort required",
  other: "Other",
});

/** X-1 … X-7. X-4 is BUYER_COPY.chargeChanged (S-19). */
export const CHARGE_ERRORS = Object.freeze({
  notFound: "Not found", // X-1
  role: "Your role cannot change this request", // X-2
  state: "This request cannot change that way now", // X-3
  body: "Invalid request body", // X-5
  creditMissing:
    "The firm quote must carry the engineering charge credit line before you mark it delivered.", // X-6
  creditCurrency: (currency: string): string =>
    `This quote's currency differs from the charge you received, so the credit cannot be applied. Quote in ${currency}.`, // X-7
});
