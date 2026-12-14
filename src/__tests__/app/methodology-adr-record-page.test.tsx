// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import type { ReactElement } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// EBATT-995 Sprint 5: generateMetadata calls @/lib/seo/metadata, which imports "server-only" and,
// for the canonical, the real request brand (headers → default tenant on ebatt.ai).
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import AdrRecordPage, { generateMetadata } from "@/app/methodology/adr/[slug]/page";
import { ADR_BODIES, ADR_IEEE485_METHOD_SLUGS, ADR_RECORDS } from "@/lib/marketing/generated-adr-content";

// EBATT-578 §4.7. The note and back-link copy are spelled out here on purpose: importing them from
// the page would pin nothing. Record titles and headings are never spelled; they come from ADR_BODIES.
// next/navigation is NOT mocked: case 3 asserts on the real notFound() error.
const NOTE = "Working comments in the source record are not rendered here.";
const BACK = "Adjudication records";
const INDEX = "/methodology/adr";
const ADR_028 = "ADR-028-kt-symbol-and-temperature-clause";
const FENCE = /^\s*(```|~~~)/;

const page = async (slug: string): Promise<ReactElement> => AdrRecordPage({ params: Promise.resolve({ slug }) });
const rendered = async (slug: string): Promise<HTMLElement> => render(await page(slug)).container;

/** The record's `## ` lines outside code fences, read from adr/ itself. */
function sourceH2Count(slug: string): number {
  let fenced = false;
  let count = 0;
  for (const line of readFileSync(resolve(process.cwd(), "adr", `${slug}.md`), "utf8").split("\n")) {
    if (FENCE.test(line)) fenced = !fenced;
    else if (!fenced && /^## /.test(line)) count += 1;
  }
  return count;
}

afterEach(cleanup);

describe("/methodology/adr/[slug] (EBATT-578)", () => {
  it.each(ADR_IEEE485_METHOD_SLUGS)("renders %s with one <h1> and the source's section headings", async (slug) => {
    const root = await rendered(slug);
    expect(Array.from(root.querySelectorAll("h1"), (h) => h.textContent)).toEqual([ADR_BODIES[slug].heading]);
    const body = root.querySelector("[data-adr-body]");
    expect(body).not.toBeNull();
    expect(body?.querySelectorAll("h2")).toHaveLength(sourceH2Count(slug));
    if (slug === ADR_028) {
      expect(Array.from(body?.querySelectorAll("h2") ?? [], (h) => h.textContent))
        .toEqual(["Context", "Decision", "Consequences", "Alternatives Considered", "References"]);
    }
  });

  it.each(ADR_IEEE485_METHOD_SLUGS)("places the comments note, then the back link, after the body of %s", async (slug) => {
    const root = await rendered(slug);
    const notes = Array.from(root.querySelectorAll("p")).filter((p) => p.textContent === NOTE);
    expect(notes).toHaveLength(1);
    const body = root.querySelector("[data-adr-body]") as Element;
    const back = root.querySelector(`p a[href="${INDEX}"]`);
    expect(back?.textContent).toBe(BACK);
    const backP = back?.closest("p") as Element;
    expect(body.compareDocumentPosition(notes[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notes[0].compareDocumentPosition(backP) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const outside = Array.from(root.querySelectorAll("a")).filter((a) => !body.contains(a));
    expect(outside.map((a) => a.getAttribute("href"))).toEqual([INDEX]);
  });

  it("calls notFound() for unknown, unrendered, bare-number and prototype-key slugs", async () => {
    const unrendered = ADR_RECORDS.find((r) => !r.rendered)?.slug;
    expect(unrendered).toBeDefined();
    for (const slug of ["ADR-999-not-a-record", unrendered as string, "012", "__proto__", "constructor"]) {
      await expect(page(slug), slug).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    }
  });

  it("gives a rendered record its heading and canonical URL as metadata, and an unknown slug none", async () => {
    const slug = ADR_IEEE485_METHOD_SLUGS[0];
    const meta = await generateMetadata({ params: Promise.resolve({ slug }) });
    expect(meta.title).toBe(ADR_BODIES[slug].heading);
    expect(meta.alternates?.canonical).toBe(`https://ebatt.ai/methodology/adr/${slug}`);
    expect(await generateMetadata({ params: Promise.resolve({ slug: "012" }) })).toEqual({});
  });
});
