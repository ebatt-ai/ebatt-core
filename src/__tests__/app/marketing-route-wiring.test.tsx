// @vitest-environment jsdom
import { beforeEach, describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import Footer from "@/components/layout/Footer";
import sitemap from "@/app/sitemap";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import MethodologyPage from "@/app/methodology/page";

// EBATT-586 (programme eboss-site-2026-10, item P07). The labels, their order and the copyright line
// are the programme's approved copy, spelled out here on purpose: importing them from Footer.tsx would
// pin nothing. A copy change is a plan change and edits both files.
const PROJECT_LINKS = [
  ["/features", "Features"],
  ["/open-source", "Open source"],
  ["/commercial-licence", "Commercial licence"],
  ["/pricing", "Pricing"],
  ["/trust", "Trust the numbers"],
  ["/methodology/adr", "Adjudication records"],
  ["/about", "About"],
];
const QUICK_LINKS = [
  ["/", "Home"],
  ["/tools/ieee-485-battery-sizing", "IEEE 485 Battery Sizing"],
  ["/tools/hydrogen-venting-calculator", "Hydrogen Venting"],
  ["/tools/dc-system-configurator", "DC System Configurator"],
  ["/methodology", "Methodology"],
  ["/acknowledgments", "Acknowledgments"],
];
const copyright = (year: number) =>
  `© ${year} eBatt Limited. The engineering core is open source under the AGPL.`;
const BASE = "https://ebatt.ai";
const EXISTING_PATHS = ["", "/tools/ieee-485-battery-sizing", "/tools/hydrogen-venting-calculator",
  "/tools/dc-system-configurator", "/hybrid-calculator", "/tools", "/contact", "/methodology", "/acknowledgments"];

const linksIn = (el: Element) =>
  Array.from(el.querySelectorAll("a"), (a) => [a.getAttribute("href"), a.textContent?.trim()]);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Footer (EBATT-586)", () => {
  it("adds 'The project' column holding exactly the seven routes, in order", () => {
    const { getByRole } = render(<Footer />);
    expect(linksIn(getByRole("navigation", { name: "The project" }))).toEqual(PROJECT_LINKS);
  });

  it("leaves the Quick Links column exactly as it was", () => {
    const { getByRole } = render(<Footer />);
    const nav = getByRole("heading", { name: "Quick Links" }).nextElementSibling;
    expect(nav?.tagName).toBe("NAV");
    expect(linksIn(nav as Element)).toEqual(QUICK_LINKS);
  });

  it("points the bottom legal links at /privacy and /terms (EBATT-865)", () => {
    const { container } = render(<Footer />);
    const legal = linksIn(container).filter(
      ([href]) => href === "/privacy" || href === "/terms",
    );
    const expected = [
      ["/privacy", "Privacy Policy"],
      ["/terms", "Terms of Service"],
    ];
    expect(legal).toEqual(expected);
    expect(container.querySelectorAll('a[href="#"]')).toHaveLength(0);
  });

  it("names eBatt Limited in the copyright line, with the computed year", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2031-06-15T12:00:00Z"));
    const text = render(<Footer />).container.textContent ?? "";
    expect(text).toContain(copyright(2031));
    expect(text).not.toContain("All rights reserved");
  });
});

describe("sitemap (EBATT-586)", () => {
  let entries: Awaited<ReturnType<typeof sitemap>>;
  let urls: string[];

  beforeEach(async () => {
    entries = await sitemap();
    urls = entries.map((entry) => entry.url);
  });

  it("lists each of the seven routes exactly once", () => {
    for (const [path] of PROJECT_LINKS) {
      expect(urls.filter((url) => url === `${BASE}${path}`), path).toHaveLength(1);
    }
  });

  it("keeps every existing entry, /methodology included", () => {
    expect(urls).toEqual(expect.arrayContaining(EXISTING_PATHS.map((path) => `${BASE}${path}`)));
  });

  it("lists /hybrid-calculator exactly once, as a monthly calculator page (FT_M3)", () => {
    const hits = entries.filter((entry) => entry.url === `${BASE}/hybrid-calculator`);
    expect(hits).toHaveLength(1);
    expect(hits[0].changeFrequency).toBe("monthly");
    expect(hits[0].priority).toBe(0.9);
  });

  it("lists /features once as a monthly marketing page and keeps /features/issues out (EBATT-933)", () => {
    const hits = entries.filter((entry) => entry.url === `${BASE}/features`);
    expect(hits).toHaveLength(1);
    expect(hits[0].changeFrequency).toBe("monthly");
    expect(hits[0].priority).toBe(0.6);
    expect(urls).not.toContain(`${BASE}/features/issues`);
  });

  it("lists /privacy and /terms exactly once each, as yearly legal pages (EBATT-865)", () => {
    for (const path of ["/privacy", "/terms"]) {
      const hits = entries.filter((entry) => entry.url === `${BASE}${path}`);
      expect(hits, path).toHaveLength(1);
      expect(hits[0].changeFrequency, path).toBe("yearly");
      expect(hits[0].priority, path).toBe(0.3);
    }
  });
});

describe("/methodology (EBATT-586)", () => {
  it("links the adjudication records index exactly once", () => {
    const { container } = render(<MethodologyPage />);
    const hits = linksIn(container).filter(([href]) => href === "/methodology/adr");
    expect(hits).toEqual([["/methodology/adr", "Adjudication records"]]);
  });
});
