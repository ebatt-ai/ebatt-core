// @vitest-environment jsdom
/**
 * EBATT-968 (TM_S5) — the home page's "What engineers say" section (§8.1 cases 13–18).
 * The async Server Component is awaited directly; the real TestimonialCard is kept so the
 * ticked-and-proven rule and its label are exercised, not mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const mocks = vi.hoisted(() => ({ getHomeTestimonials: vi.fn() }));
vi.mock("@/lib/testimonials/public", () => ({
  getHomeTestimonials: mocks.getHomeTestimonials,
}));

import type { PublicTestimonial } from "@/lib/testimonials/public";
import WhatEngineersSay from "../WhatEngineersSay";

const HEADING = "What engineers say";
const SELECTION = "A selection of what people using eBatt.ai have told us.";

function testimonial(overrides: Partial<PublicTestimonial> = {}): PublicTestimonial {
  return {
    id: "t1",
    body: "the IEEE 485 sizing walked me through every factor",
    byline: "J. Smith, Australia",
    featuresTicked: ["ieee485"],
    featuresProven: ["ieee485"],
    ...overrides,
  };
}

async function renderSection(): Promise<HTMLElement> {
  const element = await WhatEngineersSay();
  expect(element).not.toBeNull();
  return render(element).container;
}

beforeEach(() => {
  mocks.getHomeTestimonials.mockReset();
});

afterEach(cleanup);

describe("WhatEngineersSay (EBATT-968)", () => {
  it("should return null when the selection is empty (case 13)", async () => {
    mocks.getHomeTestimonials.mockResolvedValue([]);
    await expect(WhatEngineersSay()).resolves.toBeNull();
  });

  it("should render the exact heading, the exact selection line and three cards (case 14)", async () => {
    mocks.getHomeTestimonials.mockResolvedValue([
      testimonial({ id: "a" }),
      testimonial({ id: "b", body: "sized a 48 V string in ten minutes" }),
      testimonial({ id: "c", body: "the venting result showed me where the fan goes" }),
    ]);
    const container = await renderSection();
    const heading = container.querySelector("h2");
    expect(heading?.textContent).toBe(HEADING);
    expect(container.textContent).toContain(SELECTION);
    expect(container.querySelectorAll("figure")).toHaveLength(3);
  });

  it("should label one section by one h2 with the documented id (case 15)", async () => {
    mocks.getHomeTestimonials.mockResolvedValue([testimonial(), testimonial({ id: "b" }), testimonial({ id: "c" })]);
    const container = await renderSection();
    const section = container.querySelector('section[aria-labelledby="what-engineers-say"]');
    expect(section).not.toBeNull();
    const headings = section?.querySelectorAll("h2") ?? [];
    expect(headings).toHaveLength(1);
    expect(headings[0].id).toBe("what-engineers-say");
    expect(section?.querySelector("h2")).toBe(headings[0]);
  });

  it("should carry no review count, star, rating markup or date (case 16)", async () => {
    mocks.getHomeTestimonials.mockResolvedValue([
      testimonial({ id: "a" }),
      testimonial({ id: "b" }),
      testimonial({ id: "c" }),
    ]);
    const container = await renderSection();
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/\d+\s+(?:review|reviews)/i);
    expect(text).not.toContain("★");
    expect(text).not.toContain("☆");
    expect(text).not.toContain("AggregateRating");
    expect(text).not.toContain("ratingValue");
    expect(text).not.toMatch(/\b\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b/);
    expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
  });

  it("should print Happy with only for a ticked-and-proven feature (case 17)", async () => {
    mocks.getHomeTestimonials.mockResolvedValue([
      testimonial({ id: "a", featuresTicked: ["ieee485"], featuresProven: [] }),
      testimonial({ id: "b", featuresTicked: ["pdf", "ieee485"], featuresProven: ["ieee485"] }),
      testimonial({ id: "c", featuresTicked: [], featuresProven: [] }),
    ]);
    const container = await renderSection();
    const cards = [...container.querySelectorAll("figure")];
    expect(cards[0].textContent).not.toContain("Happy with:");
    expect(cards[1].textContent).toContain("Happy with: IEEE 485 battery sizing");
    expect(cards[1].textContent).not.toContain("PDF report");
    expect(cards[2].textContent).not.toContain("Happy with:");
  });

  it("should render six cards and add no count, average or N reviews (case 18)", async () => {
    mocks.getHomeTestimonials.mockResolvedValue(
      Array.from({ length: 6 }, (_, i) => testimonial({ id: `t${i + 1}` })),
    );
    const container = await renderSection();
    expect(container.querySelectorAll("figure")).toHaveLength(6);
    expect(container.textContent).not.toMatch(/\d+\s+(?:review|reviews)/i);
    expect(container.textContent).not.toMatch(/average/i);
  });
});
