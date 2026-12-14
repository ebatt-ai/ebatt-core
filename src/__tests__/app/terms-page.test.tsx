// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import TermsPage, { generateMetadata } from "@/app/terms/page";

/**
 * EBATT-865. The approved copy in docs/legal/2026-12-03-terms-of-service-draft.md above its
 * "## Review notes (not for publication)" boundary, as published on /terms. A copy change is a
 * programme change and edits both the draft and the page; never edit the approved words to make
 * this test pass.
 */

const HEADINGS = [
  "1. Who you are dealing with",
  "2. What eBatt.ai does, and what it does not do",
  "3. Your account",
  "4. Prices, credits and payment",
  "5. Buyers, vendors and manufacturers",
  "6. Your content",
  "7. Acceptable use",
  "8. Our software and brand",
  "9. Availability and changes to the service",
  "10. Liability",
  "11. Ending",
  "12. Changes to these terms",
  "13. Law",
  "14. Contact",
];

const BINDING_SENTENCES = [
  "eBatt.ai is run by eBatt Limited, a New Zealand company (number 9471791)",
  "New Zealand law governs these terms, and the New Zealand courts decide any dispute.",
  "They may also see your name and company",
];

const LINKS = [
  ["/privacy", "Privacy Policy"],
  ["/trust", "Trust the numbers"],
  ["/pricing", "Pricing"],
  ["/open-source", "Open source"],
  ["/commercial-licence", "Commercial licence"],
];

const page = () => render(<TermsPage />).container;

afterEach(cleanup);

describe("/terms (EBATT-865)", () => {
  it("has one <h1>, then the fourteen <h2> sections in order, and no <h3>", () => {
    const root = page();
    expect(Array.from(root.querySelectorAll("h1"), (h) => h.textContent)).toEqual(["Terms of Service"]);
    const headings = Array.from(root.querySelectorAll("h1, h2, h3, h4, h5, h6"), (h) => `${h.tagName}:${h.textContent}`);
    expect(headings).toEqual(["H1:Terms of Service", ...HEADINGS.map((heading) => `H2:${heading}`)]);
    expect(root.querySelectorAll("h3")).toHaveLength(0);
  });

  it("renders 'Last updated 3 December 2026' exactly once", () => {
    const text = page().textContent ?? "";
    expect(text.match(/Last updated 3 December 2026/g) ?? []).toHaveLength(1);
  });

  it("carries every binding sentence", () => {
    const text = page().textContent ?? "";
    for (const sentence of BINDING_SENTENCES) {
      expect(text, sentence).toContain(sentence);
    }
  });

  it("renders exactly the five approved links, in order", () => {
    const anchors = Array.from(page().querySelectorAll("a"), (a) => [
      a.getAttribute("href"),
      a.textContent?.trim(),
    ]);
    expect(anchors).toEqual(LINKS);
  });

  it("exposes the terms version on a data attribute", () => {
    const root = page();
    expect(root.querySelector('[data-terms-version="terms@1"]')).not.toBeNull();
  });

  it("exports the approved metadata", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe("Terms of Service");
    expect(metadata.description).toBe(
      "The terms on which eBatt.ai is offered: accounts, credits, acceptable use, liability and governing law.",
    );
    expect(metadata.alternates?.canonical).toBe("https://ebatt.ai/terms");
  });

  it("renders no review-note text and no markdown artefacts", () => {
    const root = page();
    const text = root.textContent ?? "";
    for (const forbidden of ["Review notes", "Effective [publication date]", "Status: draft", "**", "]("]) {
      expect(text, forbidden).not.toContain(forbidden);
    }
    expect(root.innerHTML).not.toContain("](");
    expect(root.innerHTML).not.toContain("**");
  });

  it("is a server component: page.tsx has no 'use client' directive", () => {
    const source = readFileSync(resolve(process.cwd(), "src/app/terms/page.tsx"), "utf8");
    expect(source).not.toMatch(/^\s*["']use client["']/m);
  });
});
