/**
 * The public, indexable route registry (EBATT-998, PRD §SA-2).
 *
 * One typed list behind the sitemap, robots.txt and the walk test. `tenant` is derived from the
 * call-C1 company-page list SA_1 shipped, so the two cannot drift; a company page is false and
 * never enters a tenant sitemap. Dynamic URL sets are composed where their data lives (the ADR
 * records in sitemap.ts; battery ids in SA-6), never at this module's import time.
 *
 * `title` and `description` are the page's current default-site strings, for llms.txt (SA-4).
 * They are not a head source: each page keeps its own metadata.
 */
import type { MetadataRoute } from "next";
import { isCompanyPage } from "./company-pages";

type ChangeFrequency = NonNullable<MetadataRoute.Sitemap[number]["changeFrequency"]>;

export interface PublicRoute {
  path: string;
  title: string;
  description: string;
  changeFrequency: ChangeFrequency;
  priority: number;
  /** A real last-changed date (YYYY-MM-DD) when one is known; the sitemap omits lastmod otherwise. */
  lastChanged?: string;
  /** True on a tenant's own routes; false on eBatt's company pages (call C1). */
  tenant: boolean;
}

/** One row; `tenant` is the inverse of the company-page list, not a second list to maintain. */
function route(
  path: string,
  title: string,
  description: string,
  changeFrequency: ChangeFrequency,
  priority: number,
  lastChanged?: string,
): PublicRoute {
  return {
    path,
    title,
    description,
    changeFrequency,
    priority,
    lastChanged,
    tenant: !isCompanyPage(path),
  };
}

/** The 21 routes the hand list carried (EBATT-586, -797, -865, -869, -881, -933 and their programmes) plus the four public pages it missed. */
export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  route("/", "eBatt.ai - Professional Battery Sizing & Hydrogen Venting Calculators", "Advanced battery sizing calculations and hydrogen venting analysis for industrial applications. IEEE 485 compliance, professional-grade tools for engineers and system designers.", "weekly", 1.0),
  route("/about", "About", "Who builds eBatt, where, and under what company.", "monthly", 0.6),
  route("/acknowledgments", "Acknowledgments — eBatt.ai", "The story of how eBatt came to exist and the manufacturers who shaped its early thinking. A company narrative, firewalled from the product: it does not influence any badge, ranking, or confidence score.", "yearly", 0.4),
  route("/ai-assistant", "AI Battery Assistant | eBatt.ai", "Ask battery engineering questions and get AI-powered answers with real data.", "monthly", 0.6),
  route("/batteries", "Battery Database — VRLA, VLA and LiFePO4 Specifications | eBatt.ai", "Browse industrial battery specifications. VRLA, VLA, and LiFePO4 batteries with discharge rate data, voltage ranges, and capacity details.", "weekly", 0.7),
  route("/battery-search", "Battery Search | eBatt.ai", "Find the right battery for your application with context-aware search and scoring.", "monthly", 0.6),
  route("/commercial-licence", "Commercial licence", "Who needs a commercial licence for eBatt, what it grants, what it costs, and how to ask.", "monthly", 0.6),
  route("/contact", "Contact eBatt.ai — Battery Engineering Support", "Get in touch with the eBatt.ai team for battery engineering support, white-label inquiries, or enterprise solutions.", "yearly", 0.5),
  route("/design-studio", "Design Studio | eBatt.ai", "3D battery room design studio — arrangement optimization, hydrogen safety, ventilation, and engineering drawings.", "monthly", 0.7),
  route("/features", "Features", "What eBatt does today, what is built but switched off, and what is not built.", "monthly", 0.6),
  route("/guides/typical-order-of-documents", "Typical order of documents for an equipment purchase", "A typical order of documents for an equipment purchase: which document applies when two disagree, and the rules that go with the order.", "yearly", 0.5),
  route("/hybrid-calculator", "Hybrid Energy Calculator | eBatt.ai", "Simulate hybrid power systems with solar PV, battery storage, and diesel generators. Multi-step wizard for CENTAUR energy modeling.", "monthly", 0.9),
  route("/methodology", "Methodology — eBatt Atlas | eBatt.ai", "How eBatt Atlas assesses battery manufacturers: the 6-component confidence model, weights, decay, evidence floors, Verified Vendor badge criteria, and the user-evidence gates now rolling out.", "monthly", 0.6),
  route("/methodology/adr", "Adjudication records", "Every contested reading of a standard in eBatt, with its reasoning, published in full.", "weekly", 0.6),
  route("/open-source", "Open source", "eBatt's engineering core is open source under the GNU Affero General Public License. What the licence asks, what is left out, and how eBatt is built.", "monthly", 0.6),
  route("/pricing", "Pricing", "What eBatt costs — reports, credits, expert requests, hosted white-label and the self-host commercial licence.", "monthly", 0.6),
  route("/privacy", "Privacy Policy", "What personal information eBatt.ai collects, why, who it goes to, and the rights you have over it.", "yearly", 0.3),
  route("/terms", "Terms of Service", "The terms on which eBatt.ai is offered: accounts, credits, acceptable use, liability and governing law.", "yearly", 0.3),
  route("/tools", "Battery Engineering Calculators — IEEE 485 & H2 Venting | eBatt.ai", "Professional battery engineering calculators. IEEE 485 battery sizing and EN 50272-2 hydrogen venting calculations for industrial applications.", "monthly", 0.7),
  route("/tools/dc-system-configurator", "DC System Configurator — Free Online Tool | eBatt.ai", "Size a DC power system from your load profile and environment. Battery and charger system recommendations with indicative landed costs from a vendor catalog.", "monthly", 0.9),
  route("/tools/hydrogen-venting-calculator", "Hydrogen Venting Calculator — EN 50272-2 Compliance | eBatt.ai", "Calculate ventilation requirements for battery rooms per EN 50272-2. Ensure hydrogen gas safety compliance for lead-acid battery installations.", "monthly", 0.9),
  route("/tools/ieee-485-battery-sizing", "IEEE 485 Battery Sizing Calculator — Free Online Tool | eBatt.ai", "Size standby batteries: lead-acid per IEEE 485, NiCd per IEEE 1115 and lithium (LFP). Professional-grade sizing for substation, UPS, and telecommunications DC systems. Free for 3 uses.", "monthly", 0.9),
  route("/tools/ups-battery-sizing", "UPS Battery Sizing Calculator — Free Online Tool | eBatt.ai", "Size a UPS battery from a lithium module's printed constant-power table. The UPS-1 method returns the module count, the printed row it used and its provisional basis.", "monthly", 0.9),
  route("/trust", "Trust the numbers", "How eBatt's IEEE 485 implementation is built, checked and recorded — including what it does not do.", "monthly", 0.6),
  route("/vendors", "For battery vendors and manufacturers", "A listing in the catalogue engineers search, requests for quotation from engineers who have already sized the system, and the means to answer them.", "monthly", 0.6),
];

/**
 * Public pages whose URLs are enumerated from data, not this list. The sitemap composes
 * /methodology/adr/[slug] from ADR_BODIES; SA-6 adds /batteries/[id] from D1.
 */
export const PUBLIC_ROUTE_TEMPLATES: readonly string[] = ["/methodology/adr/[slug]"];

/** Private path prefixes robots.txt disallows: today's five plus the three other admin consoles. */
export const ROBOTS_DISALLOW_PREFIXES: readonly string[] = [
  "/admin-13/",
  "/admin-atlas-7/",
  "/admin-catalogue-review/",
  "/admin-interviews/",
  "/auth/",
  "/api/",
  "/purchase/",
  "/offline",
];

/** `origin` plus `path`; the home page's URL is the bare origin, matching today's sitemap. */
export function routeUrl(origin: string, path: string): string {
  return path === "/" ? origin : `${origin}${path}`;
}
