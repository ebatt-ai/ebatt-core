// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { SampleOutputPanel } from "@/components/landing/SampleOutputPanel";

describe("SampleOutputPanel", () => {
  afterEach(() => {
    cleanup();
  });
  it("renders the kicker text", () => {
    render(React.createElement(SampleOutputPanel));
    expect(screen.getByText(/Sample output · IEEE 485 sizing/i)).toBeTruthy();
  });

  it("renders all five dt labels", () => {
    render(React.createElement(SampleOutputPanel));
    const dts = document.querySelectorAll("dt");
    const labels = Array.from(dts).map((dt) => dt.textContent?.toLowerCase() ?? "");
    expect(labels.some((l) => l.includes("battery"))).toBe(true);
    expect(labels.some((l) => l.includes("system voltage"))).toBe(true);
    expect(labels.some((l) => l.includes("discharge"))).toBe(true);
    expect(labels.some((l) => l.includes("result"))).toBe(true);
    expect(labels.some((l) => l.includes("standard"))).toBe(true);
  });

  it("renders the mock values", () => {
    render(React.createElement(SampleOutputPanel));
    const text = document.body.textContent ?? "";
    expect(text).toContain("CSB EVX-12200 / VRLA");
    expect(text).toContain("125 V DC");
    expect(text).toContain("8 hr to 1.75 V/cell");
    expect(text).toContain("342.7 Ah corrected");
    expect(text).toContain("IEEE 485-2020");
  });

  it("renders the compliance pill with 'IEEE 485 COMPLIANT' label", () => {
    render(React.createElement(SampleOutputPanel));
    expect(screen.getByText(/IEEE 485 COMPLIANT/i)).toBeTruthy();
  });

  it("renders the subtitle", () => {
    render(React.createElement(SampleOutputPanel));
    expect(
      screen.getByText(/Real engineering output/i),
    ).toBeTruthy();
  });
});
