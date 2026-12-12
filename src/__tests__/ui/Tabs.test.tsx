// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React, { useState } from "react";
import { Tabs, Tab, TabsProvider, TabList, TabPanel } from "@/components/ui/Tabs";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Controlled({ initial = "a" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <Tabs value={value} onChange={setValue} aria-label="Test tabs">
      <Tab id="a" testId="tab-a">Tab A</Tab>
      <Tab id="b" testId="tab-b">Tab B</Tab>
      <Tab id="c" testId="tab-c" disabled>Tab C</Tab>
    </Tabs>
  );
}

function Panelled({ initial = "a" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <TabsProvider value={value} onChange={setValue} panelMode>
      <TabList aria-label="Panelled tabs">
        <Tab id="a" testId="tab-a">A</Tab>
        <Tab id="b" testId="tab-b">B</Tab>
        <Tab id="c" testId="tab-c" disabled>C</Tab>
      </TabList>
      <TabPanel id="a">Panel A</TabPanel>
      <TabPanel id="b">Panel B</TabPanel>
      <TabPanel id="c">Panel C</TabPanel>
    </TabsProvider>
  );
}

describe("Tabs", () => {
  it("active tab has border-rim and text-rim classes", () => {
    render(<Controlled initial="a" />);
    const tabA = screen.getByTestId("tab-a");
    expect(tabA.className).toContain("border-rim");
    expect(tabA.className).toContain("text-rim");
  });

  it("inactive tab has border-transparent and text-ink-2 classes", () => {
    render(<Controlled initial="a" />);
    const tabB = screen.getByTestId("tab-b");
    expect(tabB.className).toContain("border-transparent");
    expect(tabB.className).toContain("text-ink-2");
  });

  it("clicking inactive tab calls onChange and updates active styling", () => {
    render(<Controlled initial="a" />);
    fireEvent.click(screen.getByTestId("tab-b"));
    expect(screen.getByTestId("tab-b").className).toContain("border-rim");
    expect(screen.getByTestId("tab-a").className).toContain("border-transparent");
  });

  it("aria-pressed is true for active tab and false for inactive", () => {
    render(<Controlled initial="a" />);
    expect(screen.getByTestId("tab-a")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("tab-b")).toHaveAttribute("aria-pressed", "false");
  });

  it("testId prop is applied as data-testid", () => {
    render(<Controlled />);
    expect(screen.getByTestId("tab-a")).toBeInTheDocument();
    expect(screen.getByTestId("tab-b")).toBeInTheDocument();
  });

  it("disabled tab is not clickable and carries opacity-40", () => {
    const onChange = vi.fn();
    render(
      <Tabs value="a" onChange={onChange} aria-label="Test">
        <Tab id="a" testId="tab-a">A</Tab>
        <Tab id="b" testId="tab-b" disabled>B</Tab>
      </Tabs>,
    );
    fireEvent.click(screen.getByTestId("tab-b"));
    expect(onChange).not.toHaveBeenCalledWith("b");
    expect(screen.getByTestId("tab-b").className).toContain("opacity-40");
  });

  it("ArrowRight key moves focus and selection to next non-disabled tab", () => {
    render(<Controlled initial="a" />);
    const tabA = screen.getByTestId("tab-a");
    tabA.focus();
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(screen.getByTestId("tab-b")).toHaveFocus();
    expect(screen.getByTestId("tab-b")).toHaveAttribute("aria-pressed", "true");
  });

  it("ArrowLeft key from first tab wraps to last non-disabled tab", () => {
    render(<Controlled initial="a" />);
    const tabA = screen.getByTestId("tab-a");
    tabA.focus();
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowLeft" });
    expect(screen.getByTestId("tab-b")).toHaveFocus();
  });

  it("each Tab has min-h-[44px] touch target", () => {
    render(<Controlled />);
    for (const id of ["tab-a", "tab-b"]) {
      expect(screen.getByTestId(id).className).toContain("min-h-[44px]");
    }
  });

  it("container has role=tablist with aria-label", () => {
    render(<Controlled />);
    const tablist = screen.getByRole("tablist");
    expect(tablist).toHaveAttribute("aria-label", "Test tabs");
  });

  it("only the active panel is visible; inactive panels stay mounted with the hidden attribute", () => {
    render(<Panelled initial="a" />);

    const panelFor = (testId: string): HTMLElement => {
      const tab = screen.getByTestId(testId);
      const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
      if (panel === null) throw new Error(`no panel for ${testId}`);
      return panel;
    };

    expect(panelFor("tab-a")).not.toHaveAttribute("hidden");
    expect(panelFor("tab-b")).toHaveAttribute("hidden");
    expect(panelFor("tab-c")).toHaveAttribute("hidden");
    expect(screen.getByText("Panel B")).toBeInTheDocument();
  });

  it("each tab's aria-controls equals its panel id, and the panel's aria-labelledby equals the tab id", () => {
    render(<Panelled initial="a" />);

    const tabA = screen.getByTestId("tab-a");
    const controls = tabA.getAttribute("aria-controls");
    expect(controls).not.toBeNull();
    const panelA = document.getElementById(controls as string);
    expect(panelA).not.toBeNull();
    expect(panelA?.id).toBe(controls);
    expect(panelA?.getAttribute("aria-labelledby")).toBe(tabA.id);
  });

  it("roving tabindex: only the selected enabled tab is in the tab order", () => {
    render(<Panelled initial="a" />);

    expect(screen.getByTestId("tab-a")).toHaveAttribute("tabindex", "0");
    expect(screen.getByTestId("tab-b")).toHaveAttribute("tabindex", "-1");
    expect(screen.getByTestId("tab-c")).toHaveAttribute("tabindex", "-1");
  });

  it("Home selects and focuses the first enabled tab, End the last enabled tab", () => {
    render(<Panelled initial="b" />);

    fireEvent.keyDown(screen.getByRole("tablist"), { key: "Home" });
    expect(screen.getByTestId("tab-a")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("tab-a")).toHaveFocus();

    fireEvent.keyDown(screen.getByRole("tablist"), { key: "End" });
    expect(screen.getByTestId("tab-b")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("tab-b")).toHaveFocus();
    expect(screen.getByTestId("tab-c")).toHaveAttribute("tabindex", "-1");
  });
});
