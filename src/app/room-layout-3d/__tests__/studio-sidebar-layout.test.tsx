// @vitest-environment jsdom
/**
 * EBATT-628 Sprint 6 (spec §4.7): the extracted studio rail (STUDIO_SIDEBAR_TABS) and the Outputs box that holds
 * the candidate cards. EBATT-631 Sprint 5 (§4.9) registers the Distribution tab on the rail.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import {
  OUTPUTS_POINTER, OUTPUTS_TITLE, STUDIO_SIDEBAR_TABS, StudioOutputsSection, StudioSidebarTabs,
} from "../StudioSidebar";
import { DISTRIBUTION_TAB_TITLE } from "@/lib/distribution/topology-starter";

afterEach(cleanup);

describe("StudioSidebarTabs", () => {
  it("should render one rail button per STUDIO_SIDEBAR_TABS entry in list order", () => {
    const { getAllByRole } = render(<StudioSidebarTabs tab="design" onTab={vi.fn()} />);
    const labels = getAllByRole("button").map((b) => b.textContent);
    expect(labels).toEqual(STUDIO_SIDEBAR_TABS.map((t) => t.label));
    expect(labels).toEqual(["Design", "Safety", "Distribution"]);
  });

  it("should call onTab with the tab id when a rail button is clicked", () => {
    const onTab = vi.fn();
    const { getByRole } = render(<StudioSidebarTabs tab="design" onTab={onTab} />);
    fireEvent.click(getByRole("button", { name: "Safety" }));
    expect(onTab).toHaveBeenCalledWith("safety");
  });

  it("should mark only the active tab with the emerald class", () => {
    const { getByRole } = render(<StudioSidebarTabs tab="safety" onTab={vi.fn()} />);
    expect(getByRole("button", { name: "Safety" })).toHaveClass("bg-emerald-600");
    expect(getByRole("button", { name: "Design" })).not.toHaveClass("bg-emerald-600");
    expect(getByRole("button", { name: "Design" })).toHaveClass("bg-slate-800");
  });

  it("should give only the Distribution button a title and call onTab('distribution') when it is clicked", () => {
    const onTab = vi.fn();
    const { getByRole } = render(<StudioSidebarTabs tab="design" onTab={onTab} />);
    const distribution = getByRole("button", { name: "Distribution" });
    expect(DISTRIBUTION_TAB_TITLE).toBe("Distribution & Switching");
    expect(distribution).toHaveAttribute("title", DISTRIBUTION_TAB_TITLE);
    expect(getByRole("button", { name: "Design" }).hasAttribute("title")).toBe(false);
    expect(getByRole("button", { name: "Safety" }).hasAttribute("title")).toBe(false);
    fireEvent.click(distribution);
    expect(onTab).toHaveBeenCalledWith("distribution");
  });
});

describe("StudioOutputsSection", () => {
  it("should render the Outputs title, the byte-exact pointer and its children", () => {
    const { getByTestId } = render(
      <StudioOutputsSection><div data-testid="sentinel">cards</div></StudioOutputsSection>,
    );
    const box = within(getByTestId("studio-section-outputs"));
    expect(box.getByRole("heading", { level: 3 }).textContent).toBe(OUTPUTS_TITLE);
    expect(OUTPUTS_TITLE).toBe("Outputs");
    const pointer = getByTestId("studio-section-outputs").querySelector("p");
    expect(pointer?.textContent).toBe(OUTPUTS_POINTER);
    expect(OUTPUTS_POINTER).toBe(
      "Generated candidates appear here. The bill of materials appears below the 3D view, and so do the drawings when a project is open.",
    );
    expect(box.getByTestId("sentinel")).toBeInTheDocument();
  });
});
