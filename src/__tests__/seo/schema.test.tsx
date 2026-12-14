// @vitest-environment node
/**
 * EBATT-999 Sprint 1 — the shared JSON-LD builders (cases 1-8) and the `<` escaping in the single
 * serialisation point (case 10). Case 9 (`homepageJsonLd` becomes a graph node) is Sprint 2 by
 * operator amendment A1, in the commit that renders the home pages through `structuredDataGraph`.
 *
 * Case 10 renders the real component with `renderToStaticMarkup` in the node environment; the
 * precedent is `src/__tests__/reports/ieee485-lfp1-saved-result-pin.test.tsx:13-14`. The two probe
 * helpers are exercised by legs 1510/3810 against a preview, not by a unit import (both scripts run
 * their probes at module scope).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import JsonLd from "@/components/seo/JsonLd";
import {
  ORGANIZATION_ID,
  SITE_ORIGIN,
  WEBSITE_ID,
  absoluteUrl,
  breadcrumbJsonLd,
  organizationJsonLd,
  softwareApplicationJsonLd,
  structuredDataGraph,
  websiteJsonLd,
} from "@/lib/seo/schema";

const IEEE_PATH = "/tools/ieee-485-battery-sizing";

describe("structuredDataGraph (cases 1-2)", () => {
  it("should return the schema.org context and the nodes in the given order (case 1)", () => {
    const a = organizationJsonLd();
    const b = websiteJsonLd();
    expect(structuredDataGraph([a, b])).toEqual({
      "@context": "https://schema.org",
      "@graph": [a, b],
    });
  });

  it("should throw on an empty graph and an empty breadcrumb (case 2)", () => {
    expect(() => structuredDataGraph([])).toThrow(/at least one node/);
    expect(() => breadcrumbJsonLd([])).toThrow(/at least one item/);
  });
});

describe("stable entity ids (cases 3-4)", () => {
  it("should identify the organization by the same id on every call (case 3)", () => {
    const org = organizationJsonLd();
    expect(org["@type"]).toBe("Organization");
    expect(org["@id"]).toBe("https://ebatt.ai/#organization");
    expect(org.name).toBe("eBatt.ai");
    expect(org.url).toBe("https://ebatt.ai");
    expect(organizationJsonLd()["@id"]).toBe(org["@id"]);
  });

  it("should identify the website and publish it from the organization (case 4)", () => {
    const site = websiteJsonLd();
    expect(site["@id"]).toBe("https://ebatt.ai/#website");
    expect(site.publisher).toEqual({ "@id": "https://ebatt.ai/#organization" });
  });
});

describe("absoluteUrl (case 5)", () => {
  it("should map / to the bare origin and a path to its absolute URL (case 5)", () => {
    expect(absoluteUrl("/")).toBe("https://ebatt.ai");
    expect(absoluteUrl("/tools")).toBe("https://ebatt.ai/tools");
  });

  it("should refuse a path without a leading slash (case 5)", () => {
    expect(() => absoluteUrl("tools")).toThrow(/must begin/);
  });
});

describe("breadcrumbJsonLd (case 6)", () => {
  it("should number the trail 1-based, use absolute items and end at the page (case 6)", () => {
    const crumb = breadcrumbJsonLd([
      { name: "Home", path: "/" },
      { name: "Tools", path: "/tools" },
      { name: "IEEE 485 Battery Sizing", path: IEEE_PATH },
    ]);
    expect(crumb["@type"]).toBe("BreadcrumbList");
    expect(crumb["@id"]).toBe("https://ebatt.ai/tools/ieee-485-battery-sizing#breadcrumb");
    expect(crumb.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "Home", item: "https://ebatt.ai" },
      { "@type": "ListItem", position: 2, name: "Tools", item: "https://ebatt.ai/tools" },
      { "@type": "ListItem", position: 3, name: "IEEE 485 Battery Sizing", item: "https://ebatt.ai/tools/ieee-485-battery-sizing" },
    ]);
  });
});

describe("softwareApplicationJsonLd (cases 7-8)", () => {
  it("should omit offers and featureList when the page passes neither (case 7)", () => {
    const node = softwareApplicationJsonLd({
      path: IEEE_PATH,
      name: "IEEE 485 Battery Sizing Calculator",
      description: "Size standby batteries per IEEE 485.",
    });
    expect(node["@type"]).toBe("SoftwareApplication");
    expect(node["@id"]).toBe("https://ebatt.ai/tools/ieee-485-battery-sizing#software");
    expect(node.url).toBe("https://ebatt.ai/tools/ieee-485-battery-sizing");
    expect(node.creator).toEqual({ "@id": "https://ebatt.ai/#organization" });
    expect(node.publisher).toEqual({ "@id": "https://ebatt.ai/#organization" });
    expect("offers" in node).toBe(false);
    expect("featureList" in node).toBe(false);
  });

  it("should carry a passed offer and feature list unchanged, with no rating tokens (case 8)", () => {
    const offer = {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
      description: "Calculators are free: three calculations without an account.",
    };
    const featureList = ["IEEE 485 compliance", "Temperature correction"];
    const node = softwareApplicationJsonLd({
      path: IEEE_PATH,
      name: "IEEE 485 Battery Sizing Calculator",
      description: "Size standby batteries per IEEE 485.",
      featureList,
      offers: offer,
    });
    expect(node.offers).toEqual(offer);
    expect(node.featureList).toEqual(featureList);
    const serialised = JSON.stringify(node);
    for (const forbidden of ["Review", "AggregateRating", "ratingValue", "reviewCount", "ratingCount"]) {
      expect(serialised).not.toContain(forbidden);
    }
  });
});

describe("JsonLd serialisation (case 10)", () => {
  it("should escape < so the block closes once and still parses to the input (case 10)", () => {
    const data = { name: "</script><script>alert(1)</script>" };
    const markup = renderToStaticMarkup(<JsonLd data={data} />);

    expect((markup.match(/<\/script>/g) ?? []).length).toBe(1);
    const inner = /<script\b[^>]*>([\s\S]*)<\/script>/.exec(markup)?.[1] ?? "";
    expect(inner.length).toBeGreaterThan(0);
    expect(inner).not.toContain("<");
    expect(JSON.parse(inner)).toEqual(data);
  });
});

describe("exported ids", () => {
  it("should tie the exported ids to the one origin", () => {
    expect(SITE_ORIGIN).toBe("https://ebatt.ai");
    expect(ORGANIZATION_ID).toBe("https://ebatt.ai/#organization");
    expect(WEBSITE_ID).toBe("https://ebatt.ai/#website");
  });
});
