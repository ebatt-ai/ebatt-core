// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// Mock next/link to a plain anchor (same pattern as cosmic-home-hero.test.tsx).
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

import HowItWorksStrip from "@/components/landing/HowItWorksStrip";

describe("HowItWorksStrip — landing journey", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders all six phase titles and ids E1–E6", () => {
    render(React.createElement(HowItWorksStrip));
    for (const title of [
      "Requirements",
      "Electrical",
      "Selection",
      "Mechanical",
      "RFQ",
      "Package",
    ]) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
    for (const id of ["E1", "E2", "E3", "E4", "E5", "E6"]) {
      expect(screen.getByText(id)).toBeInTheDocument();
    }
  });

  it("contains a Get started CTA linking to /auth/signup", () => {
    render(React.createElement(HowItWorksStrip));
    const link = screen.getByRole("link", { name: /Get started/i });
    expect(link).toHaveAttribute("href", "/auth/signup");
  });

  it("contains an Open your Workspace CTA linking to /projects", () => {
    render(React.createElement(HowItWorksStrip));
    const link = screen.getByRole("link", { name: /Open your Workspace/i });
    expect(link).toHaveAttribute("href", "/projects");
  });

  it("mounts the section on id='how-it-works' (the hero CTA anchor target)", () => {
    const { container } = render(React.createElement(HowItWorksStrip));
    const section = container.querySelector("section#how-it-works");
    expect(section).not.toBeNull();
  });

  it("renders the phase list as exactly six list items", () => {
    render(React.createElement(HowItWorksStrip));
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
  });
});
