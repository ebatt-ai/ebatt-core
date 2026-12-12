// @vitest-environment jsdom
/**
 * EBATT-481 Sprint 5 — ThumbFeedback as reached through the two chat renderers.
 *
 * Two stub shapes, and the difference matters (plan §5). `ThumbFeedback` renders
 * its reason group whenever `current` exists (SPEC §4.8), where `current` is
 * `fb.byMessageId[serverMessageId]`. A click against a STATIC stub therefore opens
 * nothing — T7/T8/T9 use the stateful stub, whose `submitVote` writes the entry and
 * re-renders.
 *
 * Chip assertions go through `data-qualifier` (ThumbFeedback.tsx), never label text,
 * which is `q.replace(/_/g," ")`.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React, { useCallback, useState } from "react";
import type { UIMessage } from "ai";

vi.mock("@/components/ai/ToolResultCard", () => ({
  __esModule: true,
  default: () => null,
  TOOL_DISPLAY_NAMES: {} as Record<string, string>,
}));

vi.mock("@/components/ai/StreamingTextRenderer", () => ({
  __esModule: true,
  default: ({ text }: { text: string }) => React.createElement("span", null, text),
}));

vi.mock("ai", () => ({
  isToolUIPart: () => false,
  getToolName: () => "unknown",
}));

import CosmicChatMessage from "@/components/ai/CosmicChatMessage";
import LegacyChatMessage from "@/components/ai/LegacyChatMessage";
import { MessageFeedbackProvider } from "@/components/ai/MessageFeedbackContext";
import type { MessageFeedbackState } from "@/hooks/useMessageFeedback";
import type { PublicFeedback } from "@/lib/ai/feedback-projection";
import {
  FEEDBACK_COMMENT_MAX_CHARS,
  FEEDBACK_QUALIFIERS,
  type FeedbackQualifier,
} from "@/lib/ai/feedback-schemas";

const SERVER_ID = "srv-msg-1";
const UP_LABEL = "Helpful answer";
const DOWN_LABEL = "Unhelpful answer";

function makeMessage(
  role: "user" | "assistant",
  text: string,
  serverMessageId?: string,
): UIMessage {
  return {
    id: "sdk-id",
    role,
    content: text,
    parts: [{ type: "text" as const, text }],
    ...(serverMessageId ? { metadata: { serverMessageId } } : {}),
  } as UIMessage;
}

function makeEntry(
  vote: 1 | -1,
  qualifier: FeedbackQualifier | null = null,
): PublicFeedback {
  return {
    messageId: SERVER_ID,
    vote,
    qualifier,
    comment: null,
    createdAt: 0,
    updatedAt: 0,
  };
}

/** Static stub — sufficient for the render-gate cases, not for the panel. */
function staticState(
  overrides: Partial<MessageFeedbackState> = {},
): MessageFeedbackState {
  return {
    byMessageId: {},
    pending: new Set<string>(),
    enabled: true,
    submitVote: vi.fn(async () => true),
    retractVote: vi.fn(async () => {}),
    ...overrides,
  };
}

const submitSpy = vi.fn();
const retractSpy = vi.fn();

/**
 * Stateful stub. `submitVote` writes the entry into `byMessageId` and
 * re-renders, which is what makes `current` truthy and the panel appear.
 */
function StatefulProvider({
  initial = null,
  children,
}: {
  initial?: PublicFeedback | null;
  children: React.ReactNode;
}): React.ReactElement {
  const [byMessageId, setByMessageId] = useState<
    Record<string, PublicFeedback | null>
  >(initial ? { [SERVER_ID]: initial } : {});

  const submitVote = useCallback(
    async (
      messageId: string,
      vote: 1 | -1,
      opts?: { qualifier?: FeedbackQualifier; comment?: string },
    ): Promise<boolean> => {
      submitSpy(messageId, vote, opts);
      setByMessageId((prev) => ({
        ...prev,
        [messageId]: { ...makeEntry(vote), qualifier: opts?.qualifier ?? null },
      }));
      return true;
    },
    [],
  );

  const retractVote = useCallback(async (messageId: string): Promise<void> => {
    retractSpy(messageId);
    setByMessageId((prev) => ({ ...prev, [messageId]: null }));
  }, []);

  const value: MessageFeedbackState = {
    byMessageId,
    pending: new Set<string>(),
    enabled: true,
    submitVote,
    retractVote,
  };
  return <MessageFeedbackProvider value={value}>{children}</MessageFeedbackProvider>;
}

function renderWith(
  ui: React.ReactElement,
  state: MessageFeedbackState = staticState(),
): ReturnType<typeof render> {
  return render(<MessageFeedbackProvider value={state}>{ui}</MessageFeedbackProvider>);
}

describe("EBATT-481 §4.7 — ThumbFeedback wired into both chat renderers", () => {
  afterEach(() => {
    cleanup();
    submitSpy.mockClear();
    retractSpy.mockClear();
  });

  it("T1: Cosmic renders both thumbs for a persisted, non-streaming assistant message", () => {
    renderWith(
      <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />,
    );
    expect(screen.getByLabelText(UP_LABEL)).toBeInTheDocument();
    expect(screen.getByLabelText(DOWN_LABEL)).toBeInTheDocument();
  });

  it("T2: Legacy renders both thumbs for the same fixture", () => {
    renderWith(
      <LegacyChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />,
    );
    expect(screen.getByLabelText(UP_LABEL)).toBeInTheDocument();
    expect(screen.getByLabelText(DOWN_LABEL)).toBeInTheDocument();
  });

  it("T3: no thumbs while the message is streaming (FR-3), in either renderer", () => {
    const msg = makeMessage("assistant", "Hi", SERVER_ID);
    renderWith(<CosmicChatMessage message={msg} isStreaming />);
    expect(screen.queryByLabelText(UP_LABEL)).toBeNull();
    cleanup();
    renderWith(<LegacyChatMessage message={msg} isStreaming />);
    expect(screen.queryByLabelText(UP_LABEL)).toBeNull();
  });

  it("T4: no thumbs for an assistant message with no metadata (anon / unpersisted)", () => {
    renderWith(<CosmicChatMessage message={makeMessage("assistant", "Hi")} />);
    expect(screen.queryByLabelText(UP_LABEL)).toBeNull();
    cleanup();
    renderWith(<LegacyChatMessage message={makeMessage("assistant", "Hi")} />);
    expect(screen.queryByLabelText(UP_LABEL)).toBeNull();
  });

  it("T5: no thumbs on a user message even when metadata carries an id (shared Legacy bubble)", () => {
    const msg = makeMessage("user", "Hi", SERVER_ID);
    renderWith(<LegacyChatMessage message={msg} />);
    expect(screen.queryByLabelText(UP_LABEL)).toBeNull();
    cleanup();
    renderWith(<CosmicChatMessage message={msg} />);
    expect(screen.queryByLabelText(UP_LABEL)).toBeNull();
  });

  it("T6: with no provider at all the message text still renders and no thumbs appear", () => {
    render(<CosmicChatMessage message={makeMessage("assistant", "Bare mount", SERVER_ID)} />);
    expect(screen.getByText("Bare mount")).toBeInTheDocument();
    expect(screen.queryByLabelText(UP_LABEL)).toBeNull();
    cleanup();
    // enabled:false is the anon / no-thread state and must render nothing either.
    renderWith(
      <CosmicChatMessage message={makeMessage("assistant", "Disabled", SERVER_ID)} />,
      staticState({ enabled: false }),
    );
    expect(screen.getByText("Disabled")).toBeInTheDocument();
    expect(screen.queryByLabelText(UP_LABEL)).toBeNull();
  });

  it("T7: clicking 👎 submits (id, -1) once and renders the reason chips", () => {
    render(
      <StatefulProvider>
        <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />
      </StatefulProvider>,
    );
    expect(screen.queryByTestId("vote-reason-chips")).toBeNull();
    fireEvent.click(screen.getByLabelText(DOWN_LABEL));
    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(submitSpy).toHaveBeenCalledWith(SERVER_ID, -1, undefined);
    expect(screen.getByRole("group")).toBeInTheDocument();
    expect(screen.getByTestId("vote-reason-chips")).toBeInTheDocument();
  });

  it("T7b: a blur outside the control leaves the reason chips mounted", () => {
    render(
      <StatefulProvider>
        <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />
      </StatefulProvider>,
    );
    fireEvent.click(screen.getByLabelText(DOWN_LABEL));
    fireEvent.blur(screen.getByTestId("vote-reason-chips"));
    expect(screen.getByTestId("vote-reason-chips")).toBeInTheDocument();
  });

  it("T7c: a rehydrated vote renders the reason chips before any click", () => {
    render(
      <StatefulProvider initial={makeEntry(-1)}>
        <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />
      </StatefulProvider>,
    );
    expect(screen.getByTestId("vote-reason-chips")).toBeInTheDocument();
  });

  it("T7d: the up-vote chip set is exactly ['great', 'other']", () => {
    const { container } = render(
      <StatefulProvider initial={makeEntry(1)}>
        <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />
      </StatefulProvider>,
    );
    const rendered = Array.from(
      container.querySelectorAll("[data-qualifier]"),
    ).map((el) => el.getAttribute("data-qualifier"));
    expect(rendered).toEqual(["great", "other"]);
  });

  it("T7e: clicking 'other' on an up-vote re-POSTs the vote with the qualifier", () => {
    const { container } = render(
      <StatefulProvider initial={makeEntry(1)}>
        <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />
      </StatefulProvider>,
    );
    const other = container.querySelector('[data-qualifier="other"]');
    expect(other).not.toBeNull();
    fireEvent.click(other as Element);
    expect(submitSpy).toHaveBeenCalledWith(SERVER_ID, 1, { qualifier: "other" });
  });

  it("T8: the expanded chip row is exactly FEEDBACK_QUALIFIERS minus 'great'", () => {
    const { container } = render(
      <StatefulProvider>
        <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />
      </StatefulProvider>,
    );
    fireEvent.click(screen.getByLabelText(DOWN_LABEL));
    const rendered = Array.from(
      container.querySelectorAll("[data-qualifier]"),
    ).map((el) => el.getAttribute("data-qualifier"));
    expect(rendered).toEqual(FEEDBACK_QUALIFIERS.filter((q) => q !== "great"));
  });

  it("T9: clicking the already-selected thumb retracts and does not re-submit", () => {
    render(
      <StatefulProvider initial={makeEntry(1)}>
        <LegacyChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />
      </StatefulProvider>,
    );
    fireEvent.click(screen.getByLabelText(UP_LABEL));
    expect(retractSpy).toHaveBeenCalledWith(SERVER_ID);
    expect(submitSpy).not.toHaveBeenCalled();
  });

  it("T10: the comment textarea caps at FEEDBACK_COMMENT_MAX_CHARS", () => {
    render(
      <StatefulProvider>
        <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />
      </StatefulProvider>,
    );
    fireEvent.click(screen.getByLabelText(DOWN_LABEL));
    expect(screen.getByLabelText("Optional comment")).toHaveAttribute(
      "maxlength",
      String(FEEDBACK_COMMENT_MAX_CHARS),
    );
  });
});

/**
 * EBATT-958 Sprint 2 (§4.5): the reloaded selected state, note clearing and the
 * truthful "Sent" cue. Both thumbs carry stable testids and `data-selected`, and
 * the selected treatment is a Tailwind-emitted ring (operator amendment 4).
 */
describe("EBATT-958 — ThumbFeedback vote state and Send confirmation", () => {
  afterEach(() => {
    cleanup();
    submitSpy.mockClear();
    retractSpy.mockClear();
  });

  it("958-1 cosmic: a rehydrated up-vote is visibly selected, the down thumb is not", () => {
    renderWith(
      <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />,
      staticState({ byMessageId: { [SERVER_ID]: makeEntry(1) } }),
    );
    const up = screen.getByTestId("thumb-up");
    const down = screen.getByTestId("thumb-down");
    expect(up).toHaveAttribute("aria-pressed", "true");
    expect(up).toHaveAttribute("data-selected", "true");
    expect(up.className).toContain("ring-rim");
    expect(down).toHaveAttribute("aria-pressed", "false");
    expect(down).toHaveAttribute("data-selected", "false");
  });

  it("958-2 legacy: a rehydrated up-vote carries the cyan ring", () => {
    renderWith(
      <LegacyChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />,
      staticState({ byMessageId: { [SERVER_ID]: makeEntry(1) } }),
    );
    const up = screen.getByTestId("thumb-up");
    expect(up).toHaveAttribute("data-selected", "true");
    expect(up.className).toContain("ring-cyan-400");
    expect(screen.getByTestId("thumb-down")).toHaveAttribute("data-selected", "false");
  });

  it("958-3 no vote: neither thumb is selected", () => {
    renderWith(<CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />);
    expect(screen.getByTestId("thumb-up")).toHaveAttribute("data-selected", "false");
    expect(screen.getByTestId("thumb-down")).toHaveAttribute("data-selected", "false");
  });

  it("958-4 changing the vote clears a typed note", () => {
    render(
      <StatefulProvider initial={makeEntry(1)}>
        <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />
      </StatefulProvider>,
    );
    const note = screen.getByLabelText("Optional comment") as HTMLTextAreaElement;
    fireEvent.change(note, { target: { value: "written for the up-vote" } });
    expect(note.value).toBe("written for the up-vote");
    fireEvent.click(screen.getByTestId("thumb-down"));
    expect(
      (screen.getByLabelText("Optional comment") as HTMLTextAreaElement).value,
    ).toBe("");
  });

  it("958-5 a confirmed Send clears the note and shows Sent; the panel stays open", async () => {
    render(
      <StatefulProvider initial={makeEntry(1, "great")}>
        <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />
      </StatefulProvider>,
    );
    fireEvent.change(screen.getByLabelText("Optional comment"), {
      target: { value: "note" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(screen.getByTestId("feedback-sent")).toHaveTextContent("Sent"));
    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(submitSpy).toHaveBeenCalledWith(SERVER_ID, 1, {
      qualifier: "great",
      comment: "note",
    });
    expect(
      (screen.getByLabelText("Optional comment") as HTMLTextAreaElement).value,
    ).toBe("");
    expect(screen.getByTestId("vote-reason-chips")).toBeInTheDocument();
  });

  it("958-6 a failed Send shows no cue and keeps the note", async () => {
    const failSpy = vi.fn(async () => false);
    renderWith(
      <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />,
      staticState({
        byMessageId: { [SERVER_ID]: makeEntry(1, "great") },
        submitVote: failSpy,
      }),
    );
    fireEvent.change(screen.getByLabelText("Optional comment"), {
      target: { value: "keep me" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(failSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("feedback-sent")).toBeNull();
    expect(
      (screen.getByLabelText("Optional comment") as HTMLTextAreaElement).value,
    ).toBe("keep me");
    expect(screen.getByTestId("vote-reason-chips")).toBeInTheDocument();
  });

  it("958-7 clicking a qualifier clears a visible Sent cue", async () => {
    const { container } = render(
      <StatefulProvider initial={makeEntry(1, "great")}>
        <CosmicChatMessage message={makeMessage("assistant", "Hi", SERVER_ID)} />
      </StatefulProvider>,
    );
    fireEvent.change(screen.getByLabelText("Optional comment"), {
      target: { value: "note" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByTestId("feedback-sent")).toBeInTheDocument());

    fireEvent.click(container.querySelector('[data-qualifier="other"]') as Element);
    await waitFor(() => expect(screen.queryByTestId("feedback-sent")).toBeNull());
  });
});
