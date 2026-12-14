// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import AboutPage, { generateMetadata } from "@/app/about/page";

// EBATT-577. Plan appendix §8 as corrected by APPENDIX-CORRECTIONS-2026-10-03.md §8a and §8b, and
// the plan's decision-D4 sentence, spelled out here on purpose: importing them from the page would
// pin nothing. A copy change is a plan change and edits both files. Never spell an alternative of
// the superlative guard's pattern in this file: the guard walks src/__tests__/ as well, and SELF is
// its only exclusion.
const NARRATIVE = [
  "eBatt is built by Vanya Smythe, an electrical design and project engineer with more than thirty years in DC power systems, four of them as ABB's sole global specialist in standby DC and AC UPS. It exists because of work he did by hand for three decades: IEEE 485 duty cycles, ventilation to EN 50272-2, and finding a battery in a catalogue nobody can search. A computer should have been doing that, in a way an engineer can audit.",
  "The company behind it is eBatt Limited, a New Zealand company, number 9471791. It owns the platform and the brand, and it is the contracting party on every licence. It is one person, and says so. The open licence, the adjudication record and the roadmap are all built so that nothing here depends on that staying true.",
];
const D4 =
  "Inside a project, IEEE 485 sizing, hydrogen venting and the DC system configurator open with the project's values, and a document uploaded in the Assistant is filed to the project.";
const CONTACT = ["Licensing — licensing@ebatt.ai", "Everything else — info@ebatt.ai"];

const page = () => render(<AboutPage />).container;

afterEach(cleanup);

describe("/about (EBATT-577)", () => {
  it("has one <h1>, then the Contact <h2>, and nothing deeper", () => {
    const headings = Array.from(page().querySelectorAll("h1, h2, h3, h4, h5, h6"), (h) => `${h.tagName}:${h.textContent}`);
    expect(headings).toEqual(["H1:About", "H2:Contact"]);
  });

  it("ships every paragraph byte for byte, in order, with the D4 sentence once", () => {
    expect(Array.from(page().querySelectorAll("p"), (p) => p.textContent)).toEqual([...NARRATIVE, D4, ...CONTACT]);
  });

  it("renders no other text: the page is its headings and paragraphs, in order", () => {
    expect(page().textContent).toBe(["About", ...NARRATIVE, D4, "Contact", ...CONTACT].join(""));
  });

  it("links the two contact addresses by mailto, and bolds only the company name", () => {
    const root = page();
    expect(Array.from(root.querySelectorAll("a"), (a) => [a.getAttribute("href"), a.textContent])).toEqual([
      ["mailto:licensing@ebatt.ai", "licensing@ebatt.ai"],
      ["mailto:info@ebatt.ai", "info@ebatt.ai"],
    ]);
    expect(Array.from(root.querySelectorAll("strong"), (s) => s.textContent)).toEqual(["eBatt Limited"]);
  });

  it("has no security address (§8a), no superseded §8b wording, and none of the banned words", () => {
    const text = page().textContent ?? "";
    expect(text).not.toMatch(/security@/i);
    expect(text).not.toMatch(/\bThe move to an open licence\b|published adjudication record/);
    expect(text).not.toMatch(/\bis open[- ]source\b/i);
    expect(text).not.toContain("®");
    expect(text).not.toMatch(/\b(?:seamless|unified|end-to-end)\b/i);
  });

  it("carries the appendix title and meta description, and the canonical URL", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe("About");
    expect(metadata.description).toBe("Who builds eBatt, where, and under what company.");
    expect(metadata.alternates?.canonical).toBe("https://ebatt.ai/about");
  });

  it("is a server component: page.tsx has no 'use client' directive", () => {
    const source = readFileSync(resolve(process.cwd(), "src/app/about/page.tsx"), "utf8");
    expect(source).not.toMatch(/^\s*["']use client["']/m);
  });
});
