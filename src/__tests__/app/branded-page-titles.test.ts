/**
 * EBATT-895 Sprint 2 (SPEC §5 case 13) and Sprint 3 (SPEC §5 case 1): every converted page's
 * generateMetadata returns today's exact metadata for the default site and
 * "{short title} | {displayName}" with no eBatt image on a site whose `brandedHome` setting is on.
 * Sprint 3 covers all nine pages.
 */
import { describe, expect, it, vi } from "vitest";
import type { Metadata } from "next";
import type { TenantBrand } from "@/lib/api/tenant";
import type { RequestTenantBrand } from "@/lib/tenant/brand";
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from "@/lib/tenant/site-settings";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));
vi.mock("@/lib/cloudflare-env", () => ({ getCloudflareEnv: vi.fn() }));
vi.mock("@/lib/flags/ui-flag", () => ({ readUiFlag: async () => "cosmic" }));
vi.mock("@/components/tools/IEEE485SizingCalculator", () => ({
  IEEE485SizingCalculator: () => null,
}));

// Sprint 3: stub each page's client tree so importing the page module reaches no binding.
vi.mock("@/components/interview/InterviewWaitingPrompt", () => ({ default: () => null }));
vi.mock("@/components/interview/NeedsSurveyCard", () => ({ default: () => null }));
vi.mock("@/components/tools/HydrogenVentingCalculator", () => ({
  HydrogenVentingCalculator: () => null,
}));
vi.mock("@/components/tools/CosmicDcSystemConfigurator", () => ({ default: () => null }));
vi.mock("@/app/hybrid-calculator/HybridCalculatorClient", () => ({ default: () => null }));
vi.mock("@/components/quotes/QuoteDashboardClient", () => ({ default: () => null }));
vi.mock("@/components/quotes/NewQuoteClient", () => ({ default: () => null }));
vi.mock("@/components/quotes/QuoteDetailClient", () => ({ default: () => null }));
vi.mock("@/components/quotes/BuyerQuoteView", () => ({ default: () => null }));

// `/projects/[id]` import graph: the same stubs project-page-parallel-reads.test.ts uses. Only
// generateMetadata is called, so the stubs never run; they keep the import off a binding.
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSession: vi.fn() }));
vi.mock("@/lib/project-context/queries", () => ({ getProjectContext: vi.fn() }));
vi.mock("@/lib/orgs/actor-context", () => ({ loadActorContext: vi.fn() }));
vi.mock("@/lib/design-package/package-queries", () => ({ getPackagesByProject: vi.fn() }));
vi.mock("@/lib/quotes/queries", () => ({ getQuotesByProject: vi.fn() }));
vi.mock("@/lib/doc-register/queries", () => ({ getDocumentsByProjectForCard: vi.fn() }));
vi.mock("@/lib/packages/queries", () => ({
  getUpgradablePackageItems: vi.fn(),
  isWithinRegenerationWindow: vi.fn(),
}));
vi.mock("@/lib/credits/manager", () => ({ getCreditBalance: vi.fn() }));
vi.mock("@/lib/expert/queries", () => ({ getMostRecentExpertRequestForProject: vi.fn() }));
vi.mock("@/lib/batteries/review-status-lookup", () => ({ getSelectedBatteryReviewStatus: vi.fn() }));
vi.mock("@/app/projects/[id]/ProjectPageClient", () => ({ default: () => null }));

vi.mock("@/lib/tenant/brand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant/brand")>();
  return { ...actual, getRequestTenantBrand: vi.fn() };
});

import { generateMetadata as ieeeMetadata } from "@/app/tools/ieee-485-battery-sizing/page";
import { generateMetadata as toolsMetadata } from "@/app/tools/page";
import { generateMetadata as hydrogenMetadata } from "@/app/tools/hydrogen-venting-calculator/page";
import { generateMetadata as dcMetadata } from "@/app/tools/dc-system-configurator/page";
import { generateMetadata as hybridMetadata } from "@/app/hybrid-calculator/page";
import { generateMetadata as quotesMetadata } from "@/app/quotes/page";
import { generateMetadata as quotesNewMetadata } from "@/app/quotes/new/page";
import { generateMetadata as quoteDetailMetadata } from "@/app/quotes/[id]/page";
import { generateMetadata as projectMetadata } from "@/app/projects/[id]/page";
import { getRequestTenantBrand } from "@/lib/tenant/brand";

const TODAY_TITLE = "IEEE 485 Battery Sizing Calculator — Free Online Tool | eBatt.ai";
const BRANDED_TITLE = "IEEE 485 Battery Sizing Calculator | RA Site";
const OG_IMAGE = "https://ebatt.ai/images/og-ieee485.png";
const H2_OG_IMAGE = "https://ebatt.ai/images/og-h2-venting.png";

const DEFAULT_BRAND: TenantBrand = {
  tenantId: "ebatt",
  displayName: "eBatt.ai",
  productName: null,
  logoUrl: null,
  primaryColorHex: null,
};

const BRANDED_BRAND: RequestTenantBrand = {
  tenantId: "ra-bs-home",
  displayName: "RA Site",
  productName: "RA Product",
  logoUrl: null,
  primaryColorHex: null,
  origin: "https://ra.test",
  settings: { ...DEFAULT_SITE_SETTINGS, brandedHome: true } as SiteSettings,
};

const NOINDEX = { index: false, follow: false };

interface PageCase {
  name: string;
  load: () => Promise<Metadata>;
  /** S-12 short title; the branded tab title is "{short} | RA Site". */
  short: string;
  /** Today's title on the default sites (§4.7 table), exact. */
  today: string;
  /** The path of the page's own canonical, or null when it declares none. */
  canonicalPath: string | null;
  /** Whether the page declares an `og:image` (hydrogen only). */
  hasImages: boolean;
  /** Whether the page declares its own `openGraph` object. */
  openGraph: boolean;
  robots?: { index: boolean; follow: boolean };
}

const SPRINT3_PAGES: readonly PageCase[] = [
  {
    name: "/tools",
    load: toolsMetadata,
    short: "Battery Engineering Calculators",
    today: "Battery Engineering Calculators — IEEE 485 & H2 Venting | eBatt.ai",
    canonicalPath: "/tools",
    hasImages: false,
    openGraph: true,
  },
  {
    name: "/tools/hydrogen-venting-calculator",
    load: hydrogenMetadata,
    short: "Hydrogen Venting Calculator — EN 50272-2",
    today: "Hydrogen Venting Calculator — EN 50272-2 Compliance | eBatt.ai",
    canonicalPath: "/tools/hydrogen-venting-calculator",
    hasImages: true,
    openGraph: true,
  },
  {
    name: "/tools/dc-system-configurator",
    load: dcMetadata,
    short: "DC System Configurator",
    today: "DC System Configurator — Free Online Tool | eBatt.ai",
    canonicalPath: "/tools/dc-system-configurator",
    hasImages: false,
    openGraph: true,
  },
  {
    name: "/hybrid-calculator",
    load: hybridMetadata,
    short: "Hybrid Energy Calculator",
    today: "Hybrid Energy Calculator | eBatt.ai",
    canonicalPath: "/hybrid-calculator",
    hasImages: false,
    openGraph: false,
  },
  {
    name: "/quotes",
    load: quotesMetadata,
    short: "My Quotes — Quote Requests",
    today: "My Quotes — Quote Requests | eBatt.ai",
    canonicalPath: null,
    hasImages: false,
    openGraph: false,
    robots: NOINDEX,
  },
  {
    name: "/quotes/new",
    load: quotesNewMetadata,
    short: "New Quote Request",
    today: "New Quote Request | eBatt.ai",
    canonicalPath: null,
    hasImages: false,
    openGraph: false,
    robots: NOINDEX,
  },
  {
    name: "/quotes/[id]",
    load: quoteDetailMetadata,
    short: "Quote Details",
    today: "Quote Details | eBatt.ai",
    canonicalPath: null,
    hasImages: false,
    openGraph: false,
    robots: NOINDEX,
  },
  {
    name: "/projects/[id]",
    load: projectMetadata,
    short: "Project",
    today: "Project | eBatt.ai",
    canonicalPath: null,
    hasImages: false,
    openGraph: false,
    robots: NOINDEX,
  },
];

describe("IEEE 485 page generateMetadata (EBATT-895 Sprint 2)", () => {
  it("should keep today's title and OG image for the default brand (case 13)", async () => {
    vi.mocked(getRequestTenantBrand).mockResolvedValue(DEFAULT_BRAND);
    const metadata = await ieeeMetadata();
    expect(metadata.title).toBe(TODAY_TITLE);
    expect(JSON.stringify(metadata.openGraph?.images)).toContain(OG_IMAGE);
  });

  it("should use the tenant title and link no eBatt image on a brandedHome site (case 13)", async () => {
    vi.mocked(getRequestTenantBrand).mockResolvedValue(BRANDED_BRAND);
    const metadata = await ieeeMetadata();
    expect(metadata.title).toBe(BRANDED_TITLE);
    expect(metadata.openGraph?.images).toBeUndefined();
    expect(metadata.twitter?.images).toBeUndefined();
  });
});

describe.each(SPRINT3_PAGES)("$name generateMetadata (EBATT-895 Sprint 3)", (page) => {
  it("should return today's title and metadata for the default brand (case 1)", async () => {
    vi.mocked(getRequestTenantBrand).mockResolvedValue(DEFAULT_BRAND);
    const metadata = await page.load();

    expect(metadata.title).toBe(page.today);
    if (page.robots !== undefined) expect(metadata.robots).toEqual(page.robots);
    if (page.canonicalPath !== null) {
      expect(metadata.alternates).toEqual({
        canonical: `https://ebatt.ai${page.canonicalPath}`,
      });
    }
    if (page.openGraph) {
      expect(metadata.openGraph?.siteName).toBe("eBatt.ai");
      if (page.canonicalPath !== null) {
        expect(metadata.openGraph?.url).toBe(`https://ebatt.ai${page.canonicalPath}`);
      }
    }
    if (page.hasImages) {
      expect(JSON.stringify(metadata.openGraph?.images)).toContain(H2_OG_IMAGE);
    }
  });

  it("should use the tenant title and no eBatt card on a brandedHome site (case 1)", async () => {
    vi.mocked(getRequestTenantBrand).mockResolvedValue(BRANDED_BRAND);
    const metadata = await page.load();
    const title = `${page.short} | RA Site`;

    expect(metadata.title).toBe(title);
    expect(metadata.openGraph?.siteName).toBe("RA Site");
    expect(metadata.openGraph?.images).toBeUndefined();
    expect(metadata.twitter?.images).toBeUndefined();
    if (page.canonicalPath !== null) {
      expect(metadata.alternates?.canonical).toBe(`https://ra.test${page.canonicalPath}`);
      expect(metadata.openGraph?.url).toBe(`https://ra.test${page.canonicalPath}`);
    } else {
      expect(metadata.openGraph?.url).toBeUndefined();
    }
  });
});
