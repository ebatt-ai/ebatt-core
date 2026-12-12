// @vitest-environment jsdom
/**
 * ExpertReplyClient wiring test (EBATT-269 Sprint 3).
 *
 * Mocks the Sprint-2 useSubmitExpertReply hook so the test never touches
 * @react-pdf/renderer — this is a true wiring test: does the component load the
 * claimed request from the list GET, gate the Submit button on the route's
 * length bounds, build the correct ExpertAdvicePDFProps, and surface the hook's
 * error / success. The live Worker round-trip is proved separately by the
 * Sprint 4 §8.A runtime-acceptance e2e (R1 mock-trap, documented in the plan).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import ExpertReplyClient from "@/app/expert-queue/[id]/ExpertReplyClient";
import {
  useSubmitExpertReply,
  type UseSubmitExpertReplyReturn,
} from "@/hooks/useSubmitExpertReply";

vi.mock("@/hooks/useSubmitExpertReply", () => ({
  useSubmitExpertReply: vi.fn(),
}));

const REQUEST_ID = "req-1";
const EXPERT = { name: "Jane Expert", role: "expert" };

function makeRow(id: string) {
  return {
    request: {
      id,
      status: "in-progress",
      submitted_at: 1700000000,
      claimed_at: 1700000100,
      question_body: "How do I size the battery bank for a 48V telecom site?",
    },
    project: {
      projectId: "proj-1",
      projectName: "North Ridge Telecom",
      projectCode: "NRT-001",
      stage: 3,
    },
    questionExcerpt: "How do I size the battery bank…",
  };
}

function stubListFetch(rows: ReturnType<typeof makeRow>[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        result: { pending: [], inProgressByMe: rows },
      }),
    }),
  );
}

function mockHook(overrides: {
  submitReply?: ReturnType<typeof vi.fn>;
  submitting?: boolean;
  error?: string | null;
}) {
  const submitReply = overrides.submitReply ?? vi.fn().mockResolvedValue({});
  vi.mocked(useSubmitExpertReply).mockReturnValue({
    submitReply:
      submitReply as unknown as UseSubmitExpertReplyReturn["submitReply"],
    submitting: overrides.submitting ?? false,
    error: overrides.error ?? null,
  });
  return submitReply;
}

describe("ExpertReplyClient (EBATT-269 Sprint 3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the question_body and project name after the list load resolves", async () => {
    mockHook({});
    stubListFetch([makeRow(REQUEST_ID)]);
    render(<ExpertReplyClient requestId={REQUEST_ID} expert={EXPERT} />);

    await waitFor(() =>
      expect(
        screen.getByText(/how do i size the battery bank for a 48v/i),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText(/north ridge telecom/i)).toBeInTheDocument();
  });

  it("shows the not-found state and never calls submitReply when the id is absent", async () => {
    const submitReply = mockHook({});
    stubListFetch([makeRow("some-other-id")]);
    render(<ExpertReplyClient requestId={REQUEST_ID} expert={EXPERT} />);

    await waitFor(() =>
      expect(screen.getByText(/request not found/i)).toBeInTheDocument(),
    );
    expect(screen.getByText(/back to queue/i)).toBeInTheDocument();
    expect(submitReply).not.toHaveBeenCalled();
  });

  it("submits with correct ExpertAdvicePDFProps when a ≥20-char reply is entered", async () => {
    const submitReply = mockHook({});
    stubListFetch([makeRow(REQUEST_ID)]);
    render(<ExpertReplyClient requestId={REQUEST_ID} expert={EXPERT} />);

    const textarea = await screen.findByLabelText(/your reply/i);
    const replyText =
      "Use the IEEE 485 method; aim for a 1.25 design margin and verify EOD voltage.";
    fireEvent.change(textarea, { target: { value: replyText } });

    const submitButton = screen.getByRole("button", { name: /submit reply/i });
    expect(submitButton).not.toBeDisabled();
    fireEvent.click(submitButton);

    await waitFor(() => expect(submitReply).toHaveBeenCalledTimes(1));
    const [calledId, props] = submitReply.mock.calls[0];
    expect(calledId).toBe(REQUEST_ID);
    expect(props.reply).toBe(replyText);
    expect(props.question).toBe(
      "How do I size the battery bank for a 48V telecom site?",
    );
    expect(props.expert).toEqual(EXPERT);
    expect(props.submittedAt).toBe(1700000000);
    expect(props.project).toEqual({
      name: "North Ridge Telecom",
      code: "NRT-001",
      stage: 3,
    });
    expect(typeof props.answeredAt).toBe("number");
    expect(Number.isInteger(props.answeredAt)).toBe(true);
    expect(props.answeredAt).toBeGreaterThan(0);
  });

  it("disables Submit when the reply is shorter than 20 chars", async () => {
    mockHook({});
    stubListFetch([makeRow(REQUEST_ID)]);
    render(<ExpertReplyClient requestId={REQUEST_ID} expert={EXPERT} />);

    const textarea = await screen.findByLabelText(/your reply/i);
    fireEvent.change(textarea, { target: { value: "too short" } });

    expect(
      screen.getByRole("button", { name: /submit reply/i }),
    ).toBeDisabled();
  });

  it("surfaces the hook error in a role=alert region", async () => {
    mockHook({ error: "Failed to submit expert reply" });
    stubListFetch([makeRow(REQUEST_ID)]);
    render(<ExpertReplyClient requestId={REQUEST_ID} expert={EXPERT} />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent(
      /failed to submit expert reply/i,
    );
  });

  it("shows the success confirmation when submitReply resolves", async () => {
    const submitReply = vi.fn().mockResolvedValue({
      docRegisterId: "doc-1",
      docVersionId: "ver-1",
      threadId: "thr-1",
      notifiedUser: true,
    });
    mockHook({ submitReply });
    stubListFetch([makeRow(REQUEST_ID)]);
    render(<ExpertReplyClient requestId={REQUEST_ID} expert={EXPERT} />);

    const textarea = await screen.findByLabelText(/your reply/i);
    fireEvent.change(textarea, {
      target: {
        value:
          "Use the IEEE 485 method; aim for a 1.25 design margin and verify EOD voltage.",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /submit reply/i }));

    await waitFor(() =>
      expect(screen.getByText(/reply submitted/i)).toBeInTheDocument(),
    );
  });
});
