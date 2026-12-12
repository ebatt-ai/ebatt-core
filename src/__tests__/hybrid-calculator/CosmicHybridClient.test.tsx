// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/dynamic", () => ({
  default: () => {
    function MockedDynamic(): React.ReactElement {
      return <div data-testid="mocked-dynamic" />;
    }
    return MockedDynamic;
  },
}));

import { CosmicHybridClient } from "@/app/hybrid-calculator/CosmicHybridClient";

afterEach(cleanup);

describe("CosmicHybridClient", () => {
  it("renders the calculator shell title", () => {
    render(<CosmicHybridClient />);
    expect(screen.getAllByText("Hybrid Energy Calculator").length).toBeGreaterThanOrEqual(1);
  });

  it("renders the Quick Design / Fine Tune mode toggle", () => {
    render(<CosmicHybridClient />);
    expect(screen.getByRole("button", { name: "Quick Design" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fine Tune" })).toBeInTheDocument();
  });

  it("renders simulation history button", () => {
    render(<CosmicHybridClient />);
    expect(screen.getByRole("button", { name: "Simulation History" })).toBeInTheDocument();
  });

  it("renders the right-panel kicker in fine-tune mode", () => {
    render(<CosmicHybridClient />);
    fireEvent.click(screen.getByRole("button", { name: "Fine Tune" }));
    expect(screen.getByText("RESULT · HYBRID SYSTEM")).toBeInTheDocument();
  });

  it("shows '—' as topology readout when no topology selected", () => {
    render(<CosmicHybridClient />);
    fireEvent.click(screen.getByRole("button", { name: "Fine Tune" }));
    const topologyLabel = screen.getByText("Topology");
    const topologyValue = topologyLabel.nextElementSibling;
    expect(topologyValue?.textContent).toBe("—");
  });

  it("renders the right-panel kicker in Quick Design mode (default render)", () => {
    render(<CosmicHybridClient />);
    expect(screen.getByText("RESULT · HYBRID SYSTEM")).toBeInTheDocument();
  });

  it("renders the Quick Design Wizard section label in the calculator shell rail", () => {
    render(<CosmicHybridClient />);
    expect(screen.getByText("Quick Design Wizard")).toBeInTheDocument();
  });
});

// #239 Symptom 2: desktop (>=1024px) /hybrid-calculator must render the cosmic
// rail + main + right-panel side-by-side, not a single-column stack. Not
// reproduced at HEAD; this block locks the composition so a future flag/
// breakpoint regression cannot silently re-stack the desktop layout.
describe("desktop composition (#239 S2 regression guard)", () => {
  it("exposes the cosmic section rail nav", () => {
    const { container } = render(<CosmicHybridClient />);
    const rail = container.querySelector('nav[aria-label="Calculator sections"]');
    expect(rail).not.toBeNull();
  });

  it("exposes the right-panel aside", () => {
    const { container } = render(<CosmicHybridClient />);
    const aside = container.querySelector("aside");
    expect(aside).not.toBeNull();
  });

  it("renders the shell body wrapper as a desktop multi-column row (md:flex-row)", () => {
    const { container } = render(<CosmicHybridClient />);
    const rail = container.querySelector('nav[aria-label="Calculator sections"]');
    expect(rail).not.toBeNull();
    // body wrapper = rail's parent; must be the md: three-column row, not a mobile-only stack
    const body = rail?.parentElement;
    expect(body?.className).toContain("md:flex-row");
  });

  it("is not the Legacy single-column signature (no .max-w-4xl shell root)", () => {
    // .max-w-4xl exists only inside the gated showHistory branch
    // (CosmicHybridClient.tsx:216); the default render must not surface it.
    const { container } = render(<CosmicHybridClient />);
    expect(container.querySelector(".max-w-4xl")).toBeNull();
  });
});
