// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// jsdom: the page imports `@/lib/credits/seeding-window`, which is `server-only`.
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import PricingPage, { generateMetadata } from "@/app/pricing/page";
import { CREDIT_COSTS, CREDIT_PACKS } from "@/lib/credits/types";
import { PRICING_PROMISES } from "@/lib/marketing/pricing-promises";

// EBATT-576, extended by EBATT-881 Sprint 1. Section 7 of the programme's
// APPENDIX-CORRECTIONS-2026-10-03.md plus the owner's copy of 4 December 2026 (PRD §5.1), spelled
// out by hand: importing the strings from the page would pin nothing. The figures are what
// CREDIT_COSTS and CREDIT_PACKS hold at 0b36a271. The page reads them (case 6 proves it holds none
// of its own), so a deliberate price change edits this table in the same commit and shows in review
// as a change to the public price list. Never spell an alternative of the superlative guard's
// pattern here: the guard walks src/__tests__/ too, and SELF is its only exclusion.
// Sprint 5 (EBATT-677 A1): the vendors cell's seeding figures are SEEDING_WINDOW from
// schema/config.json `$defs.seeding` as of Sprint 4 (endsOn 2027-03-31, max 50, grant 10), with the
// closed-window amount from CREDIT_COSTS.vendor_lead_starter_grant. The sentence states both
// conditions, so it is true before, on and after the date.
const OVERPRINT = "DRAFT — NOT FOR PROFESSIONAL SUBMISSION";
/** The owner's three promises (EBATT-881, PRD §5.1), by hand; case 5 proves the module equals them. */
const PROMISES = [
  "A hosted white-label licence has no fee for each seat, each quote or each calculation. Nothing you pay for it rises because you used the tool more.",
  "The licence price you sign at is your price for three years.",
  "Hosting the open core yourself is free, and will stay free.",
];
/** Every row, header row first, as TAG/scope:text. */
const TABLE = [
  ["TH/col:Tier", "TH/col:Price", "TH/col:What it covers"],
  ["TH/row:Calculators", "TD/:Free", "TD/:IEEE 485 sizing, hydrogen venting, DC system configuration, on screen"],
  ["TH/row:Draft report", "TD/:Free",
    `TD/:The complete report, overprinted "${OVERPRINT}" and footed as an evaluation copy, for checking the numbers before you commit`],
  ["TH/row:Submission report", "TD/:1 credit",
    "TD/:The same content without the draft overprint or the evaluation-copy footer, for client submittals, tenders and compliance packages. IEEE 485 or EN 50272-2"],
  ["TH/row:Credits", "TD/:US$49 for 1, US$149 for 5, US$249 for 10, US$499 for 25", "TD/:US$49.00 down to US$19.96 per submission report"],
  ["TH/row:Document sets and packages", "TD/:3 credits each",
    "TD/:A collated document-set download, a design-package upgrade, or an assembled project package"],
  ["TH/row:Expert request", "TD/:5 credits", "TD/:An engineer reviews your design and replies in a thread on the project"],
  ["TH/row:Vendors and manufacturers", "TD/:Free during beta",
    "TD/:Listing, RFQ responses, catalogue presence. Manufacturers approved by 31 March 2027 (UTC), while fewer than 50 publishers are active, start with 10 credits; otherwise approved manufacturers start with 3. Unlocking a lead's contact details costs 1"],
  ["TH/row:Self-host the open core", "TD/:Free",
    "TD/:The AGPL core on your own server, for any use the licence allows. You publish the changes you serve to others. The code is at github.com/ebatt-ai/ebatt-core"],
  ["TH/row:Hosted white-label", "TD/:By quote", "TD/:Your brand, your catalogue, we host and operate it. One flat annual fee for each branded site"],
  ["TH/row:Self-host commercial licence", "TD/:US$33,000/yr for each instance", "TD/:One instance you host, closed modifications, ee/ layer, support"],
  ["TH/row:OEM or field-of-use", "TD/:By quote", "TD/:Embedding, exclusivity in a defined field, custom development"],
];
const PARAGRAPHS = [
  "The hosted white-label fee is one flat annual fee for each branded site; a second brand or a second country is a second site at the same fee.",
  "The self-host licence is US$33,000 a year for each instance: one production copy and one test copy, for one company, one brand and one country. A second brand or a second country is a second instance at the same price, and the price does not move with users, quotes or calculations.",
  "Prices in US dollars, excluding tax.",
  "Commercial licence",
];

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const page = () => render(<PricingPage />).container;

afterEach(cleanup);

describe("/pricing (EBATT-576)", () => {
  it("has one <h1>, then one <h2>, and no deeper heading", () => {
    const headings = Array.from(page().querySelectorAll("h1, h2, h3, h4, h5, h6"), (h) => `${h.tagName}:${h.textContent}`);
    expect(headings).toEqual(["H1:Pricing", "H2:Three promises"]);
  });

  it("ships correction 7's table byte for byte, with <th scope> on every heading cell", () => {
    const root = page();
    const rows = Array.from(root.querySelectorAll("table tr"), (tr) =>
      Array.from(tr.children, (c) => `${c.tagName}/${c.getAttribute("scope") ?? ""}:${c.textContent}`),
    );
    expect(rows).toEqual(TABLE);
    expect(root.querySelector("table caption")?.textContent).toBe("Pricing");
    const labels = (root.querySelectorAll("table th[scope='row']").length
      ? Array.from(root.querySelectorAll("table th[scope='row']"), (th) => th.textContent)
      : []);
    expect(labels.indexOf("Self-host the open core")).toBe(labels.indexOf("Hosted white-label") - 1);
  });

  it("ships the three short-form lines, then the /vendors and /commercial-licence links", () => {
    const root = page();
    expect(Array.from(root.querySelectorAll("p"), (p) => p.textContent)).toEqual(PARAGRAPHS);
    expect(Array.from(root.querySelectorAll("a"), (a) => a.getAttribute("href"))).toEqual(["/vendors", "/commercial-licence"]);
    expect(root.textContent ?? "").not.toContain("more users");
  });

  it("lists the owner's three promises, in order, inside the Three promises section", () => {
    const root = page();
    expect(Array.from(PRICING_PROMISES)).toEqual(PROMISES);
    const section = root.querySelector('section[aria-labelledby="three-promises"]');
    expect(section?.querySelector("h2")?.textContent).toBe("Three promises");
    const lists = section?.querySelectorAll("ol") ?? [];
    expect(lists).toHaveLength(1);
    expect(Array.from(lists[0].querySelectorAll("li"), (li) => li.textContent)).toEqual(PROMISES);
  });

  it("renders the table, then the Three promises section, then the lines", () => {
    const root = page();
    const table = root.querySelector("table");
    const section = root.querySelector('section[aria-labelledby="three-promises"]');
    const firstLine = root.querySelector("p");
    expect(table && section && firstLine).toBeTruthy();
    expect(table!.compareDocumentPosition(section!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section!.compareDocumentPosition(firstLine!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("carries correction 7's title and description, and the canonical URL", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe("Pricing");
    expect(metadata.description).toBe(
      "What eBatt costs — reports, credits, expert requests, hosted white-label and the self-host commercial licence.",
    );
    expect(metadata.alternates?.canonical).toBe("https://ebatt.ai/pricing");
  });

  it("says nothing of refunds or a report ID, and names no professional tier", () => {
    const text = page().textContent ?? "";
    expect(text).not.toMatch(/refund|never kept|reversed/i);
    expect(text).not.toMatch(/report id/i);
    // The Draft row quotes the PDF overprint, which contains the word; that quote, once, is the only
    // use. "standard" is not banned: the licence line says "a standard term".
    const parts = text.split(OVERPRINT);
    expect(parts).toHaveLength(2);
    expect(parts.join(" ")).not.toMatch(/\bprofessional\b/i);
  });

  it("never claims the in-window grant unconditionally", () => {
    // A1: the prerendered sentence must be true after 2027-03-31 and at 50 publishers too.
    const text = page().textContent ?? "";
    expect(text).not.toMatch(/forever|during launch/i);
  });

  it("states the self-host licence price per instance and drops the retired price wording", () => {
    const text = page().textContent ?? "";
    expect(text).toContain("US$33,000/yr for each instance");
    expect(text).toContain("one company, one brand and one country");
    for (const retired of ["13,000", "From US$"]) {
      expect(text).not.toContain(retired);
    }
    expect(text).not.toMatch(/\bnamed\s+users\b/);
    expect(text).not.toMatch(/\bentry\s+price\b/);
  });

  it("holds no figure of its own and imports nothing from @/lib/stripe", () => {
    const source = read("src/app/pricing/page.tsx");
    const imports = [...new Set(Array.from(source.matchAll(/from "([^"]+)"/g), (m) => m[1]))].sort();
    expect(imports).toEqual([
      "@/components/marketing/MarketingPage",
      "@/components/marketing/MarketingProse",
      "@/lib/credits/types",
      "@/lib/marketing/pricing-promises",
      "@/lib/marketing/vendor-offer",
      "@/lib/seo/metadata",
      "next",
      "next/link",
      "react",
    ]);
    expect(source).not.toMatch(/US\$(?:49|149|249|499|19\.96)\b|\b\d+ credits?\b|\.description\b|^["']use client/m);
  });

  it("rests on facts the copy states: one package cost, per-report arithmetic, the quoted overprint", () => {
    expect(new Set([CREDIT_COSTS.design_package, CREDIT_COSTS.document_set, CREDIT_COSTS.project_package]).size).toBe(1);
    for (const pack of Object.values(CREDIT_PACKS)) {
      expect(pack.per_report_cost * pack.credits).toBe(pack.price_cents * CREDIT_COSTS.submission_pdf);
    }
    const quoted = /const WATERMARK_TEXT = ("[^"]*");/.exec(read("src/lib/pdf/watermark.tsx"))?.[1];
    expect(quoted && JSON.parse(quoted)).toBe(OVERPRINT);
  });
});
