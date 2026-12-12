// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React, { createRef } from "react";
import { Modal } from "@/components/ui/Modal";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.style.overflow = "";
});

describe("Modal", () => {
  it("should_render_nothing_when_open_false", () => {
    const { container } = render(
      <Modal open={false} onClose={vi.fn()}>
        <p>Content</p>
      </Modal>,
    );
    expect(container.firstChild).toBeNull();
  });

  it("should_render_dialog_with_aria_modal_and_role_dialog_when_open", () => {
    render(
      <Modal open onClose={vi.fn()}>
        <p>Content</p>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute("aria-modal", "true");
  });

  it("should_wire_aria_labelledby_to_title_when_title_provided", () => {
    render(
      <Modal open onClose={vi.fn()} title="Hello">
        <p>Content</p>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    const labelledById = dialog.getAttribute("aria-labelledby");
    expect(labelledById).toBeTruthy();
    const heading = document.getElementById(labelledById!);
    expect(heading).toBeInTheDocument();
    expect(heading?.textContent).toBe("Hello");
  });

  it("should_omit_aria_labelledby_when_no_title", () => {
    render(
      <Modal open onClose={vi.fn()}>
        <p>Content</p>
      </Modal>,
    );
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-labelledby");
  });

  it("should_move_focus_into_dialog_on_open", () => {
    render(
      <Modal open onClose={vi.fn()}>
        <button>Action</button>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("should_call_onclose_when_escape_key_pressed", () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose}>
        <button>Action</button>
      </Modal>,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("should_call_onclose_when_backdrop_clicked", () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose}>
        <button>Action</button>
      </Modal>,
    );
    // The portal renders into document.body; find the backdrop (first fixed div)
    const backdrop = document.querySelector(
      ".fixed.inset-0",
    ) as HTMLElement;
    expect(backdrop).toBeTruthy();
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("should_not_call_onclose_when_inner_clicked", () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose}>
        <button>Action</button>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("should_lock_body_scroll_when_open", () => {
    render(
      <Modal open onClose={vi.fn()}>
        <p>Content</p>
      </Modal>,
    );
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("should_restore_body_scroll_when_closed", () => {
    document.body.style.overflow = "";
    const { rerender } = render(
      <Modal open onClose={vi.fn()}>
        <p>Content</p>
      </Modal>,
    );
    expect(document.body.style.overflow).toBe("hidden");
    rerender(
      <Modal open={false} onClose={vi.fn()}>
        <p>Content</p>
      </Modal>,
    );
    expect(document.body.style.overflow).toBe("");
  });

  it("should_cycle_tab_forward_from_last_to_first", () => {
    render(
      <Modal open onClose={vi.fn()}>
        <button data-testid="btn1">First</button>
        <button data-testid="btn2">Last</button>
      </Modal>,
    );
    // The dialog also contains the close button (first focusable), then btn1, btn2
    const dialog = screen.getByRole("dialog");
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]),[tabindex]:not([tabindex="-1"])',
      ),
    );
    const last = focusables[focusables.length - 1];
    last.focus();
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(window, { key: "Tab", shiftKey: false });
    expect(document.activeElement).toBe(focusables[0]);
  });

  it("should_cycle_shift_tab_backward_from_first_to_last", () => {
    render(
      <Modal open onClose={vi.fn()}>
        <button data-testid="btn1">First</button>
        <button data-testid="btn2">Last</button>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]),[tabindex]:not([tabindex="-1"])',
      ),
    );
    const first = focusables[0];
    first.focus();
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(focusables[focusables.length - 1]);
  });

  it("should_skip_disabled_and_tabindex_negative_elements_in_trap", () => {
    render(
      <Modal open onClose={vi.fn()}>
        <button data-testid="btn1">Btn1</button>
        <button disabled>Disabled</button>
        <div tabIndex={-1}>Hidden</div>
        <button data-testid="btn2">Btn2</button>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    // Focusables: close-button + btn1 + btn2 (disabled and tabindex=-1 excluded)
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]),[tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => !el.hasAttribute("disabled") && el.tabIndex !== -1);
    // btn2 is the last; Tab from it should cycle to close-button (first)
    const last = focusables[focusables.length - 1];
    last.focus();
    fireEvent.keyDown(window, { key: "Tab", shiftKey: false });
    expect(document.activeElement).toBe(focusables[0]);
  });

  it("should_return_focus_to_returnfocusto_on_close", () => {
    const triggerRef = createRef<HTMLButtonElement>();
    const { rerender } = render(
      <div>
        <button ref={triggerRef} data-testid="trigger">
          Open
        </button>
        <Modal open onClose={vi.fn()} returnFocusTo={triggerRef}>
          <button>Action</button>
        </Modal>
      </div>,
    );
    rerender(
      <div>
        <button ref={triggerRef} data-testid="trigger">
          Open
        </button>
        <Modal open={false} onClose={vi.fn()} returnFocusTo={triggerRef}>
          <button>Action</button>
        </Modal>
      </div>,
    );
    expect(document.activeElement).toBe(triggerRef.current);
  });

  it("should_fall_back_focus_to_document_body_when_returnfocusto_unmounts", () => {
    document.body.tabIndex = -1;
    const detachedRef = createRef<HTMLButtonElement>();
    // detachedRef.current is null (never rendered into DOM)
    const { rerender } = render(
      <Modal open onClose={vi.fn()} returnFocusTo={detachedRef}>
        <button>Action</button>
      </Modal>,
    );
    rerender(
      <Modal open={false} onClose={vi.fn()} returnFocusTo={detachedRef}>
        <button>Action</button>
      </Modal>,
    );
    expect(document.activeElement).toBe(document.body);
  });

  it("should_apply_widthclass_to_inner_container", () => {
    render(
      <Modal open onClose={vi.fn()} widthClass="max-w-xl">
        <p>Content</p>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("max-w-xl");
  });

  it("should_default_widthclass_to_max_w_md", () => {
    render(
      <Modal open onClose={vi.fn()}>
        <p>Content</p>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("max-w-md");
  });
});
