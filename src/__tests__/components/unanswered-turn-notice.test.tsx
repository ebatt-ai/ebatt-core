// @vitest-environment jsdom
/**
 * EBATT-789 (PRD A3) — UnansweredTurnNotice: the "no reply was saved" line with Retry.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import UnansweredTurnNotice from "@/components/ai/UnansweredTurnNotice";
import { UNANSWERED_TURN_TEXT } from "@/lib/ai/unanswered-turn";

afterEach(() => cleanup());

describe("UnansweredTurnNotice", () => {
  it("should render the marker text and a Retry button that calls onRetry once when shown", () => {
    const onRetry = vi.fn();
    render(<UnansweredTurnNotice show onRetry={onRetry} />);

    const box = screen.getByRole("status");
    expect(box).toHaveTextContent(UNANSWERED_TURN_TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("should render nothing when show is false", () => {
    const { container } = render(<UnansweredTurnNotice show={false} onRetry={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("should use the Cosmic box for ui=cosmic and the Legacy box by default", () => {
    const { rerender } = render(<UnansweredTurnNotice show onRetry={vi.fn()} ui="cosmic" />);
    expect(screen.getByTestId("unanswered-turn")).toHaveClass("border-rim-hair");

    rerender(<UnansweredTurnNotice show onRetry={vi.fn()} />);
    expect(screen.getByTestId("unanswered-turn")).toHaveClass("border-slate-600");
  });
});
