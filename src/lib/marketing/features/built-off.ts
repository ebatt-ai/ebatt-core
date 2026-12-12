/** COPY §3 "Built, switched off" (docs/features-page/COPY.md:121-135); strings byte for byte, † removed. */
import type { FeatureEntry } from "./types";

export const BUILT_OFF: readonly FeatureEntry[] = [
  {
    id: "engineering-charge", name: "Engineering charge", section: "built-off",
    what: "A site's vendor asks a buyer for a one-off charge before firming a price on a custom system, then credits it against the order or waives it.",
    limit: "Off on every site. The wording still needs a lawyer.",
    limitWhenOn: "On for the sites that asked for it. eBatt handles none of the money.",
    access: "account", action: "none", tryIt: null, gate: { kind: "siteSetting", key: "engineeringCharge" },
    checkedOn: "2026-12-08",
  },
  {
    id: "letter-of-intent", name: "Letter of intent on acceptance", section: "built-off",
    what: "A letter of intent, issued when a buyer accepts a quote.",
    limit: "Off. Waiting on legal text.",
    limitWhenOn: "A letter of intent, not a contract.",
    access: "account", action: "none", tryIt: null, gate: { kind: "env", fn: "isLetterOfIntentEnabled" },
    checkedOn: "2026-12-08",
  },
  {
    id: "statements", name: "Monthly statement of accepted orders", section: "built-off",
    what: "A monthly statement, to a vendor, of the orders accepted on its site.",
    limit: "One switch for the whole service, not one per site.",
    limitWhenOn: "A statement of accepted orders. Not an invoice.",
    access: "role", action: "none", tryIt: null, gate: { kind: "env", fn: "isVendorStatementsEnabled" },
    checkedOn: "2026-12-08",
  },
  {
    id: "reviewed-design", name: "Reviewed design", section: "built-off",
    what: "An engineer reviews a customer's design and signs the review, for a fee.",
    limit: "Off. The terms are still a draft.",
    limitWhenOn: "One engineer signs: eBatt's founder.",
    access: "account", action: "none", tryIt: null, gate: { kind: "env", fn: "getDesignReviewOffer" },
    checkedOn: "2026-12-08",
  },
];
