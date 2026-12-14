/**
 * The shared JSON-LD builders (EBATT-999, PRD §SA-3).
 *
 * Every page renders ONE <script type="application/ld+json"> block: a @graph of the
 * Organization, the WebSite and the page's own node(s). The identifiers below are identical on
 * every page, so a crawler joins the entities across pages. Nothing here invents a claim: a page
 * passes only the fields it displays, and an offer only where the page states the price.
 */

/** eBatt's own origin. The default tenant's domain (migrations/0004). */
export const SITE_ORIGIN = "https://ebatt.ai";
/** The organization entity, the same id on every page. */
export const ORGANIZATION_ID = `${SITE_ORIGIN}/#organization`;
/** The website entity, the same id on every page. */
export const WEBSITE_ID = `${SITE_ORIGIN}/#website`;

/** A JSON-LD node or the graph that holds it. Plain objects, serialised by JsonLd. */
export type JsonLdNode = Record<string, unknown>;

/** `/tools` -> `https://ebatt.ai/tools`; `/` -> the bare origin. A path must begin "/". */
export function absoluteUrl(path: string): string {
  if (!path.startsWith("/")) {
    throw new Error(`absoluteUrl: path must begin "/": ${path}`);
  }
  return path === "/" ? SITE_ORIGIN : `${SITE_ORIGIN}${path}`;
}

/** eBatt's organization entity; the same @id on every page. */
export function organizationJsonLd(): JsonLdNode {
  return {
    "@type": "Organization",
    "@id": ORGANIZATION_ID,
    name: "eBatt.ai",
    url: SITE_ORIGIN,
  };
}

/** The site entity; its publisher is the organization above. */
export function websiteJsonLd(): JsonLdNode {
  return {
    "@type": "WebSite",
    "@id": WEBSITE_ID,
    name: "eBatt.ai",
    url: SITE_ORIGIN,
    publisher: { "@id": ORGANIZATION_ID },
  };
}

export interface BreadcrumbItem {
  /** The label the page or hub already shows ("Home", "Tools", "UPS Battery Sizing"). */
  name: string;
  /** The path that label names, beginning "/". */
  path: string;
}

/** A BreadcrumbList for the trail the page sits in; positions are 1-based. */
export function breadcrumbJsonLd(items: readonly BreadcrumbItem[]): JsonLdNode {
  if (items.length === 0) {
    throw new Error("breadcrumbJsonLd: at least one item is required");
  }
  const trail = items.map((item, index) => ({
    "@type": "ListItem",
    position: index + 1,
    name: item.name,
    item: absoluteUrl(item.path),
  }));
  return {
    "@type": "BreadcrumbList",
    "@id": `${absoluteUrl(items[items.length - 1].path)}#breadcrumb`,
    itemListElement: trail,
  };
}

export interface SoftwareApplicationInput {
  /** The page's own path, beginning "/". */
  path: string;
  name: string;
  description: string;
  featureList?: readonly string[];
  /**
   * The page's own offer, when it shows one. A page that displays no price passes nothing;
   * the builder never invents an offer, a rating or a review count.
   */
  offers?: JsonLdNode;
}

/** A calculator or tool page's SoftwareApplication node, identified by its own URL. */
export function softwareApplicationJsonLd(input: SoftwareApplicationInput): JsonLdNode {
  const url = absoluteUrl(input.path);
  return {
    "@type": "SoftwareApplication",
    "@id": `${url}#software`,
    name: input.name,
    applicationCategory: "EngineeringApplication",
    operatingSystem: "Web",
    url,
    description: input.description,
    ...(input.featureList === undefined ? {} : { featureList: [...input.featureList] }),
    ...(input.offers === undefined ? {} : { offers: input.offers }),
    creator: { "@id": ORGANIZATION_ID },
    publisher: { "@id": ORGANIZATION_ID },
  };
}

/** One block: the schema.org context plus the page's nodes, in order. */
export function structuredDataGraph(nodes: readonly JsonLdNode[]): JsonLdNode {
  if (nodes.length === 0) {
    throw new Error("structuredDataGraph: at least one node is required");
  }
  return { "@context": "https://schema.org", "@graph": [...nodes] };
}
