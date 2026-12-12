// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { Textarea } from "@/components/ui/Textarea";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// jsdom returns scrollHeight = 0 by default; stub it per-test
function stubScrollHeight(value: number) {
  Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
    configurable: true,
    get: () => value,
  });
}

describe("Textarea", () => {
  beforeEach(() => {
    stubScrollHeight(0);
  });

  it("should_render_with_min_height_44px", () => {
    render(<Textarea id="t1" name="t1" value="" onChange={vi.fn()} />);
    expect(screen.getByRole("textbox")).toHaveClass("min-h-[44px]");
  });

  it("should_grow_to_content_height_up_to_maxheight", async () => {
    stubScrollHeight(120);
    const onChange = vi.fn();
    render(
      <Textarea id="t2" name="t2" value="some text" onChange={onChange} maxHeight={200} />,
    );
    const el = screen.getByRole("textbox") as HTMLTextAreaElement;
    // useEffect runs after render; height should be set to scrollHeight (120 < 200)
    expect(el.style.height).toBe("120px");
    expect(el.style.overflowY).toBe("hidden");
  });

  it("should_cap_at_maxheight_and_set_overflow_auto", () => {
    stubScrollHeight(300);
    render(
      <Textarea id="t3" name="t3" value="long text" onChange={vi.fn()} maxHeight={200} />,
    );
    const el = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(el.style.height).toBe("200px");
    expect(el.style.overflowY).toBe("auto");
  });

  it("should_echo_value_on_change", () => {
    const onChange = vi.fn();
    render(<Textarea id="t4" name="t4" value="" onChange={onChange} />);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "hello" },
    });
    expect(onChange).toHaveBeenCalledWith("hello");
  });

  it("should_render_error_text_and_aria_invalid_when_error_set", () => {
    render(
      <Textarea
        id="t5"
        name="t5"
        value=""
        onChange={vi.fn()}
        error="Field required"
      />,
    );
    const el = screen.getByRole("textbox");
    expect(el).toHaveAttribute("aria-invalid", "true");
    expect(el).toHaveAttribute("aria-describedby", "t5-error");
    expect(screen.getByText("Field required")).toBeInTheDocument();
  });

  it("should_be_disabled_when_variant_disabled", () => {
    render(
      <Textarea
        id="t6"
        name="t6"
        value=""
        onChange={vi.fn()}
        variant="disabled"
      />,
    );
    expect(screen.getByRole("textbox")).toBeDisabled();
  });

  it("should_default_maxheight_to_200", () => {
    stubScrollHeight(300);
    render(<Textarea id="t7" name="t7" value="lots of text" onChange={vi.fn()} />);
    const el = screen.getByRole("textbox") as HTMLTextAreaElement;
    // Default maxHeight = 200; scrollHeight 300 > 200 so height is capped
    expect(el.style.height).toBe("200px");
  });

  it("should_have_resize_none_class", () => {
    render(<Textarea id="t8" name="t8" value="" onChange={vi.fn()} />);
    expect(screen.getByRole("textbox")).toHaveClass("resize-none");
  });
});
