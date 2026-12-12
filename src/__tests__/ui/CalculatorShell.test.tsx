// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  CalculatorShell,
  type CalcSection,
} from "@/components/ui/CalculatorShell";

const SECTIONS: CalcSection[] = [
  { id: "sys", label: "System", status: "complete" },
  { id: "loads", label: "Loads", status: "current" },
  { id: "results", label: "Results", status: "pending" },
];

function shell(props?: Partial<React.ComponentProps<typeof CalculatorShell>>) {
  return (
    <CalculatorShell
      title="IEEE 485"
      sections={SECTIONS}
      currentSectionId="loads"
      onSectionChange={vi.fn()}
      {...props}
    >
      <p data-testid="main-slot">Main content</p>
    </CalculatorShell>
  );
}

afterEach(() => {
  cleanup();
});

describe("CalculatorShell", () => {
  it("renders all section labels in the rail", () => {
    render(shell());
    expect(screen.getByText("System")).toBeInTheDocument();
    expect(screen.getByText("Loads")).toBeInTheDocument();
    expect(screen.getByText("Results")).toBeInTheDocument();
  });

  it("calls onSectionChange with the clicked section id", () => {
    const onSectionChange = vi.fn();
    render(shell({ onSectionChange }));
    fireEvent.click(screen.getByText("Results"));
    expect(onSectionChange).toHaveBeenCalledWith("results");
  });

  it("applies data-status attribute for each status variant", () => {
    render(shell());
    const railButtons = screen
      .getAllByRole("button")
      .filter((b) => b.hasAttribute("data-rail-item"));
    const byLabel = (label: string) =>
      railButtons.find((b) => b.textContent?.includes(label));
    expect(byLabel("System")).toHaveAttribute("data-status", "complete");
    expect(byLabel("Loads")).toHaveAttribute("data-status", "current");
    expect(byLabel("Results")).toHaveAttribute("data-status", "pending");
  });

  it("renders children in the main content area", () => {
    render(shell());
    expect(screen.getByTestId("main-slot")).toBeInTheDocument();
  });

  it("renders title and optional standard kicker", () => {
    render(shell({ standard: "IEEE 485-2010" }));
    expect(screen.getByText("IEEE 485")).toBeInTheDocument();
    expect(screen.getByText("IEEE 485-2010")).toBeInTheDocument();
  });

  it("renders rightPanel inside an aside when provided", () => {
    render(
      shell({ rightPanel: <span data-testid="rp-slot">panel</span> }),
    );
    const slot = screen.getByTestId("rp-slot");
    expect(slot).toBeInTheDocument();
    const aside = slot.closest("aside");
    expect(aside).not.toBeNull();
  });

  it("mobile: rightPanel aside is not breakpoint-hidden (EBATT-278)", () => {
    render(
      shell({ rightPanel: <span data-testid="rp-slot">panel</span> }),
    );
    const aside = screen.getByTestId("rp-slot").closest("aside");
    expect(aside).not.toBeNull();
    expect(aside!.className).not.toMatch(/\bhidden\b/);
  });

  it("mobile: body wrapper scrolls vertically, clips only at md+ (EBATT-278)", () => {
    render(
      shell({ rightPanel: <span data-testid="rp-slot">panel</span> }),
    );
    const aside = screen.getByTestId("rp-slot").closest("aside");
    expect(aside).not.toBeNull();
    const wrapper = aside!.parentElement;
    expect(wrapper).not.toBeNull();
    const tokens = wrapper!.className.split(/\s+/);
    expect(tokens).toContain("overflow-y-auto");
    expect(tokens).toContain("md:overflow-hidden");
    // No bare (mobile) overflow-hidden — the clip must be md+ only.
    expect(tokens).not.toContain("overflow-hidden");
  });

  it("mobile: main scrolls only at md+ (no mobile scroll trap) (EBATT-278)", () => {
    render(shell());
    const main = screen.getByTestId("main-slot").closest("main");
    expect(main).not.toBeNull();
    const tokens = main!.className.split(/\s+/);
    expect(tokens).toContain("md:overflow-auto");
    // No bare (mobile) overflow-auto — main must not trap the mobile scroll.
    expect(tokens).not.toContain("overflow-auto");
  });

  it(
    "ArrowDown moves focus to the next rail button (F-2: fireEvent.keyDown fallback)",
    () => {
      render(shell());
      const railButtons = screen
        .getAllByRole("button")
        .filter((b) => b.hasAttribute("data-rail-item"));
      railButtons[0].focus();
      expect(document.activeElement).toBe(railButtons[0]);
      fireEvent.keyDown(railButtons[0], { key: "ArrowDown" });
      expect(document.activeElement).toBe(railButtons[1]);
    },
  );

  it(
    "ArrowUp moves focus to the previous rail button (F-2: fireEvent.keyDown fallback)",
    () => {
      render(shell());
      const railButtons = screen
        .getAllByRole("button")
        .filter((b) => b.hasAttribute("data-rail-item"));
      railButtons[1].focus();
      fireEvent.keyDown(railButtons[1], { key: "ArrowUp" });
      expect(document.activeElement).toBe(railButtons[0]);
    },
  );

  // #239 D1: below md the rail must show every section without horizontal
  // scrolling, so no rail button may carry a bare (mobile) w-full and the nav
  // must wrap. jsdom has no layout, so these are class-level assertions on
  // tokenised className strings — note that "md:w-full" contains "w-full" as a
  // substring, which is why split(/\s+/) is required here.
  describe("mobile rail (#239 D1)", () => {
    const tokens = (el: Element | null): string[] =>
      (el?.className ?? "").split(/\s+/).filter(Boolean);

    it("rail buttons are not full width below md and keep their md+ chrome", () => {
      const { container } = render(shell());
      const buttons = Array.from(
        container.querySelectorAll("[data-rail-item]"),
      );
      expect(buttons).toHaveLength(SECTIONS.length);
      for (const button of buttons) {
        const t = tokens(button);
        expect(t).not.toContain("w-full");
        expect(t).toContain("md:w-full");
        expect(t).toContain("max-w-full");
        expect(t).toContain("min-h-11");
        expect(t).toContain("focus-visible:ring-2");
      }
    });

    it("rail nav wraps on mobile and stays a vertical column at md+", () => {
      const { container } = render(shell());
      const nav = container.querySelector(
        'nav[aria-label="Calculator sections"]',
      );
      const t = tokens(nav);
      expect(t).toContain("flex-wrap");
      expect(t).toContain("md:flex-nowrap");
      expect(t).toContain("md:flex-col");
      expect(t).toContain("md:w-52");
    });

    it("only the current section carries aria-current=step", () => {
      const { container } = render(shell());
      const current = Array.from(
        container.querySelectorAll('[data-rail-item][aria-current="step"]'),
      );
      expect(current).toHaveLength(1);
      expect(current[0].textContent).toContain("Loads");
    });
  });

  // #239 Symptom 2 regression guard: pin the desktop multi-column tokens that
  // EBATT-278 promises to preserve, so a future change cannot re-stack the
  // desktop hybrid-calculator layout.
  describe("desktop multi-column composition (#239 S2)", () => {
    it("body wrapper className contains md:flex-row", () => {
      const { container } = render(shell());
      const rail = container.querySelector(
        'nav[aria-label="Calculator sections"]',
      );
      expect(rail).not.toBeNull();
      const body = rail?.parentElement;
      expect(body?.className).toContain("md:flex-row");
    });

    it("rail nav className contains md:flex-col and md:w-52", () => {
      const { container } = render(shell());
      const rail = container.querySelector(
        'nav[aria-label="Calculator sections"]',
      );
      expect(rail).not.toBeNull();
      expect(rail?.className).toContain("md:flex-col");
      expect(rail?.className).toContain("md:w-52");
    });

    it("right-panel aside className contains md:w-72 and no hidden token", () => {
      // <aside> is conditional on rightPanel; the default shell() helper omits
      // it, so render with rightPanel here or querySelector returns null.
      const { container } = render(
        shell({ rightPanel: <div>panel</div> }),
      );
      const aside = container.querySelector("aside");
      expect(aside).not.toBeNull();
      expect(aside?.className).toContain("md:w-72");
      expect(aside?.className).not.toContain("hidden");
      expect(aside?.className).not.toContain("md:hidden");
    });
  });
});
