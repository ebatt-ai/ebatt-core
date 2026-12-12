/** COPY §3 "Not built" (docs/features-page/COPY.md:144-155); strings byte for byte, † removed. */
import type { FeatureEntry } from "./types";

export const NOT_BUILT: readonly FeatureEntry[] = [
  {
    id: "own-cabinets", name: "A vendor's own cabinet ranges", section: "not-built",
    what: "Load a cabinet range as data.",
    limit: "A new cabinet size is a code change.",
    access: "none", action: "ask", tryIt: null, gate: { kind: "manual", state: "not-built" },
    checkedOn: "2026-12-08",
  },
  {
    id: "above-48v", name: "Rectifiers above 48 V, meters and MCCBs", section: "not-built",
    what: "Lay out a 110 V or 220 V charger with its metering and protection.",
    limit: "The sizing calculator handles 110 V. The layout tool cannot.",
    access: "none", action: "ask", tryIt: null, gate: { kind: "manual", state: "not-built" },
    checkedOn: "2026-12-08",
  },
  {
    id: "price-list-quotes", name: "Quotes priced from a price list", section: "not-built",
    what: "Price a parts list from stored prices.",
    limit: "Staff type each price.",
    access: "none", action: "ask", tryIt: null, gate: { kind: "manual", state: "not-built" },
    checkedOn: "2026-12-08",
  },
  {
    id: "territory-rules", name: "Brand and territory rules", section: "not-built",
    what: "Hold a supplier to the brands and territories it is authorised for.",
    limit: "A territory can be recorded against an offer. Nothing enforces it.",
    access: "none", action: "ask", tryIt: null, gate: { kind: "manual", state: "not-built" },
    checkedOn: "2026-12-08",
  },
  {
    id: "second-supplier", name: "A second supplier on one request", section: "not-built",
    what: "Let a vendor invite another supplier into a request.",
    limit: "A request goes to one supplier.",
    access: "none", action: "ask", tryIt: null, gate: { kind: "manual", state: "not-built" },
    checkedOn: "2026-12-08",
  },
  {
    id: "multi-site-login", name: "One login across several sites", section: "not-built",
    what: "One account for staff who work on more than one regional site.",
    limit: "Each site has its own login.",
    access: "none", action: "ask", tryIt: null, gate: { kind: "manual", state: "not-built" },
    checkedOn: "2026-12-08",
  },
  {
    id: "erp-links", name: "ERP, CRM and stock links", section: "not-built",
    what: "Pass accepted orders and stock levels to and from your own systems.",
    limit: "Nothing is linked.",
    access: "none", action: "ask", tryIt: null, gate: { kind: "manual", state: "not-built" },
    checkedOn: "2026-12-08",
  },
  {
    id: "nicd-ieee1115", name: "Nickel-cadmium sizing to IEEE 1115", section: "not-built",
    what: "Size NiCd to its own standard.",
    limit: "NiCd runs on a generic table.",
    access: "none", action: "ask", tryIt: null, gate: { kind: "manual", state: "not-built" },
    checkedOn: "2026-12-08",
  },
];
