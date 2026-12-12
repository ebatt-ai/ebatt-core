/** COPY §3 "Work as a team" (docs/features-page/COPY.md:96-104); strings byte for byte, † removed. */
import type { FeatureEntry } from "./types";

export const TEAM: readonly FeatureEntry[] = [
  {
    id: "organisations", name: "Companies, members and roles", section: "team",
    what: "Each company is an organisation with owner, admin, member and viewer roles. An owner or admin invites colleagues by email.",
    limit: "One login does not span several sites.",
    access: "account", action: "try", tryIt: { href: "/org" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "projects", name: "Projects", section: "team",
    what: "One project holds the requirements, sizing, battery selection, layout, quote request and package, in six stages.",
    limit: "A stage counts as done when its result is present. The check is that it exists, not that it is right.",
    access: "account", action: "try", tryIt: { href: "/projects" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "doc-register", name: "Document register", section: "team",
    what: "Numbered documents with revisions side by side, transmittals and RFIs. The finished project assembles into one package.",
    limit: "It records where an input came from. It does not trace a calculated figure.",
    access: "account", action: "try", tryIt: { href: "/projects" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "expert-request", name: "Ask an engineer", section: "team",
    what: "Ask for an engineer's review from inside a project, and book a time.",
    limit: "One calendar serves every site today.",
    access: "account", action: "try", tryIt: { href: "/projects" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "usage-counts", name: "Usage counts", section: "team",
    what: "Monthly counts by site: sizing runs, ventilation runs, layouts, reports, quotes issued.",
    limit: "A count. It does not show who designed what, or which design became an order.",
    access: "role", action: "demo", tryIt: null, gate: null,
    checkedOn: "2026-12-08",
  },
];
