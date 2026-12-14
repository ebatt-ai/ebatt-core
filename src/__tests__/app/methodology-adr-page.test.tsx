// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import AdrIndexPage, { generateMetadata } from "@/app/methodology/adr/page";
import { ADR_IEEE485_METHOD_SLUGS, ADR_RECORDS, type AdrIndexRow } from "@/lib/marketing/generated-adr-content";
import { isAdrRecordFile } from "../../../scripts/lib/adr-records";

// EBATT-578 §4.6. The page's copy is spelled out here on purpose: importing it from the page would
// pin nothing. Record titles are never spelled; they come from ADR_RECORDS.
const TITLE = "Adjudication records";
const DESCRIPTION = "Every contested reading of a standard in eBatt, with its reasoning, published in full.";
const CANONICAL = "https://ebatt.ai/methodology/adr";
const LEDE = "Where a standard admits more than one reading, this is the reading eBatt implements, and why.";
const GROUP_LABEL = "IEEE 485 method";
const PAGE = "src/app/methodology/adr/page.tsx";
const MODULE = "src/lib/marketing/generated-adr-content.ts";

const isMethod = (r: AdrIndexRow): boolean => ADR_IEEE485_METHOD_SLUGS.includes(r.slug);
const methodRows = ADR_RECORDS.filter(isMethod);
const otherRows = ADR_RECORDS.filter((r) => !isMethod(r));

/** One row's cells as TAG/scope:text. */
const cells = (tr: Element): string[] =>
  Array.from(tr.children, (c) => `${c.tagName}/${c.getAttribute("scope") ?? ""}:${c.textContent}`);
const expectedRow = (r: AdrIndexRow): string[] =>
  [`TH/row:ADR-${r.number}`, `TD/:${r.title}`, `TD/:${r.statusSummary}`, `TD/:${r.date ?? ""}`];

const page = (): HTMLElement => render(<AdrIndexPage />).container;
/** Body rows in table order, the rowgroup label row excluded. */
const bodyRows = (root: Element): Element[] =>
  Array.from(root.querySelectorAll("tbody tr")).filter((tr) => !tr.querySelector('th[scope="rowgroup"]'));

afterEach(cleanup);

describe("/methodology/adr (EBATT-578)", () => {
  it("has one <h1>, no deeper heading, and the lede as its first paragraph", () => {
    const root = page();
    expect(Array.from(root.querySelectorAll("h1"), (h) => h.textContent)).toEqual([TITLE]);
    expect(root.querySelectorAll("h2, h3, h4, h5, h6")).toHaveLength(0);
    expect(root.querySelector("p")?.textContent).toBe(LEDE);
  });

  it("renders one table: method group first under its label, every other record after it", () => {
    const root = page();
    expect(root.querySelectorAll("table")).toHaveLength(1);
    const caption = root.querySelector("caption");
    expect(caption?.textContent).toBe(TITLE);
    expect(caption?.classList).toContain("sr-only");
    expect(Array.from(root.querySelectorAll("thead th"), (th) => `TH/${th.getAttribute("scope")}:${th.textContent}`))
      .toEqual(["TH/col:Number", "TH/col:Title", "TH/col:Status", "TH/col:Date"]);
    const [first, second] = Array.from(root.querySelectorAll("tbody"), (b) => Array.from(b.rows, cells));
    expect(first[0]).toEqual([`TH/rowgroup:${GROUP_LABEL}`]);
    expect(first.slice(1)).toEqual(methodRows.map(expectedRow));
    expect(second).toEqual(otherRows.map(expectedRow));
  });

  it("lists every record file in adr/, both ADR-012 records included", () => {
    const rows = bodyRows(page());
    const files = readdirSync(resolve(process.cwd(), "adr")).filter(isAdrRecordFile);
    expect(rows).toHaveLength(ADR_RECORDS.length);
    expect(rows).toHaveLength(files.length);
    const titles = rows.map((tr) => tr.children[1].textContent);
    for (const slug of ["ADR-012-battery-multi-tenancy", "ADR-012-cosmic-ui-design-system"]) {
      const record = ADR_RECORDS.find((r) => r.slug === slug);
      expect(record).toBeDefined();
      expect(titles).toContain(record?.title);
    }
  });

  it("links exactly the rendered records to their detail pages, in table order", () => {
    const links = Array.from(page().querySelectorAll("table a"), (a) => [a.getAttribute("href"), a.textContent]);
    const expected = [...methodRows, ...otherRows].filter((r) => r.rendered);
    expect(expected.length).toBeGreaterThan(0);
    expect(links).toEqual(expected.map((r) => [`/methodology/adr/${r.slug}`, r.title]));
  });

  it("carries the title, description and canonical URL in its metadata", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe(TITLE);
    expect(metadata.description).toBe(DESCRIPTION);
    expect(metadata.alternates?.canonical).toBe(CANONICAL);
  });

  it("is imported by no client module (the generated module must not ship as JavaScript)", () => {
    const tracked = execFileSync("git", ["ls-files", "src"], { encoding: "utf8" }).split("\n").filter(Boolean);
    const importers = tracked.filter(
      (f) => f !== MODULE && readFileSync(resolve(process.cwd(), f), "utf8").includes("generated-adr-content"),
    );
    expect(importers).toContain(PAGE);
    for (const f of importers) {
      expect(readFileSync(resolve(process.cwd(), f), "utf8"), f).not.toMatch(/^\s*["']use client["']/m);
    }
  });
});
