// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { PUBLIC_REPOSITORY_URL } from "@/lib/marketing/public-repository";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import OpenSourcePage, { generateMetadata } from "@/app/open-source/page";
import {
  CANONICAL, CAPTION, CAPTIONS, DESCRIPTION, HEADINGS, IMAGES, LINKS, LIST_ITEMS, NARROW_IMAGES, PARAGRAPHS, TABLE,
  TITLE,
} from "../../../scripts/lib/open-source-page-copy";

// EBATT-574, rewritten for issue #3381. The expected copy lives in scripts/lib so that this test
// and the runtime probe read one list; the page never imports it, or the comparison would pin
// nothing. Never spell an alternative of the superlative guard's pattern in this file: the guard
// walks src/__tests__/ as well, and SELF is its only exclusion.
const DIR = resolve(process.cwd(), "src/app/open-source");
const sources = () => readdirSync(DIR).map((name) => [name, readFileSync(resolve(DIR, name), "utf8")] as const);
const page = () => render(<OpenSourcePage />).container;
const texts = (selector: string) => Array.from(page().querySelectorAll(selector), (el) => el.textContent);

afterEach(cleanup);

describe("/open-source (EBATT-574, #3381)", () => {
  it("has one <h1> and the ruled headings under it, in order", () => {
    const headings = Array.from(page().querySelectorAll("h1, h2, h3, h4, h5, h6"), (h) => `${h.tagName}:${h.textContent}`);
    expect(headings).toEqual(HEADINGS);
  });

  it("ships every paragraph and list item byte for byte, in order", () => {
    expect(texts("p")).toEqual(PARAGRAPHS);
    cleanup();
    expect(texts("li")).toEqual(LIST_ITEMS);
  });

  it("ships the comparison table with <th scope> on every heading cell", () => {
    const root = page();
    const rows = Array.from(root.querySelectorAll("table tr"), (tr) =>
      Array.from(tr.children, (c) => `${c.tagName}/${c.getAttribute("scope") ?? ""}:${c.textContent}`),
    );
    expect(rows).toEqual(TABLE);
    expect(root.querySelector("table caption")?.textContent).toBe(CAPTION);
  });

  it("links exactly the ruled targets, in order", () => {
    const links = Array.from(page().querySelectorAll("a"), (a) => [a.getAttribute("href"), a.textContent]);
    expect(links).toEqual(LINKS);
  });

  it("shows the two diagrams and five screenshots, each described, sized and linked to its own file", () => {
    const root = page();
    const images = Array.from(root.querySelectorAll("img"));
    expect(images.map((img) => [img.getAttribute("src"), img.alt])).toEqual(IMAGES);
    for (const img of images) {
      expect(img.width * img.height, img.src).toBeGreaterThan(0);
      expect(img.closest("a")?.getAttribute("href")).toBe(img.getAttribute("src"));
    }
    expect(Array.from(root.querySelectorAll("figcaption"), (c) => c.textContent)).toEqual(CAPTIONS);
    const narrow = Array.from(root.querySelectorAll("source"), (el) => el.getAttribute("srcset"));
    expect(narrow).toEqual(NARROW_IMAGES);
    for (const file of [...IMAGES.map(([src]) => src), ...NARROW_IMAGES]) {
      expect(existsSync(resolve(process.cwd(), `public${file}`)), file).toBe(true);
    }
  });

  it("says the code is open source, links to its repository and no longer announces an opening", () => {
    const root = page();
    const text = root.textContent ?? "";
    expect(text).toContain("The engineering core of eBatt is open source");
    expect(text).not.toMatch(/opens in December|not public yet|will publish/);
    const github = Array.from(root.querySelectorAll('a[href*="github.com"]'), (a) => a.getAttribute("href"));
    expect(github).toEqual([PUBLIC_REPOSITORY_URL, PUBLIC_REPOSITORY_URL, "https://github.com/No-Smoke/ivans-workflow"]);
  });

  it("expands each abbreviation where it first appears", () => {
    const text = page().textContent ?? "";
    for (const [short, long] of [
      ["AGPL", "GNU Affero General Public License (AGPL)"],
      ["IEEE", "Institute of Electrical and Electronics Engineers (IEEE)"],
      ["ee/", "enterprise edition directory, ee/"],
      ["IWO-DBOS", "IWO-DBOS, the orchestrator"],
      ["PRD", "Product Requirements Document (PRD)"],
      ["OEMs", "original equipment manufacturers (OEMs)"],
    ]) {
      expect(text.toLowerCase(), short).toContain(long.toLowerCase());
    }
  });

  it("keeps the true ee/ contents and the price, and none of the retired or banned words", () => {
    const text = page().textContent ?? "";
    expect(text).toContain("today it holds one feature, quote acceptance");
    expect(text).toContain("US$33,000 per year for each instance");
    for (const gone of ["tenancy administration", "commission routing", "13,000", "From US$", "®"]) {
      expect(text).not.toContain(gone);
    }
    expect(text).not.toMatch(/\bnamed\s+users\b/);
    expect(text).not.toMatch(/\b(?:seamless|unified|end-to-end)\b/i);
  });

  it("carries the ruled title, meta description and canonical URL", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe(TITLE);
    expect(metadata.description).toBe(DESCRIPTION);
    expect(metadata.alternates?.canonical).toBe(CANONICAL);
  });

  it("is server components throughout, and never imports its own expected copy", () => {
    for (const [name, source] of sources()) {
      expect(source, name).not.toMatch(/^\s*["']use client["']/m);
      expect(source, name).not.toMatch(/from\s+["'][^"']*open-source-page-copy/);
    }
  });
});
