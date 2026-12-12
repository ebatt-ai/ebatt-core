// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import ResumeBanner from "@/components/ai/ResumeBanner";
import type {
  AiThreadRow,
  AiThreadCheckpointRow,
} from "@/lib/ai/chat-store";

// --- Fixtures ---

const NOW_SECONDS = Math.floor(Date.now() / 1000);

function makeThread(overrides: Partial<AiThreadRow> = {}): AiThreadRow {
  return {
    id: "thread-1",
    tenant_id: "tenant-1",
    user_id: "user-1",
    project_context_id: "proj-1",
    status: "active",
    total_turns: 7,
    last_compacted_at: null,
    last_message_at: NOW_SECONDS - 7200, // 2 hours ago (unix-epoch SECONDS, R6)
    created_at: NOW_SECONDS - 86400,
    archived_at: null,
    deleted_at: null,
    ...overrides,
  };
}

function makeCheckpoint(
  overrides: Partial<AiThreadCheckpointRow> = {},
): AiThreadCheckpointRow {
  return {
    id: "ckpt-1",
    thread_id: "thread-1",
    through_turn_index: 30,
    summary_text:
      "User is sizing a 48V VRLA bank for a 1-hour backup load and chose EverExceed cells.",
    decisions_json: null,
    source_turn_count: 30,
    created_at: NOW_SECONDS - 3600,
    ...overrides,
  };
}

describe("ResumeBanner (EBATT-221 Sprint 4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it("renders with a thread and a relative last_message_at + turn count", () => {
    render(
      <ResumeBanner
        thread={makeThread()}
        checkpoint={null}
        lastMessageAt={NOW_SECONDS - 7200}
        shownTurns={7}
        conversationTurns={7}
        hasOlder={false}
        onStartFresh={vi.fn()}
      />,
    );
    expect(screen.getByTestId("resume-banner")).toBeInTheDocument();
    // Relative timestamp rendered as "N hours ago".
    expect(screen.getByText(/ago/i)).toBeInTheDocument();
    // Turn count surfaced.
    expect(screen.getByText(/7 turns/i)).toBeInTheDocument();
  });

  it("renders nothing when thread is null", () => {
    const { container } = render(
      <ResumeBanner
        thread={null}
        checkpoint={makeCheckpoint()}
        lastMessageAt={NOW_SECONDS}
        shownTurns={7}
        conversationTurns={7}
        hasOlder={false}
        onStartFresh={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByTestId("resume-banner")).not.toBeInTheDocument();
  });

  it("calls onStartFresh when 'Start fresh' is clicked", () => {
    const onStartFresh = vi.fn();
    render(
      <ResumeBanner
        thread={makeThread()}
        checkpoint={null}
        lastMessageAt={NOW_SECONDS}
        shownTurns={7}
        conversationTurns={7}
        hasOlder={false}
        onStartFresh={onStartFresh}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /start fresh/i }));
    expect(onStartFresh).toHaveBeenCalledTimes(1);
  });

  it("shows the checkpoint summary_text excerpt when a checkpoint exists", () => {
    render(
      <ResumeBanner
        thread={makeThread()}
        checkpoint={makeCheckpoint()}
        lastMessageAt={NOW_SECONDS}
        shownTurns={7}
        conversationTurns={7}
        hasOlder={false}
        onStartFresh={vi.fn()}
      />,
    );
    const summary = screen.getByTestId("resume-checkpoint-summary");
    expect(summary).toBeInTheDocument();
    expect(summary).toHaveTextContent(/EverExceed cells/i);
  });

  it("exposes an aria-live region for the Start-fresh confirmation", () => {
    render(
      <ResumeBanner
        thread={makeThread()}
        checkpoint={null}
        lastMessageAt={NOW_SECONDS}
        shownTurns={7}
        conversationTurns={7}
        hasOlder={false}
        onStartFresh={vi.fn()}
      />,
    );
    const live = screen.getByTestId("resume-confirmation");
    expect(live).toHaveAttribute("aria-live", "polite");
    expect(live).toHaveAttribute("role", "status");
    // Empty until the user starts fresh; populated afterwards.
    expect(live).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole("button", { name: /start fresh/i }));
    expect(live).toHaveTextContent(/fresh conversation/i);
  });

  // --- EBATT-972: counted copy, conditional paging button, older-page error ---

  it("says how many turns are shown when the loaded page is smaller than the conversation", () => {
    render(
      <ResumeBanner
        thread={makeThread()}
        checkpoint={null}
        lastMessageAt={NOW_SECONDS}
        shownTurns={18}
        conversationTurns={42}
        hasOlder={true}
        onStartFresh={vi.fn()}
      />,
    );
    expect(screen.getByTestId("resume-turn-count")).toHaveTextContent(
      "18 of 42 turns shown",
    );
  });

  it("offers no 'View prior turns' button when no older rows exist", () => {
    render(
      <ResumeBanner
        thread={makeThread()}
        checkpoint={null}
        lastMessageAt={NOW_SECONDS}
        shownTurns={7}
        conversationTurns={7}
        hasOlder={false}
        onViewPriorTurns={vi.fn()}
        onStartFresh={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /view prior turns/i }),
    ).not.toBeInTheDocument();
  });

  it("calls onViewPriorTurns once when older rows exist", () => {
    const onViewPriorTurns = vi.fn();
    render(
      <ResumeBanner
        thread={makeThread()}
        checkpoint={null}
        lastMessageAt={NOW_SECONDS}
        shownTurns={18}
        conversationTurns={42}
        hasOlder={true}
        onViewPriorTurns={onViewPriorTurns}
        onStartFresh={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /view prior turns/i }));
    expect(onViewPriorTurns).toHaveBeenCalledTimes(1);
  });

  it("disables the paging button and announces a load in flight", () => {
    render(
      <ResumeBanner
        thread={makeThread()}
        checkpoint={null}
        lastMessageAt={NOW_SECONDS}
        shownTurns={18}
        conversationTurns={42}
        hasOlder={true}
        isLoadingOlder={true}
        onViewPriorTurns={vi.fn()}
        onStartFresh={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: /loading older turns/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
  });

  it("surfaces an older-page error in a status region", () => {
    render(
      <ResumeBanner
        thread={makeThread()}
        checkpoint={null}
        lastMessageAt={NOW_SECONDS}
        shownTurns={18}
        conversationTurns={42}
        hasOlder={true}
        olderError="Could not load older turns"
        onViewPriorTurns={vi.fn()}
        onStartFresh={vi.fn()}
      />,
    );
    const statuses = screen.getAllByRole("status");
    expect(
      statuses.some((el) =>
        el.textContent?.includes("Could not load older turns"),
      ),
    ).toBe(true);
  });
});
