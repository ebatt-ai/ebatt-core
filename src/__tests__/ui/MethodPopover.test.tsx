// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeAll } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { MethodPopover } from "@/components/ui/MethodPopover";

// autoUpdate (floating-ui) observes element size changes; provide a no-op stub.
beforeAll(() => {
  if (typeof window.ResizeObserver === "undefined") {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

afterEach(() => cleanup());

function renderPopover() {
  return render(
    <MethodPopover kicker="IEEE 485" title="Sizing method" body="Standard discharge approach">
      <span>?</span>
    </MethodPopover>,
  );
}

describe("MethodPopover", () => {
  it("should_not_show_popover_before_trigger_click", () => {
    renderPopover();
    expect(screen.queryByTestId("method-popover")).toBeNull();
  });

  it("should_open_on_trigger_click", async () => {
    renderPopover();
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByTestId("method-popover")).toBeInTheDocument();
  });

  it("should_close_on_escape_key", async () => {
    renderPopover();
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByTestId("method-popover")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByTestId("method-popover")).toBeNull();
  });

  it("should_close_on_outside_click", async () => {
    renderPopover();
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByTestId("method-popover")).toBeInTheDocument();
    await userEvent.click(document.body);
    expect(screen.queryByTestId("method-popover")).toBeNull();
  });

  it("should_have_role_dialog_on_floating_root", async () => {
    renderPopover();
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByTestId("method-popover")).toHaveAttribute(
      "role",
      "dialog",
    );
  });

  it("should_render_kicker_inside_popover", async () => {
    renderPopover();
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByText("IEEE 485")).toBeInTheDocument();
  });

  it("should_render_title_inside_popover", async () => {
    renderPopover();
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByText("Sizing method")).toBeInTheDocument();
  });

  it("should_render_body_inside_popover", async () => {
    renderPopover();
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByText("Standard discharge approach")).toBeInTheDocument();
  });

  it("should_render_ReactNode_body", async () => {
    render(
      <MethodPopover
        kicker="K"
        title="T"
        body={<span data-testid="body-node">Rich body</span>}
      >
        <span>?</span>
      </MethodPopover>,
    );
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByTestId("body-node")).toBeInTheDocument();
  });

  it("should_apply_triggerClassName_to_the_trigger_button", () => {
    // #239 D3: the trigger's hit area lives in this component, so the size
    // classes arrive through an optional prop.
    render(
      <MethodPopover
        kicker="IEEE 485"
        title="Sizing method"
        body="Standard discharge approach"
        triggerClassName="min-w-6 min-h-6"
      >
        <span>?</span>
      </MethodPopover>,
    );
    const trigger = screen.getByRole("button");
    const tokens = (trigger.className ?? "").split(/\s+/).filter(Boolean);
    expect(tokens).toContain("min-w-6");
    expect(tokens).toContain("min-h-6");
  });

  it("should_leave_the_trigger_classless_when_triggerClassName_is_omitted", () => {
    // #239 D3: the prop is opt-in, so existing consumers render unchanged.
    renderPopover();
    expect(screen.getByRole("button")).not.toHaveAttribute("class");
  });

  it("should_create_portal_root_with_data_ui_cosmic_for_R_S2_9_mitigation", async () => {
    // R-S2-9: portal root must carry data-ui='cosmic' so cosmic CSS tokens resolve
    // inside the portal even though it renders outside the React component tree.
    renderPopover();
    // Portal root is created in useEffect on mount — act() in render flushes it.
    const cosmicRoot = document.querySelector("[data-ui='cosmic']");
    expect(cosmicRoot).toBeInTheDocument();
  });
});
