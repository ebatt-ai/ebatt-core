// @vitest-environment jsdom
/**
 * EBATT-730 Sprint 7 — the verdict form (plan §S7.4 4a).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * request is the shipped builder's output (the review-form.test.tsx:17-20 shape). Fixtures are a full
 * `ResponseDetailResult` for a complete A4 response at `A4@2` (goal hypotheses H5 and H9), with one
 * stored H5 verdict; pending calls are hand-resolved promises; no timers, no clock.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

import VerdictForm, {
  INCOMPLETE_SENTENCE, NO_BANK_SENTENCE, NO_GOALS_SENTENCE, NS_VERDICT_SENTENCE, VERDICT_OWNER_SENTENCE,
} from "@/components/admin-interviews/VerdictForm";
import { COHORT_CHANGE_NOTE } from "@/components/admin-interviews/ReviewForm";
import {
  OPERATOR_RECORD_ROLE_NOTE, OPERATOR_VERDICT_EVIDENCE_MAX, verdictFormBody, verdictRequest,
  type ResponseDetailResult,
} from "@/lib/interviews/operator-api";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { operatorBankView } from "@/lib/interviews/content/question-tags";
import type { InterviewAnswer, InterviewVerdict } from "@/lib/interviews/response-types";
import type { ReviewArtefactSummary } from "@/lib/interviews/response-detail";
import type { ReviewResponseSummary } from "@/lib/interviews/review-queries";
import { localDateTimeText } from "@/lib/interviews/local-time";

function summary(overrides: Partial<ReviewResponseSummary> = {}): ReviewResponseSummary {
  return {
    id: "resp-1",
    respondentId: "respd-1",
    cohortId: "cohort-a",
    kind: "interview",
    guideId: "A4",
    bankVersion: "A4@2",
    mode: "form",
    status: "complete",
    completionBasis: "respondent_submitted",
    startedAt: "2026-11-10T09:00:00Z",
    completedAt: "2026-11-10T09:30:00Z",
    respondentSource: "invitation",
    organisationName: "Org A",
    channelRole: "installer",
    answerCount: 2,
    callRecorded: false,
    verdictCount: 1,
    ...overrides,
  };
}

function answer(id: string, questionId: string): InterviewAnswer {
  return {
    id,
    responseId: "resp-1",
    questionId,
    questionRev: 1,
    disposition: "answered",
    answerText: "answered",
    structured: null,
    source: "form",
    sourceMessageSeqs: null,
    aiSummary: null,
    aiSummaryModel: null,
    createdAt: "2026-11-10T09:10:00Z",
    updatedAt: "2026-11-10T09:10:00Z",
  };
}

const ARTEFACT: ReviewArtefactSummary = {
  id: "iart_1",
  respondentId: "respd-1",
  responseId: "resp-1",
  questionId: "A4.08",
  fileName: "quote.pdf",
  contentType: "application/pdf",
  sizeBytes: 2048,
  sha256: "0".repeat(64),
  description: null,
  uploadedBy: "respd-1",
  status: "stored",
  createdAt: "2026-11-10T09:20:00Z",
};

const STORED_H5: InterviewVerdict = {
  id: "iver-1",
  responseId: "resp-1",
  hypothesisId: "H5",
  verdict: "supports",
  evidenceText: "Pays per lead",
  evidenceAnswerId: "ians_1",
  evidenceArtefactId: null,
  recordedBy: "usr_ops",
  recordedAt: "2026-11-11T09:00:00Z",
};

/** The saved H9 the server echoes: trimmed evidence, the artefact link. */
const SAVED_H9: InterviewVerdict = {
  ...STORED_H5,
  id: "iver-2",
  hypothesisId: "H9",
  verdict: "contradicts",
  evidenceText: "Quotes are free",
  evidenceAnswerId: null,
  evidenceArtefactId: "iart_1",
  recordedBy: "viewer-1",
  recordedAt: "2026-11-11T10:00:00Z",
};

function detail(overrides: Partial<ResponseDetailResult> = {}): ResponseDetailResult {
  return {
    response: summary(),
    respondent: {
      id: "respd-1",
      cohortId: "cohort-a",
      source: "invitation",
      email: "pat@example.invalid",
      personName: "Pat Example",
      organisationName: "Org A",
      roleTitle: null,
      channelRole: "installer",
      country: "GB",
      sectors: ["telecom_standby"],
      sectorOther: null,
    },
    consent: null,
    bank: operatorBankView(bankSet("A4", "A4@2")!),
    answers: [answer("ians_1", "A4.03"), answer("ians_2", "A4.08")],
    transcript: [],
    artefacts: [ARTEFACT],
    review: null,
    verdicts: [STORED_H5],
    ...overrides,
  };
}

function ok(verdict: InterviewVerdict) {
  return { ok: true as const, status: 200, result: { verdict } };
}

function okAt(status: number, verdict: InterviewVerdict) {
  return { ok: true as const, status, result: { verdict } };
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
  detail?: Partial<ResponseDetailResult>;
  canRecord?: boolean;
  viewerUserId?: string;
}

function renderForm(overrides: Overrides = {}) {
  const onStale = vi.fn();
  const onSaved = vi.fn();
  const onDirty = vi.fn();
  const view = render(
    <VerdictForm
      detail={detail(overrides.detail)}
      canRecord={overrides.canRecord ?? true}
      viewerUserId={overrides.viewerUserId ?? "viewer-1"}
      onStale={onStale}
      onSaved={onSaved}
      onDirtyChange={onDirty}
    />,
  );
  return { ...view, onStale, onSaved, onDirty };
}

function row(hypothesisId: string) {
  return within(screen.getByRole("group", { name: hypothesisId }));
}

/**
 * EBATT-838: the timestamp is nested in a <time>, so `getByText(full sentence)` no longer matches
 * the <p>. Match its leading words, then assert the whole sentence and the <time> exactly.
 */
function expectRowTimeSentence(
  scope: ReturnType<typeof row>, leading: RegExp, sentence: string, stored: string,
): void {
  const p = scope.getByText(leading);
  expect(p.textContent).toBe(sentence);
  const time = p.querySelector("time");
  expect(time).not.toBeNull();
  expect(time).toHaveAttribute("datetime", stored);
  expect(time).toHaveTextContent(localDateTimeText(stored));
}

function verdictSelect(hypothesisId: string): HTMLSelectElement {
  return row(hypothesisId).getAllByRole("combobox")[0] as HTMLSelectElement;
}

function linkSelect(hypothesisId: string): HTMLSelectElement {
  return row(hypothesisId).getAllByRole("combobox")[1] as HTMLSelectElement;
}

function evidenceBox(hypothesisId: string): HTMLTextAreaElement {
  return row(hypothesisId).getByRole("textbox") as HTMLTextAreaElement;
}

function saveButton(hypothesisId: string): HTMLElement {
  return row(hypothesisId).getByRole("button", { name: "Save" });
}

function optionsOf(select: HTMLSelectElement): string[][] {
  return Array.from(select.querySelectorAll("option")).map((option) => [option.value, option.textContent ?? ""]);
}

afterEach(() => {
  cleanup();
  api.send.mockReset();
});

describe("EBATT-730 Sprint 7 — the verdict form", () => {
  it("case 1: a complete A4 response renders one group per goal hypothesis, in the bank's order", () => {
    renderForm();
    expect(screen.getByRole("region", { name: "Verdicts" })).toBeInTheDocument();
    expect(screen.getByText(VERDICT_OWNER_SENTENCE)).toBeInTheDocument();
    const groups = screen.getAllByRole("group");
    expect(groups.map((group) => group.querySelector("legend")?.textContent)).toEqual(["H5", "H9"]);
  });

  it("case 2: A7 leaves an unrecorded row blank, from 'Choose a verdict' to no link", () => {
    renderForm();
    expect(verdictSelect("H9")).toHaveValue("");
    expect(optionsOf(verdictSelect("H9"))).toEqual([
      ["", "Choose a verdict"],
      ["supports", "Supports"],
      ["contradicts", "Contradicts"],
      ["no_evidence", "No evidence"],
    ]);
    expect(evidenceBox("H9")).toHaveValue("");
    expect(linkSelect("H9")).toHaveValue("");
    expect(row("H9").queryByText(/Recorded by/)).toBeNull();
  });

  it("case 3: a stored verdict fills its row and names the viewer or another operator", () => {
    renderForm({ viewerUserId: "usr_ops" });
    expect(verdictSelect("H5")).toHaveValue("supports");
    expect(evidenceBox("H5")).toHaveValue("Pays per lead");
    expect(linkSelect("H5")).toHaveValue("answer:ians_1");
    expectRowTimeSentence(
      row("H5"),
      /^Recorded by you/,
      `Recorded by you (user id usr_ops) at ${localDateTimeText(STORED_H5.recordedAt)}.`,
      STORED_H5.recordedAt,
    );

    cleanup();
    renderForm();
    expectRowTimeSentence(
      row("H5"),
      /^Recorded by another operator/,
      `Recorded by another operator (user id usr_ops) at ${localDateTimeText(STORED_H5.recordedAt)}.`,
      STORED_H5.recordedAt,
    );
  });

  it("case 4: the link select offers every answer then every stored file, and nothing else", () => {
    renderForm();
    expect(optionsOf(linkSelect("H9"))).toEqual([
      ["", "No link"],
      ["answer:ians_1", "Answer A4.03"],
      ["answer:ians_2", "Answer A4.08"],
      ["artefact:iart_1", "File quote.pdf"],
    ]);
  });

  it("case 5: Save sends exactly the library's request for that row", async () => {
    api.send.mockResolvedValue(ok(SAVED_H9));
    renderForm();
    fireEvent.change(verdictSelect("H9"), { target: { value: "contradicts" } });
    fireEvent.change(evidenceBox("H9"), { target: { value: "  Quotes are free  " } });
    fireEvent.change(linkSelect("H9"), { target: { value: "artefact:iart_1" } });
    fireEvent.click(saveButton("H9"));

    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    const outcome = verdictFormBody({
      hypothesisId: "H9",
      verdict: "contradicts",
      evidenceText: "  Quotes are free  ",
      link: "artefact:iart_1",
    });
    if (!outcome.ok) throw new Error("the row's values must form a sendable body");
    expect(api.send).toHaveBeenCalledWith(verdictRequest("resp-1", outcome.body));
  });

  it("case 6: 'Saved' shows only after a 200, disables only its own row, and goes on the next edit", async () => {
    const pending = deferred<ReturnType<typeof ok>>();
    api.send.mockReturnValue(pending.promise);
    const { onSaved, onStale } = renderForm();
    fireEvent.change(verdictSelect("H9"), { target: { value: "contradicts" } });
    fireEvent.change(evidenceBox("H9"), { target: { value: "Quotes are free" } });
    fireEvent.click(saveButton("H9"));

    await waitFor(() => expect(saveButton("H9")).toBeDisabled());
    expect(screen.queryByRole("status")).toBeNull();
    expect(verdictSelect("H9")).toBeDisabled();
    expect(evidenceBox("H9")).toBeDisabled();
    expect(saveButton("H5")).toBeEnabled();

    await act(async () => {
      pending.resolve(ok(SAVED_H9));
    });
    expect(row("H9").getByRole("status")).toHaveTextContent("Saved");
    expect(row("H5").queryByRole("status")).toBeNull();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onStale).not.toHaveBeenCalled();
    expect(row("H9").getByText(/Recorded by you \(user id viewer-1\)/)).toBeInTheDocument();

    fireEvent.change(evidenceBox("H9"), { target: { value: "Changed after the save" } });
    expect(row("H9").queryByRole("status")).toBeNull();
  });

  it("case 7: a row the form cannot send shows the reason and sends nothing", async () => {
    renderForm();
    fireEvent.click(saveButton("H9"));
    expect(await row("H9").findByRole("alert")).toHaveTextContent("Choose a verdict.");
    expect(api.send).not.toHaveBeenCalled();

    fireEvent.change(verdictSelect("H9"), { target: { value: "supports" } });
    fireEvent.click(saveButton("H9"));
    expect(await row("H9").findByRole("alert")).toHaveTextContent("Write the evidence sentence.");
    expect(api.send).not.toHaveBeenCalled();
  });

  it("case 8: a 400 shows the server's message, naming fields when it names them", async () => {
    api.send.mockResolvedValue(refused(400, "evidence_not_found", "Evidence not found"));
    const first = renderForm();
    fireEvent.change(verdictSelect("H9"), { target: { value: "supports" } });
    fireEvent.change(evidenceBox("H9"), { target: { value: "Pays per lead" } });
    fireEvent.click(saveButton("H9"));
    expect(await row("H9").findByRole("alert")).toHaveTextContent("Evidence not found");
    expect(row("H9").queryByRole("status")).toBeNull();
    expect(first.onSaved).not.toHaveBeenCalled();
    expect(first.onStale).not.toHaveBeenCalled();

    cleanup();
    api.send.mockResolvedValue(
      refused(400, "invalid_body", "Invalid request body", { fields: ["evidenceText"] }),
    );
    renderForm();
    fireEvent.change(verdictSelect("H9"), { target: { value: "supports" } });
    fireEvent.change(evidenceBox("H9"), { target: { value: "Pays per lead" } });
    fireEvent.click(saveButton("H9"));
    expect(await row("H9").findByRole("alert")).toHaveTextContent("Give the evidence for this verdict.");
  });

  it("case 9: a 409 and a 404 each ask the read above to re-read", async () => {
    for (const [status, code] of [[409, "response_not_complete"], [404, "response_not_found"]] as const) {
      api.send.mockResolvedValue(refused(status, code, "Refused"));
      const { onStale, onSaved, unmount } = renderForm();
      fireEvent.change(verdictSelect("H9"), { target: { value: "supports" } });
      fireEvent.change(evidenceBox("H9"), { target: { value: "Pays per lead" } });
      fireEvent.click(saveButton("H9"));
      expect(await row("H9").findByRole("alert")).toHaveTextContent("Refused");
      expect(onStale).toHaveBeenCalledTimes(1);
      expect(onSaved).not.toHaveBeenCalled();
      unmount();
      api.send.mockReset();
    }
  });

  it("case 10: a 201 is not a save", async () => {
    api.send.mockResolvedValue(okAt(201, SAVED_H9));
    const { onSaved } = renderForm();
    fireEvent.change(verdictSelect("H9"), { target: { value: "contradicts" } });
    fireEvent.change(evidenceBox("H9"), { target: { value: "Quotes are free" } });
    fireEvent.click(saveButton("H9"));
    expect(await row("H9").findByRole("alert")).toHaveTextContent(
      "The server answered without saving; read the response again.",
    );
    expect(screen.queryByText("Saved")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("case 11: an in-progress response records no verdict yet", () => {
    renderForm({ detail: { response: summary({ status: "in_progress", completedAt: null }) } });
    expect(screen.getByText(INCOMPLETE_SENTENCE)).toBeInTheDocument();
    for (const hypothesisId of ["H5", "H9"]) {
      for (const select of row(hypothesisId).getAllByRole("combobox")) expect(select).toBeDisabled();
      expect(evidenceBox(hypothesisId)).toBeDisabled();
      expect(saveButton(hypothesisId)).toBeDisabled();
    }
  });

  it("case 12: without super_admin the rows are disabled with the role note", () => {
    const first = renderForm({ canRecord: false });
    expect(screen.getByText(OPERATOR_RECORD_ROLE_NOTE)).toBeInTheDocument();
    expect(saveButton("H5")).toBeDisabled();
    expect(saveButton("H9")).toBeDisabled();
    first.unmount();

    renderForm();
    expect(screen.queryByText(OPERATOR_RECORD_ROLE_NOTE)).toBeNull();
    expect(saveButton("H5")).toBeEnabled();
    expect(saveButton("H9")).toBeEnabled();
  });

  it("case 13: A6 and the no-row guides render one sentence and no row", () => {
    const cases: Array<[Partial<ResponseDetailResult>, string]> = [
      [{ response: summary({ guideId: "NS", bankVersion: "NS@1" }), bank: null }, NS_VERDICT_SENTENCE],
      [{ bank: null }, NO_BANK_SENTENCE],
      [{ bank: { ...operatorBankView(bankSet("A4", "A4@2")!), goalHypotheses: [] } }, NO_GOALS_SENTENCE],
    ];
    for (const [overrides, sentence] of cases) {
      const view = renderForm({ detail: overrides });
      expect(screen.getByText(sentence)).toBeInTheDocument();
      expect(screen.queryAllByRole("group")).toHaveLength(0);
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
      expect(screen.queryByText(INCOMPLETE_SENTENCE)).toBeNull();
      expect(screen.queryByText(OPERATOR_RECORD_ROLE_NOTE)).toBeNull();
      view.unmount();
    }
  });

  it("case 14: A12/A14 report each row's edits and put the cohort note inside that row", async () => {
    const { onDirty, unmount } = renderForm();
    expect(onDirty).toHaveBeenCalledWith("verdict:H5", false);
    expect(onDirty).toHaveBeenCalledWith("verdict:H9", false);
    expect(screen.queryByText(COHORT_CHANGE_NOTE)).toBeNull();

    fireEvent.change(evidenceBox("H5"), { target: { value: "Unsaved edit" } });
    await waitFor(() => expect(onDirty).toHaveBeenCalledWith("verdict:H5", true));
    expect(row("H5").getByText(COHORT_CHANGE_NOTE)).toBeInTheDocument();
    expect(row("H9").queryByText(COHORT_CHANGE_NOTE)).toBeNull();

    fireEvent.change(evidenceBox("H5"), { target: { value: STORED_H5.evidenceText } });
    await waitFor(() => expect(onDirty.mock.calls.filter(([key]) => key === "verdict:H5").at(-1))
      .toEqual(["verdict:H5", false]));
    expect(screen.queryByText(COHORT_CHANGE_NOTE)).toBeNull();

    unmount();
    expect(onDirty.mock.calls.filter(([key]) => key === "verdict:H5").at(-1))
      .toEqual(["verdict:H5", false]);
    expect(onDirty.mock.calls.filter(([key]) => key === "verdict:H9").at(-1))
      .toEqual(["verdict:H9", false]);
  });

  it("case 14b: a 200 save of an edited row reports it clean", async () => {
    api.send.mockResolvedValue(ok(SAVED_H9));
    const { onDirty } = renderForm();
    fireEvent.change(verdictSelect("H9"), { target: { value: "contradicts" } });
    fireEvent.change(evidenceBox("H9"), { target: { value: "Quotes are free" } });
    await waitFor(() => expect(onDirty).toHaveBeenCalledWith("verdict:H9", true));
    fireEvent.click(saveButton("H9"));
    expect(await row("H9").findByRole("status")).toHaveTextContent("Saved");
    await waitFor(() => expect(onDirty.mock.calls.filter(([key]) => key === "verdict:H9").at(-1))
      .toEqual(["verdict:H9", false]));
    expect(row("H9").queryByText(COHORT_CHANGE_NOTE)).toBeNull();
  });

  it("case 15: the evidence textarea is capped at the server's limit", () => {
    renderForm();
    expect(evidenceBox("H5")).toHaveAttribute("maxlength", String(OPERATOR_VERDICT_EVIDENCE_MAX));
    expect(OPERATOR_VERDICT_EVIDENCE_MAX).toBe(2000);
  });

  it("case 16: OA-12 — the source reads no answer text or model summary", () => {
    const source = readFileSync("src/components/admin-interviews/VerdictForm.tsx", "utf-8");
    expect(source).not.toContain("answerText");
    expect(source).not.toContain("aiSummary");
  });
});
