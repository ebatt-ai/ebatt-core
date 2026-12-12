/** COPY §3 "Host it yourself" (docs/features-page/COPY.md:114-119); strings byte for byte, † removed. */
import type { FeatureEntry } from "./types";
import { PUBLIC_REPOSITORY_URL } from "../public-repository";

export const SELF_HOST: readonly FeatureEntry[] = [
  {
    id: "open-source-core", name: "Open-source engineering core", section: "self-host",
    what: "The sizing and ventilation code, published under AGPL-3.0, so an engineer can read how a cell count was reached.",
    limit: "Quote acceptance, the manufacturers' catalogue and our documents stay out of it.",
    access: "open", action: "try", tryIt: { href: PUBLIC_REPOSITORY_URL }, gate: null,
    checkedOn: "2026-12-13",
  },
  {
    id: "self-host", name: "Your own instance", section: "self-host",
    what: "The same software on your own Cloudflare account: your domain, your database, your file storage. Your staff hold the administrator role and load the catalogue.",
    limit: "The README covers a first start on your own computer. No second live install has been tested.",
    access: "none", action: "demo", actionHref: "/commercial-licence", tryIt: null, gate: { kind: "manual", state: "request" },
    checkedOn: "2026-12-08",
  },
  {
    id: "private-changes", name: "Keep your changes private", section: "self-host",
    what: "Under the commercial licence, a pricing rule or a link to your own systems stays yours.",
    limit: "Under the open-source licence, changes you serve to others must be published.",
    access: "none", action: "demo", actionHref: "/commercial-licence", tryIt: null, gate: { kind: "manual", state: "request" },
    checkedOn: "2026-12-08",
  },
];
