/** COPY §3 "Run a branded site" (docs/features-page/COPY.md:106-112); strings byte for byte, † removed. */
import type { FeatureEntry } from "./types";

export const SITE: readonly FeatureEntry[] = [
  {
    id: "branded-site", name: "Your brand on the site", section: "site",
    what: "Your logo, colour, site title, home page, footer and page titles, on your own web address.",
    limit: "We host it. Your catalogue and staff accounts are loaded before it opens.",
    access: "none", action: "demo", tryIt: null, gate: { kind: "manual", state: "request" },
    checkedOn: "2026-12-08",
  },
  {
    id: "single-vendor", name: "One vendor for every request", section: "site",
    what: "Every request for quote on the site goes to that site's vendor and nobody else. The assistant names no other supplier. If a request cannot be routed, nothing is sent.",
    limit: "It does not filter the battery catalogue.",
    access: "none", action: "demo", tryIt: null, gate: { kind: "manual", state: "request" },
    checkedOn: "2026-12-08",
  },
  {
    id: "credits-waived", name: "No charge to your customers", section: "site",
    what: "The site waives credits for reports, the document set and the project package.",
    limit: "A review request still shows a credit cost on a waived site. That is a fault.",
    access: "none", action: "demo", tryIt: null, gate: { kind: "manual", state: "request" },
    checkedOn: "2026-12-08",
  },
];
