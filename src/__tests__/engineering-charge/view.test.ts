/**
 * EBATT-894 sprint 3: the buyer and vendor view mappers (spec §5 tests 1–5). Pure: no D1.
 * The buyer view must carry no private column — the fixture sets every private field to a
 * canary and both the key set and the serialised view are checked.
 */
import { describe, expect, it } from "vitest";
import type { ChargeRowWithSite } from "@/lib/engineering-charge/view";
import {
  toBuyerChargeView, toBuyerHistory, toVendorChargeView, toVendorHistory,
} from "@/lib/engineering-charge/view";
import type { EngineeringChargeEventRow } from "@/lib/engineering-charge/types";

const CANARY_WAIVER = "RA-CANARY-WAIVER";
const CANARY_NOTE = "RA-CANARY-NOTE";
const CANARY_EMAIL = "canary@e2e.invalid";
const CANARY_USER = "RA-CANARY-USER";

function row(overrides: Partial<ChargeRowWithSite> = {}): ChargeRowWithSite {
  return {
    id: "ec-1",
    rfq_id: "rfq-1",
    site_id: "site-1",
    vendor_org_id: "org-vendor",
    buyer_org_id: "org-buyer",
    buyer_user_id: CANARY_USER,
    status: "requested",
    buyer_note: CANARY_NOTE,
    amount_minor: 25_000,
    currency: "EUR",
    vendor_terms: "Firm price within 5 days.",
    waiver_basis: "relationship",
    waiver_note: CANARY_WAIVER,
    accepted_amount_minor: null,
    accepted_currency: null,
    accepted_wording_version: null,
    accepted_at: null,
    buyer_contact_email: CANARY_EMAIL,
    contact_consent_version: null,
    received_amount_minor: null,
    received_currency: null,
    received_at: null,
    delivered_quote_id: null,
    credited_amount_minor: null,
    credited_currency: null,
    closed_note: null,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    vendor_display_name: "RA Vendor",
    ...overrides,
  };
}

function eventRow(overrides: Partial<EngineeringChargeEventRow> = {}): EngineeringChargeEventRow {
  return {
    event: "request",
    actor_side: "buyer",
    actor_user_id: CANARY_USER,
    amount_minor: null,
    currency: null,
    at: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

describe("toBuyerChargeView", () => {
  it("never carries a private field or value", () => {
    const view = toBuyerChargeView(row());
    const keys = Object.keys(view);
    for (const privateKey of [
      "waiverBasis", "waiverNote", "buyerNote", "buyerContactEmail",
      "buyerUserId", "buyerOrgId", "vendorOrgId",
    ]) {
      expect(keys).not.toContain(privateKey);
    }
    const serialised = JSON.stringify(view);
    for (const canary of [CANARY_WAIVER, CANARY_NOTE, CANARY_EMAIL, CANARY_USER]) {
      expect(serialised).not.toContain(canary);
    }
  });

  it("returns exactly the 19 declared keys in declaration order", () => {
    expect(Object.keys(toBuyerChargeView(row()))).toEqual([
      "id", "rfqId", "status", "vendorDisplayName", "amountMinor", "currency", "vendorTerms",
      "acceptedAmountMinor", "acceptedCurrency", "acceptedAt", "receivedAmountMinor",
      "receivedCurrency", "receivedAt", "deliveredQuoteId", "creditedAmountMinor",
      "creditedCurrency", "closedNote", "createdAt", "updatedAt",
    ]);
  });

  it("carries the vendor display name joined on the row", () => {
    expect(toBuyerChargeView(row({ vendor_display_name: "Cell Systems Ltd" })).vendorDisplayName)
      .toBe("Cell Systems Ltd");
  });
});

describe("toVendorChargeView", () => {
  const buyer = { buyerName: "Ada Buyer", buyerCompany: "Buyer Co" };

  it("carries the private fields and the public buyer identity", () => {
    const view = toVendorChargeView(row(), buyer);
    expect(view.buyerNote).toBe(CANARY_NOTE);
    expect(view.waiverBasis).toBe("relationship");
    expect(view.waiverNote).toBe(CANARY_WAIVER);
    expect(view.buyer).toEqual(buyer);
  });

  it("withholds the contact email until the buyer accepted", () => {
    expect(toVendorChargeView(row({ accepted_at: null }), buyer).buyerContactEmail).toBeNull();
    expect(toVendorChargeView(row({ accepted_at: "2026-12-02T09:00:00Z" }), buyer).buyerContactEmail)
      .toBe(CANARY_EMAIL);
  });

  it("carries the charge's site id for the vendor panel's default read", () => {
    expect(toVendorChargeView(row({ site_id: "site-1" }), buyer).siteId).toBe("site-1");
  });
});

describe("history mappers", () => {
  it("gives the buyer exactly event, side, at, amountMinor, currency and no actor id", () => {
    const history = toBuyerHistory([eventRow()]);
    expect(history).toHaveLength(1);
    expect(Object.keys(history[0])).toEqual(["event", "side", "at", "amountMinor", "currency"]);
    expect(history[0].side).toBe("buyer");
    expect(JSON.stringify(history)).not.toContain(CANARY_USER);
  });

  it("adds the actor id only on a vendor-side event", () => {
    const vendorRow = eventRow({ event: "offer", actor_side: "vendor", actor_user_id: "u-vendor" });
    const vendorHistory = toVendorHistory([
      eventRow({ event: "request", actor_side: "buyer", actor_user_id: CANARY_USER }),
      vendorRow,
    ]);
    expect(vendorHistory[0].actorUserId).toBeNull();
    expect(vendorHistory[1].actorUserId).toBe("u-vendor");
    expect(JSON.stringify(toVendorHistory([eventRow()]))).not.toContain(CANARY_USER);
  });
});
