// @vitest-environment jsdom
/**
 * EBATT-730 Sprint 6 — the mount chain end to end (plan §S6.7 6d).
 *
 * No component is stubbed: the real ResponseList mounts the real ResponseDetail, which mounts the real
 * ReviewForm. Only `sendOperatorRequest` is replaced, so every asserted request is the shipped
 * builder's output; each answer is routed by the request's path and method, and an unknown request
 * throws so a wrong route table fails fast instead of hanging.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ send: vi.fn() }));
const calls = vi.hoisted(() => ({ requests: [] as Array<{ path: string; init: { method?: string } }> }));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

import ResponseList, { DISCARD_PROMPT } from "@/components/admin-interviews/ResponseList";
import {
  listResponsesRequest, verdictFormBody, verdictRequest,
  type ResponseDetailResult, type ResponseListResult,
} from "@/lib/interviews/operator-api";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { operatorBankView } from "@/lib/interviews/content/question-tags";
import type { InterviewReview, InterviewVerdict } from "@/lib/interviews/response-types";
import type { ReviewResponseSummary } from "@/lib/interviews/review-queries";

const LIST_PATH = "/api/v1/admin/interviews/responses";

/** A full InterviewReview: the call the form saves in case 3. */
const REVIEW: InterviewReview = {
  id: "irev-1",
  responseId: "resp-1",
  callHeldAt: "2026-11-10",
  callHeldBy: "viewer-1",
  callMedium: "phone",
  callNotes: null,
  closingPaymentForm: null,
  closingNoNumber: null,
  surprisedText: null,
  modelChangeOccurred: null,
  modelChangeNote: null,
  recordedBy: "viewer-1",
  createdAt: "2026-11-11T09:00:00Z",
  updatedAt: "2026-11-11T09:00:00Z",
};

function summary(overrides: Partial<ReviewResponseSummary>): ReviewResponseSummary {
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
    answerCount: 1,
    callRecorded: false,
    verdictCount: 0,
    ...overrides,
  };
}

const ROW_A = summary({});
const ROW_B = summary({
  id: "resp-2",
  respondentId: "respd-2",
  startedAt: "2026-11-11T09:00:00Z",
  organisationName: "Org B",
});

function listPage(): ResponseListResult {
  return { responses: [ROW_A, ROW_B], truncated: false, limit: 200 };
}

/** The verdict the verdicts route saves in case 5. */
const SAVED_VERDICT: InterviewVerdict = {
  id: "iver-1",
  responseId: "resp-1",
  hypothesisId: "H5",
  verdict: "supports",
  evidenceText: "ra synthetic evidence H5",
  evidenceAnswerId: null,
  evidenceArtefactId: null,
  recordedBy: "viewer-1",
  recordedAt: "2026-11-11T09:00:00Z",
};

function detailOf(id: string, review: InterviewReview | null): ResponseDetailResult {
  return {
    response: summary(id === "resp-1" ? {} : { id, respondentId: "respd-2", organisationName: "Org B" }),
    respondent: {
      id: id === "resp-1" ? "respd-1" : "respd-2",
      cohortId: "cohort-a",
      source: "invitation",
      email: "pat@example.invalid",
      personName: "Pat Example",
      organisationName: id === "resp-1" ? "Org A" : "Org B",
      roleTitle: null,
      channelRole: "installer",
      country: "GB",
      sectors: null,
      sectorOther: null,
    },
    consent: null,
    bank: detailBank,
    answers: [],
    transcript: [],
    artefacts: [],
    review,
    verdicts: [],
  };
}

function ok<T>(result: T) {
  return { ok: true as const, status: 200, result };
}

/** The review the detail read returns; case 4 sets it. */
let detailReview: InterviewReview | null = null;
/** The bank the detail read returns; null until case 5 sets an A4@2 one. */
let detailBank: ResponseDetailResult["bank"] = null;

function isListRequest(path: string): boolean {
  return path === LIST_PATH || path.startsWith(`${LIST_PATH}?`);
}

beforeEach(() => {
  calls.requests.length = 0;
  detailReview = null;
  detailBank = null;
  api.send.mockReset();
  api.send.mockImplementation(async (request: { path: string; init: { method?: string } }) => {
    calls.requests.push(request);
    const method = request.init.method ?? "GET";
    if (method === "GET" && isListRequest(request.path)) return ok(listPage());
    if (method === "GET" && request.path.startsWith(`${LIST_PATH}/`)) {
      const id = request.path.slice(LIST_PATH.length + 1);
      if (id === "resp-1" || id === "resp-2") return ok(detailOf(id, detailReview));
      throw new Error(`unexpected detail path: ${request.path}`);
    }
    if (method === "PUT" && request.path === `${LIST_PATH}/resp-1/review`) return ok({ review: REVIEW });
    if (method === "PUT" && request.path === `${LIST_PATH}/resp-1/verdicts`) return ok({ verdict: SAVED_VERDICT });
    throw new Error(`unexpected request: ${method} ${request.path}`);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("EBATT-730 Sprint 6 — the mount chain", () => {
  it("case 1: Open mounts the review form inside the response read's region", async () => {
    render(<ResponseList cohortId="cohort-a" canRecord viewerUserId="viewer-1" />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Confirming call and record sheet" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));
    const response = await screen.findByRole("region", { name: "Response" });
    expect(within(response).getByRole("region", { name: "Confirming call and record sheet" })).toBeInTheDocument();
  });

  it("case 2: A12 — Open asks before discarding typed notes, and a cleared form no longer asks", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<ResponseList cohortId="cohort-a" canRecord viewerUserId="viewer-1" />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));

    fireEvent.change(await screen.findByLabelText("Call notes"), { target: { value: "Spoke again" } });
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-2" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(DISCARD_PROMPT);
    expect(screen.getByLabelText("Call notes")).toHaveValue("Spoke again");
    expect(screen.getAllByRole("row")[1]).toHaveAttribute("aria-current", "true");

    fireEvent.change(screen.getByLabelText("Call notes"), { target: { value: "" } });
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-2" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    const response = screen.getByRole("region", { name: "Response" });
    expect(await within(response).findByText("Org B")).toBeInTheDocument();
  });

  it("case 3: A4 — Save answers 200, shows 'Saved', re-reads the list and keeps the row current", async () => {
    render(<ResponseList cohortId="cohort-a" canRecord viewerUserId="viewer-1" />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));

    fireEvent.change(await screen.findByLabelText("Call date"), { target: { value: "2026-11-10" } });
    fireEvent.change(screen.getByLabelText("How the call was held"), { target: { value: "phone" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
    await waitFor(() => expect(calls.requests.filter((request) => isListRequest(request.path))).toHaveLength(2));
    expect(calls.requests.filter((request) => isListRequest(request.path))[1])
      .toEqual(listResponsesRequest({ cohortId: "cohort-a" }));
    expect(screen.getAllByRole("row")[1]).toHaveAttribute("aria-current", "true");
  });

  it("case 4: A7 — the console's viewerUserId reaches the form", async () => {
    detailReview = REVIEW;
    render(<ResponseList cohortId="cohort-a" canRecord viewerUserId="viewer-1" />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));

    expect(await screen.findByText(/Last saved by you \(user id viewer-1\)/)).toBeInTheDocument();
  });

  it("case 5: A4 — a verdict saved in the mounted form shows Saved in its row and re-reads the list", async () => {
    detailBank = operatorBankView(bankSet("A4", "A4@2")!);
    render(<ResponseList cohortId="cohort-a" canRecord viewerUserId="viewer-1" />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));

    const group = await screen.findByRole("group", { name: "H5" });
    fireEvent.change(within(group).getAllByRole("combobox")[0], { target: { value: "supports" } });
    fireEvent.change(within(group).getByRole("textbox"), { target: { value: "ra synthetic evidence H5" } });
    fireEvent.click(within(group).getByRole("button", { name: "Save" }));

    expect(await within(group).findByRole("status")).toHaveTextContent("Saved");
    await waitFor(() => expect(calls.requests.filter((request) => isListRequest(request.path))).toHaveLength(2));
    expect(calls.requests.filter((request) => isListRequest(request.path))[1])
      .toEqual(listResponsesRequest({ cohortId: "cohort-a" }));

    const outcome = verdictFormBody({
      hypothesisId: "H5",
      verdict: "supports",
      evidenceText: "ra synthetic evidence H5",
      link: "",
    });
    if (!outcome.ok) throw new Error("the row's values must form a sendable body");
    const put = calls.requests.find((request) =>
      request.init.method === "PUT" && request.path === `${LIST_PATH}/resp-1/verdicts`);
    expect(put).toEqual(verdictRequest("resp-1", outcome.body));
  });
});
