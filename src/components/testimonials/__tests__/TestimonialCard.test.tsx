// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { TestimonialCard } from "../TestimonialCard";

afterEach(cleanup);

const BODY = "the IEEE 485 sizing walked me through every factor";
const BYLINE = "J. Smith, Australia";

describe("EBATT-961 — TestimonialCard", () => {
  it("renders the words and the byline as text", () => {
    const { container } = render(
      <TestimonialCard
        body={BODY}
        byline={BYLINE}
        featuresTicked={[]}
        featuresProven={[]}
      />,
    );
    expect(container.textContent).toContain(BODY);
    expect(container.textContent).toContain(BYLINE);
  });

  it("lists only the proven and ticked labels, in feature-list order", () => {
    const { container } = render(
      <TestimonialCard
        body={BODY}
        byline={BYLINE}
        featuresTicked={["pdf", "ieee485"]}
        featuresProven={["ieee485"]}
      />,
    );
    expect(container.textContent).toContain("Happy with: IEEE 485 battery sizing");
    expect(container.textContent).not.toContain("PDF report");
  });

  it("omits the Happy with line when the intersection is empty", () => {
    const { container } = render(
      <TestimonialCard
        body={BODY}
        byline={BYLINE}
        featuresTicked={["pdf"]}
        featuresProven={["ieee485"]}
      />,
    );
    expect(container.textContent).not.toContain("Happy with:");
  });

  it("prints no date, no star or rating and no raw feature id", () => {
    const { container } = render(
      <TestimonialCard
        body={BODY}
        byline={BYLINE}
        featuresTicked={["ieee485", "equipmentrack"]}
        featuresProven={["ieee485", "equipmentrack"]}
      />,
    );
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    expect(text).not.toMatch(/[★☆]|\bstars?\b|\brating\b/i);
    expect(text).not.toContain("equipmentrack");
    expect(text).not.toContain("h2venting");
    expect(text).not.toContain("assistant");
  });

  it("renders a script body as text, never as markup", () => {
    const { container } = render(
      <TestimonialCard
        body="<script>alert(1)</script>"
        byline={BYLINE}
        featuresTicked={[]}
        featuresProven={[]}
      />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
  });
});
