// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { Button } from "@/components/ui/Button";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Button", () => {
  it("should_render_each_variant_with_correct_class_map", () => {
    const { rerender } = render(<Button variant="primary">Label</Button>);
    expect(screen.getByRole("button")).toHaveClass("bg-rim");

    rerender(<Button variant="secondary">Label</Button>);
    expect(screen.getByRole("button")).toHaveClass("bg-surface-raised");

    rerender(<Button variant="ghost">Label</Button>);
    expect(screen.getByRole("button")).toHaveClass("bg-transparent");

    rerender(<Button variant="danger">Label</Button>);
    expect(screen.getByRole("button")).toHaveClass("bg-fault");
  });

  it("should_render_each_size_with_correct_min_height", () => {
    const { rerender } = render(<Button size="sm">Label</Button>);
    expect(screen.getByRole("button")).toHaveClass("min-h-[44px]");

    rerender(<Button size="md">Label</Button>);
    expect(screen.getByRole("button")).toHaveClass("min-h-[44px]");

    rerender(<Button size="lg">Label</Button>);
    expect(screen.getByRole("button")).toHaveClass("min-h-[44px]");
  });

  it("should_apply_aria_busy_when_loading", () => {
    render(<Button loading>Label</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("aria-busy", "true");
  });

  it("should_be_disabled_when_disabled_prop_is_true", () => {
    render(<Button disabled>Label</Button>);
    expect(screen.getByRole("button")).toBeDisabled();
  });

  it("should_apply_min_width_44px_when_iconOnly", () => {
    render(<Button iconOnly>X</Button>);
    expect(screen.getByRole("button")).toHaveClass("min-w-[44px]");
  });

  it("should_fire_onClick_when_clicked", () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Label</Button>);
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("should_respect_type_prop", () => {
    const { rerender } = render(<Button>Label</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("type", "button");

    rerender(<Button type="submit">Label</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("type", "submit");

    rerender(<Button type="reset">Label</Button>);
    expect(screen.getByRole("button")).toHaveAttribute("type", "reset");
  });
});
