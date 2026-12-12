// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

afterEach(() => cleanup());

describe("ToolCardShell", () => {
  it("should_render_children", () => {
    render(
      <ToolCardShell toolName="test-tool">
        <span>Content</span>
      </ToolCardShell>,
    );
    expect(screen.getByText("Content")).toBeInTheDocument();
  });

  it("should_render_no_stripe_when_status_is_absent", () => {
    const { container } = render(
      <ToolCardShell toolName="test-tool">child</ToolCardShell>,
    );
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it("should_render_ok_stripe_when_status_is_ok", () => {
    const { container } = render(
      <ToolCardShell toolName="test-tool" status="ok">
        child
      </ToolCardShell>,
    );
    const stripe = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(stripe).toBeInTheDocument();
    expect(stripe).toHaveClass("bg-ok");
  });

  it("should_render_warn_stripe_when_status_is_warn", () => {
    const { container } = render(
      <ToolCardShell toolName="test-tool" status="warn">
        child
      </ToolCardShell>,
    );
    const stripe = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(stripe).toHaveClass("bg-warn");
  });

  it("should_render_fault_stripe_when_status_is_fault", () => {
    const { container } = render(
      <ToolCardShell toolName="test-tool" status="fault">
        child
      </ToolCardShell>,
    );
    const stripe = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(stripe).toHaveClass("bg-fault");
  });

  it("should_render_idle_stripe_when_status_is_idle", () => {
    const { container } = render(
      <ToolCardShell toolName="test-tool" status="idle">
        child
      </ToolCardShell>,
    );
    const stripe = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(stripe).toHaveClass("bg-idle");
  });

  it("should_set_data_testid_when_testIdPrefix_is_provided", () => {
    const { container } = render(
      <ToolCardShell toolName="test-tool" testIdPrefix="my-card">
        child
      </ToolCardShell>,
    );
    expect(container.querySelector('[data-testid="my-card-shell"]')).toBeInTheDocument();
  });

  it("should_not_set_data_testid_when_testIdPrefix_is_absent", () => {
    const { container } = render(
      <ToolCardShell toolName="test-tool">child</ToolCardShell>,
    );
    expect(container.querySelector("[data-testid]")).toBeNull();
  });

  it("should_render_as_section_when_as_prop_is_section", () => {
    const { container } = render(
      <ToolCardShell toolName="test-tool" as="section">
        child
      </ToolCardShell>,
    );
    expect(container.firstChild?.nodeName).toBe("SECTION");
  });

  it("should_render_as_div_by_default", () => {
    const { container } = render(
      <ToolCardShell toolName="test-tool">child</ToolCardShell>,
    );
    expect(container.firstChild?.nodeName).toBe("DIV");
  });

  it("should_render_kicker_when_provided", () => {
    render(
      <ToolCardShell toolName="test-tool" kicker="IEEE 485-2020 · TABLE 1">
        child
      </ToolCardShell>,
    );
    expect(screen.getByText("IEEE 485-2020 · TABLE 1")).toBeInTheDocument();
  });

  it("should_render_actions_slot_when_provided", () => {
    render(
      <ToolCardShell
        toolName="test-tool"
        actions={<button>Action</button>}
      >
        child
      </ToolCardShell>,
    );
    expect(screen.getByRole("button", { name: "Action" })).toBeInTheDocument();
  });
});
