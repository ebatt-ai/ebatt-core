// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { TrustStrip } from "@/components/landing/TrustStrip";

describe("TrustStrip", () => {
  afterEach(() => {
    cleanup();
  });
  it("renders the list container with role=list", () => {
    render(React.createElement(TrustStrip));
    expect(screen.getByRole("list")).toBeTruthy();
  });

  it("renders three listitem cells", () => {
    render(React.createElement(TrustStrip));
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
  });

  it("renders the three standard codes", () => {
    render(React.createElement(TrustStrip));
    expect(screen.getAllByText("IEEE 485-2020").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("EN 50272-2").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("IEC 62485-2").length).toBeGreaterThanOrEqual(1);
  });

  it("renders no NFPA 855 element", () => {
    render(React.createElement(TrustStrip));
    expect(screen.queryByText("NFPA 855")).toBeNull();
  });

  it("renders the three descriptors", () => {
    render(React.createElement(TrustStrip));
    expect(screen.getByText(/Stationary lead-acid sizing/i)).toBeTruthy();
    expect(screen.getByText(/Ventilation \+ safety/i)).toBeTruthy();
    expect(screen.getByText(/Industrial battery safety/i)).toBeTruthy();
  });

  it("wraps each code in an <abbr> with a descriptive title", () => {
    render(React.createElement(TrustStrip));
    const abbrs = document.querySelectorAll("abbr");
    expect(abbrs.length).toBe(3);
    abbrs.forEach((abbr) => {
      expect(abbr.getAttribute("title")).toBeTruthy();
    });
  });

  it("no element on the rendered strip contains NFPA 855", () => {
    render(React.createElement(TrustStrip));
    expect(document.body.textContent).not.toContain("NFPA 855");
  });
});
