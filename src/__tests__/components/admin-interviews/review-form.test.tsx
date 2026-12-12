// @vitest-environment jsdom
/**
 * EBATT-730 Sprint 5 — the confirming-call and record-sheet form (plan §S5.4 4b).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * request is the shipped builder's output (the response-detail.test.tsx:15-21 shape). Fixtures are a
 * full `InterviewReview` with fixed values; pending calls are hand-resolved promises; no timers.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

import ReviewForm, { COHORT_CHANGE_NOTE, REVIEW_HOLDER_SENTENCE } from "@/components/admin-interviews/ReviewForm";
import {
  OPERATOR_RECORD_ROLE_NOTE, OPERATOR_REVIEW_TEXT_MAX, reviewFormBody, reviewFormInput,
  reviewOptionLabel, reviewRequest,
} from "@/lib/interviews/operator-api";
import { INTERVIEW_CALL_MEDIA } from "@/lib/interviews/vocab";
import type { InterviewReview } from "@/lib/interviews/response-types";
import { localDateTimeText } from "@/lib/interviews/local-time";

/**
 * EBATT-838: the timestamp is nested in a <time>, so `getByText(full sentence)` no longer matches
 * the <p>. Match its leading words, then assert the whole sentence and the <time> exactly.
 */
function expectTimeSentence(leading: RegExp, sentence: string, stored: string): void {
  const p = screen.getByText(leading);
  expect(p.textContent).toBe(sentence);
  const time = p.querySelector("time");
  expect(time).not.toBeNull();
  expect(time).toHaveAttribute("datetime", stored);
  expect(time).toHaveTextContent(localDateTimeText(stored));
}

const STORED: InterviewReview = {
  id: "irev-1",
  responseId: "resp-1",
  callHeldAt: "2026-11-10",
  callHeldBy: "usr_ops",
  callMedium: "phone",
  callNotes: "Spoke for 20 minutes",
  closingPaymentForm: "per_lead",
  closingNoNumber: "EUR 40 per lead",
  surprisedText: "Asked about quotes",
  modelChangeOccurred: true,
  modelChangeNote: "Lead price matters",
  recordedBy: "usr_ops",
  createdAt: "2026-11-11T09:00:00Z",
  updatedAt: "2026-11-11T09:00:00Z",
};

const CALL_DATE = "Call date";
const MEDIUM = "How the call was held";
const CALL_NOTES = "Call notes";
const PAYMENT_FORM = "Closing payment form";
const NO_NUMBER = "The number that makes it a no";
const SURPRISED = "What surprised";
const MODEL_CHANGE = "Did the guide's 'changes the model if' condition occur?";
const MODEL_NOTE = "Note on the condition";
const CONTROLS = [CALL_DATE, MEDIUM, CALL_NOTES, PAYMENT_FORM, NO_NUMBER, SURPRISED, MODEL_CHANGE, MODEL_NOTE];
const SAVE = "Save";

function ok(review: InterviewReview) {
  return { ok: true as const, status: 200, result: { review } };
}

function okAt(status: number, review: InterviewReview) {
  return { ok: true as const, status, result: { review } };
}

function refused(status: number, code: string | null, message: string, details: Record<string, unknown> = {}) {
  return { ok: false as const, status, code, message, details };
}

/** A hand-resolved promise, so a test controls when the answer lands. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

interface Overrides {
  review?: InterviewReview | null;
  canRecord?: boolean;
  viewerUserId?: string;
}

function renderForm(overrides: Overrides = {}) {
  const onStale = vi.fn();
  const onSaved = vi.fn();
  const onDirty = vi.fn();
  const view = render(
    <ReviewForm
      responseId="resp-1"
      review={overrides.review === undefined ? STORED : overrides.review}
      canRecord={overrides.canRecord ?? true}
      viewerUserId={overrides.viewerUserId ?? "usr_ops"}
      onStale={onStale}
      onSaved={onSaved}
      onDirtyChange={onDirty}
    />,
  );
  return { ...view, onStale, onSaved, onDirty };
}

function control(label: string): HTMLElement {
  return screen.getByLabelText(label);
}

function noteText(): HTMLElement | null {
  return screen.queryByText(COHORT_CHANGE_NOTE);
}

function lastDirtyCall(onDirty: ReturnType<typeof vi.fn>): unknown[] {
  const calls = onDirty.mock.calls;
  return calls[calls.length - 1] as unknown[];
}

afterEach(() => {
  cleanup();
  api.send.mockReset();
});

describe("EBATT-730 Sprint 5 — the review form", () => {
  it("case 1: the region, the stored call values and the five record-sheet values", () => {
    renderForm();
    expect(screen.getByRole("region", { name: "Confirming call and record sheet" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: SAVE })).toHaveClass("ui-button");
    expect(screen.getByRole("button", { name: SAVE })).toHaveClass("min-h-[44px]");
    expect(control(CALL_DATE)).toHaveValue("2026-11-10");
    expect(control(MEDIUM)).toHaveValue("phone");
    expect(control(CALL_NOTES)).toHaveValue("Spoke for 20 minutes");
    const recordSheet = within(screen.getByRole("group", { name: "Record sheet" }));
    expect(recordSheet.getByLabelText(PAYMENT_FORM)).toHaveValue("per_lead");
    expect(recordSheet.getByLabelText(NO_NUMBER)).toHaveValue("EUR 40 per lead");
    expect(recordSheet.getByLabelText(SURPRISED)).toHaveValue("Asked about quotes");
    expect(recordSheet.getByLabelText(MODEL_CHANGE)).toHaveValue("yes");
    expect(recordSheet.getByLabelText(MODEL_NOTE)).toHaveValue("Lead price matters");
    cleanup();
    renderForm({ review: null });
    for (const label of CONTROLS) expect(control(label)).toHaveValue("");
    expect(screen.queryByText(/Call held on/)).toBeNull();
    expect(screen.queryByText(/Last saved by/)).toBeNull();
  });

  it("case 2: A7 names the viewer or another operator beside the stored user id", () => {
    renderForm();
    expect(screen.getByText("Call held on 2026-11-10 by you (user id usr_ops).")).toBeInTheDocument();
    expectTimeSentence(
      /^Last saved by you/,
      `Last saved by you (user id usr_ops) at ${localDateTimeText(STORED.updatedAt)}.`,
      STORED.updatedAt,
    );
    cleanup();
    renderForm({ viewerUserId: "usr_other" });
    expect(screen.getByText("Call held on 2026-11-10 by another operator (user id usr_ops).")).toBeInTheDocument();
    expectTimeSentence(
      /^Last saved by another operator/,
      `Last saved by another operator (user id usr_ops) at ${localDateTimeText(STORED.updatedAt)}.`,
      STORED.updatedAt,
    );
    cleanup();
    renderForm({ review: { ...STORED, callHeldAt: null } });
    expect(screen.queryByText(/Call held on/)).toBeNull();
    expect(screen.getByText(/Last saved by you \(user id usr_ops\)/)).toBeInTheDocument();
    expect(screen.getByText(REVIEW_HOLDER_SENTENCE)).toBeInTheDocument();
    expect(REVIEW_HOLDER_SENTENCE).toBe("Saving this form records you as the person who held the call.");
  });

  it("case 3: the medium options are 'Not held yet' then the vocabulary in order", () => {
    renderForm();
    const options = Array.from((control(MEDIUM) as HTMLSelectElement).querySelectorAll("option"));
    expect(options.map((option) => [option.value, option.textContent])).toEqual([
      ["", "Not held yet"],
      ...INTERVIEW_CALL_MEDIA.map((value) => [value, reviewOptionLabel(value)]),
    ]);
    expect(control(CALL_NOTES)).toHaveAttribute("maxlength", String(OPERATOR_REVIEW_TEXT_MAX));
  });

  it("case 4: Save sends exactly the library's request", async () => {
    api.send.mockResolvedValue(ok(STORED));
    const { onSaved } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    const outcome = reviewFormBody(reviewFormInput(STORED));
    if (!outcome.ok) throw new Error("the stored review must form a sendable body");
    expect(api.send).toHaveBeenCalledWith(reviewRequest("resp-1", outcome.body));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it("case 5: a pending save disables Save and the eight controls; 200 shows 'Saved' until the next edit", async () => {
    const pending = deferred<ReturnType<typeof ok>>();
    api.send.mockReturnValue(pending.promise);
    const { onSaved, onStale } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    await waitFor(() => expect(screen.getByRole("button", { name: SAVE })).toBeDisabled());
    expect(screen.queryByText("Saved")).toBeNull();
    for (const label of CONTROLS) expect(control(label)).toBeDisabled();

    await act(async () => {
      pending.resolve(ok(STORED));
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onStale).not.toHaveBeenCalled();

    fireEvent.change(control(CALL_NOTES), { target: { value: "Changed after the save" } });
    expect(screen.queryByText("Saved")).toBeNull();
  });

  it("case 6: after a 200 the form shows the server's review, not the one it sent", async () => {
    const fromServer = { ...STORED, callNotes: "Trimmed by server", updatedAt: "2026-11-11T10:00:00Z" };
    api.send.mockResolvedValue(ok(fromServer));
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
    expect(control(CALL_NOTES)).toHaveValue("Trimmed by server");
    expectTimeSentence(
      /^Last saved by you/,
      `Last saved by you (user id usr_ops) at ${localDateTimeText(fromServer.updatedAt)}.`,
      fromServer.updatedAt,
    );
  });

  it("case 7: a 400 invalid_body reads the plain sentence and calls neither callback", async () => {
    api.send.mockResolvedValue(
      refused(400, "invalid_body", "Invalid request body", { fields: ["call.heldAt"] }),
    );
    const { onSaved, onStale } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The call date cannot be in the future or invalid.");
    expect(alert).not.toHaveTextContent("call.heldAt");
    expect(screen.queryByText("Saved")).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onStale).not.toHaveBeenCalled();
  });

  it("case 8: a 404 response_not_found asks the read above to re-read", async () => {
    api.send.mockResolvedValue(refused(404, "response_not_found", "Response not found"));
    const { onSaved, onStale } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Response not found");
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("case 9: a 403 with no code shows the server's message", async () => {
    api.send.mockResolvedValue(refused(403, null, "This role cannot record a call."));
    const { onSaved, onStale } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This role cannot record a call.");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onStale).not.toHaveBeenCalled();
  });

  it("case 10: a 201 is not a save", async () => {
    api.send.mockResolvedValue(okAt(201, STORED));
    const { onSaved } = renderForm();
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The server answered without saving; read the response again.",
    );
    expect(screen.queryByText("Saved")).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("case 11: a date without a medium sends nothing and shows the reason", async () => {
    renderForm({ review: null });
    fireEvent.change(control(CALL_DATE), { target: { value: "2026-11-10" } });
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose how the call was held.");
    expect(api.send).not.toHaveBeenCalled();
  });

  it("case 12: without super_admin the eight controls and Save are disabled with the role note", () => {
    const first = renderForm({ canRecord: false });
    for (const label of CONTROLS) expect(control(label)).toBeDisabled();
    expect(screen.getByRole("button", { name: SAVE })).toBeDisabled();
    expect(screen.getByText(OPERATOR_RECORD_ROLE_NOTE)).toBeInTheDocument();
    first.unmount();
    renderForm();
    for (const label of CONTROLS) expect(control(label)).toBeEnabled();
    expect(screen.queryByText(OPERATOR_RECORD_ROLE_NOTE)).toBeNull();
  });

  it("case 13: A12 reports the edit and shows the cohort-change note until it is undone", async () => {
    const { onDirty } = renderForm();
    expect(onDirty.mock.calls[0]).toEqual(["review", false]);
    expect(noteText()).toBeNull();

    fireEvent.change(control(CALL_NOTES), { target: { value: "Unsaved edit" } });
    await waitFor(() => expect(lastDirtyCall(onDirty)).toEqual(["review", true]));
    expect(noteText()).toBeInTheDocument();

    fireEvent.change(control(CALL_NOTES), { target: { value: STORED.callNotes } });
    await waitFor(() => expect(lastDirtyCall(onDirty)).toEqual(["review", false]));
    expect(noteText()).toBeNull();
  });

  it("case 14: a 200 save and an unmount both report the form clean", async () => {
    api.send.mockResolvedValue(ok(STORED));
    const first = renderForm();
    fireEvent.change(control(CALL_NOTES), { target: { value: "Edited before saving" } });
    await waitFor(() => expect(lastDirtyCall(first.onDirty)).toEqual(["review", true]));
    fireEvent.click(screen.getByRole("button", { name: SAVE }));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
    await waitFor(() => expect(lastDirtyCall(first.onDirty)).toEqual(["review", false]));
    expect(noteText()).toBeNull();
    first.unmount();

    const second = renderForm();
    fireEvent.change(control(CALL_NOTES), { target: { value: "Unsaved at unmount" } });
    await waitFor(() => expect(lastDirtyCall(second.onDirty)).toEqual(["review", true]));
    second.unmount();
    expect(lastDirtyCall(second.onDirty)).toEqual(["review", false]);
  });

  it("case 15: the cohort-change note is A14's wording", () => {
    expect(COHORT_CHANGE_NOTE).toBe("Changing the cohort above discards unsaved changes here.");
  });

  it("case 16: the Call date input is bounded by the operator's local today", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 10, 30, 12));
      renderForm();
      expect(control(CALL_DATE)).toHaveAttribute("max", "2026-11-30");
    } finally {
      vi.useRealTimers();
    }
  });
});
