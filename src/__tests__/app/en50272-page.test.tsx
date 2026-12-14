// @vitest-environment jsdom
/**
 * EBATT-823 T1–T6: /trust/en-50272-2 publishes the scope sentence, the eleven-row clause map, the
 * three disclosures and the four-entry not-modelled list, with its metadata and sitemap posture
 * pinned. T3 imports the disclosure literals from the copy module, so a copy change fails here first.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import En50272Page, { generateMetadata } from "@/app/trust/en-50272-2/page";
import sitemap from "@/app/sitemap";
import {
  APERTURE_FLOOR_NOTE,
  SAFETY_DISTANCE_CAVEAT,
  SAFETY_DISTANCE_LABEL,
  STACK_EFFECT_NOTE,
  VERIFICATION_CLAIM,
  VERIFICATION_HREF,
} from "@/lib/calculations/shared/h2-venting-copy";
import {
  CASES_INTRO,
  CASES_NOTE,
  CASE_COLUMNS,
  CASE_TABLE_CAPTION,
  CLAUSE_MAP,
  CLAUSE_MAP_CAPTION,
  CLAUSE_MAP_COLUMNS,
  DISCLOSURES,
  HEADING_CASES,
  HEADING_CLAUSE_MAP,
  HEADING_DISCLOSURES,
  HEADING_NOT_MODELLED,
  NOT_MODELLED,
  NOT_MODELLED_NOTE,
  PAGE_LEDE,
  PAGE_TITLE,
  WORKED_CASES,
} from "@/app/trust/en-50272-2/content";

const page = () => render(<En50272Page />).container;

afterEach(cleanup);

describe("/trust/en-50272-2 (EBATT-823)", () => {
  it("T1: renders one <h1> then the four <h2>s in order, and nothing deeper", () => {
    const root = page();
    const h1s = Array.from(root.querySelectorAll("h1"));
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe(PAGE_TITLE);
    expect(Array.from(root.querySelectorAll("h2"), (h) => h.textContent)).toEqual([
      HEADING_CLAUSE_MAP,
      HEADING_CASES,
      HEADING_DISCLOSURES,
      HEADING_NOT_MODELLED,
    ]);
    expect(root.querySelector("p")?.textContent).toBe(PAGE_LEDE);
    expect(root.querySelectorAll("h3, h4, h5, h6")).toHaveLength(0);
  });

  it("T2: renders the clause-map table with its caption, columns and eleven row-headed rows", () => {
    const root = page();
    const tables = root.querySelectorAll("table");
    expect(tables).toHaveLength(2);
    const table = tables[0];
    expect(table.querySelector("caption")?.textContent).toBe(CLAUSE_MAP_CAPTION);
    expect(Array.from(table.querySelectorAll("th[scope='col']"), (th) => th.textContent)).toEqual([
      ...CLAUSE_MAP_COLUMNS,
    ]);
    const rows = Array.from(table.querySelectorAll("tbody tr"));
    expect(rows).toHaveLength(11);
    rows.forEach((row, i) => {
      const expected = [CLAUSE_MAP[i].element, CLAUSE_MAP[i].clause, CLAUSE_MAP[i].status];
      expect(Array.from(row.children, (cell) => cell.textContent)).toEqual(expected);
      const heading = row.children[0];
      expect(heading.tagName).toBe("TH");
      expect(heading.getAttribute("scope")).toBe("row");
    });
  });

  it("T3: renders the three disclosures byte-equal to the shared copy module", () => {
    const root = page();
    expect(Array.from(root.querySelectorAll("dt"), (dt) => dt.textContent)).toEqual(
      DISCLOSURES.map((d) => d.label),
    );
    expect(Array.from(root.querySelectorAll("dd"), (dd) => dd.textContent)).toEqual([
      APERTURE_FLOOR_NOTE,
      STACK_EFFECT_NOTE,
      `${SAFETY_DISTANCE_LABEL}. ${SAFETY_DISTANCE_CAVEAT}`,
    ]);
  });

  it("T4: renders the four not-modelled entries in order, then the note once", () => {
    const root = page();
    expect(Array.from(root.querySelectorAll("ul li"), (li) => li.textContent)).toEqual([
      ...NOT_MODELLED,
    ]);
    const notes = Array.from(root.querySelectorAll("p")).filter(
      (p) => p.textContent === NOT_MODELLED_NOTE,
    );
    expect(notes).toHaveLength(1);
  });

  it("T5: declares the title, canonical and noindex/follow robots, and stays out of the sitemap", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe(PAGE_TITLE);
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates?.canonical).toBe("https://ebatt.ai/trust/en-50272-2");
    const entries = await sitemap();
    expect(entries.some((entry) => entry.url.includes("en-50272-2"))).toBe(false);
    expect(entries.filter((entry) => entry.url === "https://ebatt.ai/trust")).toHaveLength(1);
  });

  it("T6: both files are server components and content.ts imports only the copy module", () => {
    const pageSource = readFileSync(resolve(process.cwd(), "src/app/trust/en-50272-2/page.tsx"), "utf8");
    const contentSource = readFileSync(resolve(process.cwd(), "src/app/trust/en-50272-2/content.ts"), "utf8");
    expect(pageSource).not.toMatch(/^\s*["']use client["']/m);
    expect(contentSource).not.toMatch(/^\s*["']use client["']/m);
    const specifiers = Array.from(
      contentSource.matchAll(/\bfrom\s+["']([^"']+)["']/g),
      (match) => match[1],
    );
    expect([...new Set(specifiers)]).toEqual(["@/lib/calculations/shared/h2-venting-copy"]);
    expect(contentSource).not.toMatch(/^\s*import\s+["']/m);
    expect(contentSource).not.toContain("node:");
    expect(contentSource).not.toContain('from "react"');
    expect(contentSource).not.toContain('from "next');
    expect(contentSource).not.toContain("server-only");
  });

  it("T7: renders the ten-case table after the clause map with its caption, columns and rows", () => {
    const root = page();
    const table = root.querySelectorAll("table")[1];
    expect(table).toBeTruthy();
    expect(table.querySelector("caption")?.textContent).toBe(CASE_TABLE_CAPTION);
    expect(Array.from(table.querySelectorAll("th[scope='col']"), (th) => th.textContent)).toEqual([
      ...CASE_COLUMNS,
    ]);
    const rows = Array.from(table.querySelectorAll("tbody tr"));
    expect(rows).toHaveLength(10);
    rows.forEach((row, i) => {
      const c = WORKED_CASES[i];
      const expected = [c.id, c.battery, c.charge, c.cells, c.capacity, c.gasCurrent, c.q, c.aperture, c.distance, c.beforeFix, c.production];
      expect(Array.from(row.children, (cell) => cell.textContent)).toEqual(expected);
      const heading = row.children[0];
      expect(heading.tagName).toBe("TH");
      expect(heading.getAttribute("scope")).toBe("row");
    });
  });

  it("T8: pins both production columns and the d column values", () => {
    const root = page();
    const table = root.querySelectorAll("table")[1];
    const rows = Array.from(table.querySelectorAll("tbody tr"));
    expect(rows.map((row) => row.children[9].textContent)).toEqual([
      "match", "match", "match", "match", "match", "match", "match", "match",
      "Q 18.4, A 515.2", "Q 0.1, A 100",
    ]);
    expect(rows.map((row) => row.children[10].textContent)).toEqual(
      Array.from({ length: 10 }, () => "Q, A and d match"),
    );
    expect(rows.map((row) => row.children[8].textContent)).toEqual([
      "134", "168", "457", "492", "710", "363", "866", "288", "620", "229",
    ]);
  });

  it("T9: renders the four <h2>s in order and the case intro and note as paragraphs", () => {
    const root = page();
    expect(Array.from(root.querySelectorAll("h2"), (h) => h.textContent)).toEqual([
      HEADING_CLAUSE_MAP,
      HEADING_CASES,
      HEADING_DISCLOSURES,
      HEADING_NOT_MODELLED,
    ]);
    const paragraphs = Array.from(root.querySelectorAll("p"), (p) => p.textContent);
    expect(paragraphs.filter((text) => text === CASES_INTRO)).toHaveLength(1);
    expect(paragraphs.filter((text) => text === CASES_NOTE)).toHaveLength(1);
  });

  it("T10: the lede states the badge claim once and the canonical is the published href", async () => {
    const metadata = await generateMetadata();
    const root = page();
    const ledeText = root.querySelector("p")?.textContent ?? "";
    expect(ledeText.split(VERIFICATION_CLAIM)).toHaveLength(2); // exactly once
    expect(VERIFICATION_CLAIM).toBe("Calculated per EN 50272-2:2001 — verified against 10 worked cases");
    expect(VERIFICATION_HREF).toBe("https://ebatt.ai/trust/en-50272-2");
    expect(metadata.alternates?.canonical).toBe(VERIFICATION_HREF);
  });
});
