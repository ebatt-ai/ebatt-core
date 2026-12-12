/** COPY §3 "Quote and order" (docs/features-page/COPY.md:87-94); strings byte for byte, † removed. */
import type { FeatureEntry } from "./types";

export const QUOTE: readonly FeatureEntry[] = [
  {
    id: "rfq", name: "Request for quote from the parts list", section: "quote",
    what: "Turns the parts list into a request for quote, line by line, with the design attached.",
    limit: "A request carries no price. A person at the supplier prices it.",
    access: "account", action: "try", tryIt: { href: "/quotes/new" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "quote-builder", name: "Quote builder", section: "quote",
    what: "A supplier prices each line, confirms it and issues the quote. The buyer sees which lines are firm, and accepts on the site.",
    limit: "Staff type each price. Acceptance sits in the commercial layer, not the open core.",
    access: "role", action: "demo", tryIt: null, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "catalogue-loading", name: "Datasheet and CSV loading", section: "quote",
    what: "Upload a battery datasheet and the AI reads out the ratings and discharge tables. Bulk CSV for batteries and rack parts. A review queue records who checked each item, and against what.",
    limit: "An administrator's job. Nothing is used until a person has checked the reading.",
    access: "role", action: "demo", tryIt: null, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "publisher", name: "Publish your own standard systems", section: "quote",
    what: "A supplier lists its own range of standard DC systems for the configurator to rank.",
    limit: "Each listing shows its own review status.",
    access: "role", action: "demo", tryIt: null, gate: null,
    checkedOn: "2026-12-08",
  },
];
