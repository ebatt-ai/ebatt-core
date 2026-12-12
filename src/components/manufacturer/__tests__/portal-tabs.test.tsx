// @vitest-environment jsdom
/** EBATT-884 Sprint 4: the extracted portal tab strip and the Statements tab gate. Spec cases 7, 9, 10. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import { PORTAL_TABS, PortalTabs, portalTabsFor } from "@/components/manufacturer/PortalTabs";

afterEach(() => cleanup());

describe("PortalTabs", () => {
  it("renders the three labels and reports the clicked tab", () => {
    const onSelect = vi.fn();
    render(<PortalTabs tabs={PORTAL_TABS} active="rfqs" onSelect={onSelect} />);

    expect(screen.getByRole("button", { name: "RFQs" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Transmittals" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "RFIs" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "RFIs" }));
    expect(onSelect).toHaveBeenCalledWith("rfis");
  });

  it("appends Statements only when the switch is on", () => {
    expect(portalTabsFor(false)).toHaveLength(3);
    expect(portalTabsFor(false).some((tab) => tab.value === "statements")).toBe(false);
    expect(portalTabsFor(true)).toHaveLength(4);
    expect(portalTabsFor(true)[3]).toEqual({ value: "statements", label: "Statements" });
  });

  it("shrank the portal client and left the strip declared only once", () => {
    const source = readFileSync(resolve(process.cwd(), "src/components/manufacturer/ManufacturerPortalClient.tsx"), "utf8");
    expect(source.trimEnd().split("\n").length).toBeLessThan(312);
    expect(source).not.toContain("const PORTAL_TABS");
    expect(source).toContain('from "./PortalTabs"');
  });
});
