// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// EBATT-995 Sprint 5: generateMetadata calls @/lib/seo/metadata, which imports "server-only" and,
// for the canonical, the real request brand (headers → default tenant on ebatt.ai).
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import TypicalOrderOfDocumentsPage, { generateMetadata } from "@/app/guides/typical-order-of-documents/page";
import sitemap from "@/app/sitemap";
import { TYPICAL_ORDER_OF_DOCUMENTS } from "@/lib/legal/order-of-documents";

/**
 * EBATT-869. The public guidance page renders the one exported constant and nothing else. The
 * literals are pinned here on purpose: importing the expected text from the constant would pin
 * nothing. A copy change edits the constant, this test and the probe together.
 */

const TITLE = "Typical order of documents for an equipment purchase";
const DESCRIPTION =
  "A typical order of documents for an equipment purchase: which document applies when two disagree, and the rules that go with the order.";
const LEDE =
  "A typical order. It shows which document usually applies when two of them disagree.";
const CANONICAL = "https://ebatt.ai/guides/typical-order-of-documents";
const MANDATORY_LAW_NOTE =
  "Laws and codes that are mandatory where the equipment is made, shipped or installed always apply. Nothing in this order overrides them.";
const CONFLICT_RULE =
  "Otherwise, if two documents disagree, the one higher in this list applies.";
const DEVIATION_RULE =
  "A deviation or schedule changes the terms on liability, indemnity, warranty or intellectual property only if it names the clause it changes.";
const WARRANTY_RULE =
  "A longer warranty in the deviations must name the warranty clause it changes.";
const LAST_RANK_RULE =
  "A vendor's promise that is in neither the deviations nor the purchase order ranks with the vendor's own documents, at the bottom of this list.";
const NOT_LEGAL_ADVICE =
  "This is general guidance, not legal advice. Companies rank documents differently. The signed contract decides.";
const LABELS = [
  "Purchase order changes signed after award (the latest first)",
  "Agreed clarifications and deviations, including the vendor's better guarantees",
  "Purchase order and its schedules: scope, tag list, quantities, price, payment and delivery only",
  "Special conditions of purchase",
  "General terms and conditions",
  "Equipment datasheets and drawings, even when attached to a requisition",
  "Project specifications, even when attached to a requisition",
  "Company standards and codes the Buyer chose",
  "The vendor's technical proposal: accepted technical pages only",
  "The vendor's standard product specifications, only to fill gaps",
];
const PAGE_SOURCE = "src/app/guides/typical-order-of-documents/page.tsx";

const page = () => render(<TypicalOrderOfDocumentsPage />).container;
const occurrences = (text: string, needle: string): number => text.split(needle).length - 1;

afterEach(cleanup);

describe("/guides/typical-order-of-documents (EBATT-869)", () => {
  it("has exactly one <h1>, whose text is the constant's title", () => {
    const headings = Array.from(page().querySelectorAll("h1"), (h) => h.textContent);
    expect(headings).toEqual([TITLE]);
    expect(headings[0]).toBe(TYPICAL_ORDER_OF_DOCUMENTS.title);
  });

  it("has exactly one <ol> with ten <li> items, in the settled order", () => {
    const lists = page().querySelectorAll("ol");
    expect(lists).toHaveLength(1);
    expect(Array.from(lists[0].querySelectorAll("li"), (li) => li.textContent)).toEqual(LABELS);
  });

  it("renders the mandatory-law note, the conflict rule and the three rules once each", () => {
    const text = page().textContent ?? "";
    for (const sentence of [MANDATORY_LAW_NOTE, CONFLICT_RULE, DEVIATION_RULE, WARRANTY_RULE, LAST_RANK_RULE]) {
      expect(occurrences(text, sentence), sentence).toBe(1);
    }
  });

  it("renders the not-legal-advice sentence once, with its two limits", () => {
    const text = page().textContent ?? "";
    expect(occurrences(text, NOT_LEGAL_ADVICE)).toBe(1);
    expect(text).toContain("Companies rank documents differently");
    expect(text).toContain("The signed contract decides");
  });

  it("renders the amendment-3 lede once", () => {
    const text = page().textContent ?? "";
    expect(occurrences(text, LEDE)).toBe(1);
  });

  it("exports the pinned metadata and matching OpenGraph fields", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe(TITLE);
    expect(metadata.description).toBe(DESCRIPTION);
    expect(metadata.alternates?.canonical).toBe(CANONICAL);
    const og = metadata.openGraph as { title?: unknown; description?: unknown; url?: unknown } | undefined;
    expect(og?.title).toBe(TITLE);
    expect(og?.description).toBe(DESCRIPTION);
    expect(og?.url).toBe(CANONICAL);
  });

  it("lists the page in the sitemap exactly once and keeps /trust there once", async () => {
    const entries = await sitemap();
    const hits = entries.filter((entry) => entry.url === CANONICAL);
    expect(hits).toHaveLength(1);
    expect(hits[0].changeFrequency).toBe("yearly");
    expect(hits[0].priority).toBe(0.5);
    expect(entries.filter((entry) => entry.url === "https://ebatt.ai/trust")).toHaveLength(1);
  });

  it("is a server component that renders the constant rather than a local copy", () => {
    const source = readFileSync(resolve(process.cwd(), PAGE_SOURCE), "utf8");
    expect(source).not.toMatch(/^\s*["']use client["']/m);
    expect(source).toContain('from "@/lib/legal/order-of-documents"');
    for (const label of LABELS) {
      expect(source, label).not.toContain(label);
    }
  });

  it("does not say 'section 7A' in its metadata", async () => {
    const metadata = await generateMetadata();
    expect(JSON.stringify(metadata)).not.toMatch(/section\s*7A/i);
  });
});
