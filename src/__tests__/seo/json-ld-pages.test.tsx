// @vitest-environment jsdom
/**
 * EBATT-999 Sprint 2 — every page renders one `@graph` block from the shared builders (source
 * cases 1-2), the UPS page and the tools hub render the intended graph (cases 3-4), and
 * `homepageJsonLd` is a graph node with a stable id (case 5, moved from Sprint 1 by amendment A1).
 *
 * Render cases use the mock sets the existing tools-page tests already use:
 * `tools-index-cards.test.tsx` for the hub and `sprint5-tools.test.ts` for the UPS page.
 */
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));
vi.mock("@/components/tools/UpsSizingForm", () => ({ UpsSizingForm: () => null }));
vi.mock("@/lib/tenant/brand", () => ({
  getRequestTenantBrand: async () => ({
    tenantId: "ebatt",
    displayName: "eBatt.ai",
    productName: null,
    logoUrl: null,
    primaryColorHex: null,
  }),
  brandPageMetadata: (page: unknown) => page,
}));

import UpsBatterySizingPage from "@/app/tools/ups-battery-sizing/page";
import ToolsPage from "@/app/tools/page";
import { homepageJsonLd } from "@/lib/seo/calculator-offer";

const read = (path: string): string => readFileSync(join(process.cwd(), path), "utf8");

const HOME_PAGES = ["src/app/CosmicHomePage.tsx", "src/app/LegacyHomePage.tsx"] as const;
const CALC_PAGES = [
  "src/app/tools/ieee-485-battery-sizing/page.tsx",
  "src/app/tools/hydrogen-venting-calculator/page.tsx",
  "src/app/tools/dc-system-configurator/page.tsx",
  "src/app/tools/ups-battery-sizing/page.tsx",
  "src/app/hybrid-calculator/page.tsx",
] as const;
const ALL_PAGES = [
  ...HOME_PAGES,
  "src/app/tools/page.tsx",
  ...CALC_PAGES,
] as const;

const ORGANIZATION_ID = "https://ebatt.ai/#organization";

type LdNode = Record<string, unknown>;

/** Every node of the page's one `@graph` block. */
function graphNodes(container: HTMLElement): LdNode[] {
  const scripts = Array.from(
    container.querySelectorAll<HTMLScriptElement>('script[type="application/ld+json"]'),
  );
  expect(scripts).toHaveLength(1);
  const block = JSON.parse(scripts[0].textContent ?? "") as { "@graph"?: LdNode[] };
  return block["@graph"] ?? [];
}

/** The first node of `type`, or undefined. */
function nodeOf(nodes: LdNode[], type: string): LdNode | undefined {
  return nodes.find((node) => node["@type"] === type);
}

afterEach(() => {
  cleanup();
});

describe("page source wiring (cases 1-2)", () => {
  it.each(ALL_PAGES)(
    "should render one graph block from the builders and keep no hand-written context (case 1, %s)",
    (path) => {
      const source = read(path);
      expect(source).toContain("structuredDataGraph(");
      expect(source).toContain("<JsonLd data={");
      expect(source).not.toContain('"@context"');
      expect(source).not.toContain('"@type": "WebApplication"');
    },
  );

  it.each(CALC_PAGES)(
    "should build the application node with softwareApplicationJsonLd (case 2, %s)",
    (path) => {
      expect(read(path)).toContain("softwareApplicationJsonLd(");
    },
  );

  it.each([
    "src/app/tools/ieee-485-battery-sizing/page.tsx",
    "src/app/tools/hydrogen-venting-calculator/page.tsx",
  ])("should keep the free offer and shared sentence (case 2, %s)", (path) => {
    const source = read(path);
    expect(source).toContain('price: "0",');
    expect(source).toContain("description: calculatorOfferDescription(),");
  });

  it.each([
    "src/app/tools/dc-system-configurator/page.tsx",
    "src/app/tools/ups-battery-sizing/page.tsx",
    "src/app/hybrid-calculator/page.tsx",
  ])("should pass no offers where the page shows no price (case 2, A4, %s)", (path) => {
    expect(read(path)).not.toContain("offers:");
  });
});

describe("rendered pages (cases 3-4)", () => {
  it("should serve the UPS graph with a SoftwareApplication and no offer (case 3)", () => {
    const { container } = render(<UpsBatterySizingPage />);
    const nodes = graphNodes(container);

    expect(nodeOf(nodes, "Organization")?.["@id"]).toBe(ORGANIZATION_ID);
    expect(nodeOf(nodes, "WebSite")?.["@id"]).toBe("https://ebatt.ai/#website");

    const breadcrumb = nodeOf(nodes, "BreadcrumbList");
    expect((breadcrumb?.itemListElement as unknown[]).length).toBe(3);

    const application = nodeOf(nodes, "SoftwareApplication");
    expect(application?.["@id"]).toBe("https://ebatt.ai/tools/ups-battery-sizing#software");
    expect("offers" in (application ?? {})).toBe(false);
  });

  it("should serve the tools hub graph with the shared organization id (case 4)", () => {
    const upsNodes = graphNodes(render(<UpsBatterySizingPage />).container);
    cleanup();
    const toolsNodes = graphNodes(render(<ToolsPage />).container);

    expect(nodeOf(toolsNodes, "Organization")?.["@id"]).toBe(
      nodeOf(upsNodes, "Organization")?.["@id"],
    );

    const breadcrumb = nodeOf(toolsNodes, "BreadcrumbList");
    expect((breadcrumb?.itemListElement as unknown[]).length).toBe(2);

    expect(nodeOf(toolsNodes, "CollectionPage")?.["@id"]).toBe(
      "https://ebatt.ai/tools#webpage",
    );
  });
});

describe("homepageJsonLd as a graph node (case 5)", () => {
  it("should carry the stable id, no context of its own, and the organization reference", () => {
    expect(homepageJsonLd["@id"]).toBe("https://ebatt.ai/#software");
    expect("@context" in homepageJsonLd).toBe(false);
    expect(homepageJsonLd.creator).toEqual({ "@id": ORGANIZATION_ID });
  });
});
