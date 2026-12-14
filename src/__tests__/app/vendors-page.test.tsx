// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// jsdom: the page imports @/lib/marketing/vendor-offer, which is `server-only`.
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import VendorsPage, { dynamic as pageDynamic, generateMetadata } from "@/app/vendors/page";
import sitemap from "@/app/sitemap";

// EBATT-881 Sprint 3. The owner's copy of 4 December 2026 (PRD §5.1/§5.4), spelled out by hand:
// importing the strings from the page would pin nothing. Never spell an alternative of the
// superlative guard's pattern here: the guard walks src/__tests__/ too, and SELF is its only exclusion.
const TITLE = "For battery vendors and manufacturers";
const WHAT_YOU_GET =
  "A listing in the catalogue engineers search, requests for quotation from engineers who have already sized the system, and the means to answer them.";
const NO_COMMISSION =
  "eBatt.ai introduces buyers to vendors. We are not a party to any contract between them and we do not take a commission on it.";
const COST_SENTENCE =
  "Listing, RFQ responses, catalogue presence. Manufacturers approved by 31 March 2027 (UTC), while fewer than 50 publishers are active, start with 10 credits; otherwise approved manufacturers start with 3. Unlocking a lead's contact details costs 1";
const CANONICAL = "https://ebatt.ai/vendors";
const HEADINGS = [
  `H1:${TITLE}`,
  "H2:What you get",
  "H2:What it costs",
  "H2:What we do not do",
  "H2:How to start",
];
const PARAGRAPHS = [WHAT_YOU_GET, "Free during beta", COST_SENTENCE, NO_COMMISSION, "Terms of Service"];
const STATEMENT_PARAGRAPH =
  "Each month we show you which of your quotes buyers accepted. eBatt charges no fee on them.";
const LINKS = [
  ["/terms", "Terms of Service"],
  ["/manufacturer/register", "Register as a manufacturer"],
  ["/manufacturer/login", "Manufacturer login"],
  ["/pricing", "Pricing"],
];

const page = () => render(<VendorsPage />).container;

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("/vendors (EBATT-881)", () => {
  it("has one <h1>, then the four <h2> sections, and nothing deeper", () => {
    const headings = Array.from(page().querySelectorAll("h1, h2, h3, h4, h5, h6"), (h) => `${h.tagName}:${h.textContent}`);
    expect(headings).toEqual(HEADINGS);
  });

  it("ships the five paragraphs in document order", () => {
    expect(Array.from(page().querySelectorAll("p"), (p) => p.textContent)).toEqual(PARAGRAPHS);
  });

  it("links /terms, the two manufacturer routes and /pricing, in document order", () => {
    const links = Array.from(page().querySelectorAll("a"), (a) => [a.getAttribute("href"), a.textContent]);
    expect(links).toEqual(LINKS);
  });

  it("states today's facts only: no subscription, commission rate, statement or future charge", () => {
    const text = page().textContent ?? "";
    for (const banned of ["subscription", "commission rate", "statement", "future charge", "per month"]) {
      expect(text.toLowerCase(), banned).not.toContain(banned);
    }
    expect(text.split("commission").length - 1).toBe(1);
    expect(text).toContain("we do not take a commission on it");
  });

  it("exports the pinned metadata and matching OpenGraph fields", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe(TITLE);
    expect(metadata.description).toBe(WHAT_YOU_GET);
    expect(metadata.alternates?.canonical).toBe(CANONICAL);
    const og = metadata.openGraph as { title?: unknown; description?: unknown; url?: unknown } | undefined;
    expect(og?.title).toBe(TITLE);
    expect(og?.description).toBe(WHAT_YOU_GET);
    expect(og?.url).toBe(CANONICAL);
  });

  it("lists /vendors in the sitemap exactly once, as a monthly 0.6 page", async () => {
    const hits = (await sitemap()).filter((entry) => entry.url === CANONICAL);
    expect(hits).toHaveLength(1);
    expect(hits[0].changeFrequency).toBe("monthly");
    expect(hits[0].priority).toBe(0.6);
  });

  it("is a server component that renders the shared cost sentence rather than a local copy", () => {
    const source = readFileSync(resolve(process.cwd(), "src/app/vendors/page.tsx"), "utf8");
    expect(source).not.toMatch(/^\s*["']use client["']/m);
    expect(source).toContain('from "@/lib/marketing/vendor-offer"');
    expect(source).not.toContain(COST_SENTENCE);
  });

  it("is force-dynamic so the owner-managed statement switch is read per request", () => {
    expect(pageDynamic).toBe("force-dynamic");
    const source = readFileSync(resolve(process.cwd(), "src/app/vendors/page.tsx"), "utf8");
    expect(source).toContain('export const dynamic = "force-dynamic";');
  });
});

describe("/vendors with VENDOR_STATEMENTS_ENABLED (EBATT-884)", () => {
  it("adds the statement paragraph directly after WHAT_YOU_GET while the switch is on", () => {
    vi.stubEnv("VENDOR_STATEMENTS_ENABLED", "true");
    const paragraphs = Array.from(page().querySelectorAll("p"), (p) => p.textContent);
    expect(paragraphs).toEqual([
      WHAT_YOU_GET,
      STATEMENT_PARAGRAPH,
      "Free during beta",
      COST_SENTENCE,
      NO_COMMISSION,
      "Terms of Service",
    ]);
  });

  it("leaves the paragraph absent for any value other than the exact string true", () => {
    for (const value of ["TRUE", "1", "yes"]) {
      vi.stubEnv("VENDOR_STATEMENTS_ENABLED", value);
      const paragraphs = Array.from(page().querySelectorAll("p"), (p) => p.textContent);
      expect(paragraphs).toEqual(PARAGRAPHS);
      cleanup();
    }
  });
});
