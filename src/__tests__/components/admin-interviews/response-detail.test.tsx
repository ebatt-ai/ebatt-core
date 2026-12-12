// @vitest-environment jsdom
/**
 * EBATT-730 Sprint 2 — the response read (plan §S2.6 5b).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * request is the shipped builder's output. Fixtures are full `ResponseDetailResult` objects with
 * fixed timestamps; pending calls are hand-resolved promises; no timers, no clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ send: vi.fn() }));

/** The review form is stubbed: this suite asserts that the read mounts it and passes its props. */
const review = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>>, mounts: 0 }));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

vi.mock("@/components/admin-interviews/ReviewForm", async () => {
  const React = await import("react");
  return {
    default: function ReviewFormStub(props: Record<string, unknown>) {
      review.props.push(props);
      React.useLayoutEffect(() => {
        review.mounts += 1;
      }, []);
      return React.createElement("div", {
        "data-testid": "review-form",
        "data-response-id": String(props.responseId),
      });
    },
  };
});

/** The verdict form is stubbed too (EBATT-730 Sprint 8): its own suite renders it. */
const verdict = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>>, mounts: 0 }));

vi.mock("@/components/admin-interviews/VerdictForm", async () => {
  const React = await import("react");
  return {
    default: function VerdictFormStub(props: Record<string, unknown>) {
      verdict.props.push(props);
      React.useLayoutEffect(() => {
        verdict.mounts += 1;
      }, []);
      return React.createElement("div", {
        "data-testid": "verdict-form",
        "data-response-id": String((props.detail as ResponseDetailResult).response.id),
      });
    },
  };
});

import ResponseDetail, { type ResponseDetailProps } from "@/components/admin-interviews/ResponseDetail";
import {
  artefactDownloadRequest, responseRequest, type ResponseDetailResult,
} from "@/lib/interviews/operator-api";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { operatorBankView } from "@/lib/interviews/content/question-tags";
import type { InterviewMessageFlow } from "@/lib/interviews/ai/transcript-store";
import type { InterviewAnswer, InterviewConsent, InterviewReview } from "@/lib/interviews/response-types";
import type { ReviewArtefactSummary } from "@/lib/interviews/response-detail";
import type { ReviewResponseSummary } from "@/lib/interviews/review-queries";
import { localDateTimeText } from "@/lib/interviews/local-time";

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
    answerCount: 12,
    callRecorded: true,
    verdictCount: 2,
    ...overrides,
  };
}

function detail(overrides: Partial<ResponseDetailResult> = {}): ResponseDetailResult {
  return {
    response: summary({}),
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
      sectors: ["telecom_standby", "data_centre_ups"],
      sectorOther: null,
    },
    consent: null,
    bank: null,
    answers: [],
    transcript: [],
    artefacts: [],
    review: null,
    verdicts: [],
    ...overrides,
  };
}

function ok(result: ResponseDetailResult) {
  return { ok: true as const, status: 200, result };
}

/** The read's props: every render in this suite starts from these, with overrides. */
function props(overrides: Partial<ResponseDetailProps> = {}): ResponseDetailProps {
  return {
    responseId: "resp-1",
    canRecord: true,
    viewerUserId: "viewer-1",
    onSaved: vi.fn(),
    onDirtyChange: vi.fn(),
    ...overrides,
  };
}

/** A full InterviewReview: the review-form.test.tsx STORED values. */
const STORED_REVIEW: InterviewReview = {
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

beforeEach(() => {
  api.send.mockReset();
  review.props.length = 0;
  review.mounts = 0;
  verdict.props.length = 0;
  verdict.mounts = 0;
});

afterEach(cleanup);

describe("EBATT-730 Sprint 2 — ResponseDetail read", () => {
  it("case 1: on mount the read is exactly responseRequest for the id given", async () => {
    api.send.mockResolvedValue(ok(detail()));
    render(<ResponseDetail {...props()} />);
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    expect(api.send.mock.calls[0][0]).toEqual(responseRequest("resp-1"));
  });

  it("case 2: a 200 renders the summary and every stored contact field, and null fields render nothing", async () => {
    api.send.mockResolvedValue(ok(detail()));
    render(<ResponseDetail {...props()} />);

    expect(await screen.findByText("A4@2")).toBeInTheDocument();
    expect(screen.getByText("Guide and set")).toBeInTheDocument();
    expect(screen.getByText("Complete")).toBeInTheDocument();
    expect(screen.getByText("Submitted by the respondent")).toBeInTheDocument();
    expect(screen.getByText("Respondent source")).toBeInTheDocument();
    expect(screen.getByText("Invitation")).toBeInTheDocument();
    expect(screen.getByText("Person")).toBeInTheDocument();
    expect(screen.getByText("Pat Example")).toBeInTheDocument();
    expect(screen.getByText("Organisation")).toBeInTheDocument();
    expect(screen.getByText("Org A")).toBeInTheDocument();
    expect(screen.getByText("Email")).toBeInTheDocument();
    expect(screen.getByText("pat@example.invalid")).toBeInTheDocument();
    expect(screen.getByText("Channel role")).toBeInTheDocument();
    expect(screen.getByText("installer")).toBeInTheDocument();
    expect(screen.getByText("Country")).toBeInTheDocument();
    expect(screen.getByText("GB")).toBeInTheDocument();
    expect(screen.getByText("Sectors")).toBeInTheDocument();
    expect(screen.getByText("telecom_standby, data_centre_ups")).toBeInTheDocument();

    expect(screen.queryByText("Role title")).toBeNull();
    expect(screen.queryByText("Other sector")).toBeNull();
    expect(screen.queryByText("Consent notice")).toBeNull();
    expect(screen.queryByText(/A4@A4/)).toBeNull();
  });

  it("case 2b: Started and Completed render the local time in <time> elements keeping the stored stamps", async () => {
    api.send.mockResolvedValue(ok(detail()));
    render(<ResponseDetail {...props()} />);
    expect(await screen.findByText("A4@2")).toBeInTheDocument();

    const started = screen.getByText("Started").nextElementSibling?.querySelector("time");
    const completed = screen.getByText("Completed").nextElementSibling?.querySelector("time");
    expect(started).not.toBeNull();
    expect(started).toHaveTextContent(localDateTimeText("2026-11-10T09:00:00Z"));
    expect(started).toHaveAttribute("datetime", "2026-11-10T09:00:00Z");
    expect(completed).not.toBeNull();
    expect(completed).toHaveTextContent(localDateTimeText("2026-11-10T09:30:00Z"));
    expect(completed).toHaveAttribute("datetime", "2026-11-10T09:30:00Z");
  });

  it("case 3: an in-progress operator entry has no completion basis and no completion time", async () => {
    api.send.mockResolvedValue(ok(detail({
      response: summary({
        guideId: "NS",
        bankVersion: "NS@1",
        status: "in_progress",
        completionBasis: null,
        completedAt: null,
        respondentSource: "operator_entry",
      }),
      respondent: {
        id: "respd-1",
        cohortId: "cohort-a",
        source: "operator_entry",
        email: null,
        personName: null,
        organisationName: null,
        roleTitle: null,
        channelRole: null,
        country: null,
        sectors: null,
        sectorOther: null,
      },
    })));
    render(<ResponseDetail {...props()} />);

    expect(await screen.findByText("NS@1")).toBeInTheDocument();
    expect(screen.getByText("In progress")).toBeInTheDocument();
    expect(screen.getAllByText("Operator entry").length).toBeGreaterThan(0);
    expect(screen.queryByText("Completion basis")).toBeNull();
    expect(screen.queryByText("Completed")).toBeNull();
  });

  it("case 4: while pending the placeholder shows with no alert and no fields", () => {
    api.send.mockReturnValue(new Promise(() => {}));
    render(<ResponseDetail {...props()} />);
    expect(screen.getByText("Reading the response…")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Guide and set")).toBeNull();
  });

  it("case 5: a 404 shows the server's message and neither fields nor the placeholder", async () => {
    api.send.mockResolvedValue({
      ok: false, status: 404, code: "response_not_found", message: "Response not found", details: {},
    });
    render(<ResponseDetail {...props()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Response not found");
    expect(screen.queryByText("Guide and set")).toBeNull();
    expect(screen.queryByText("Reading the response…")).toBeNull();
  });

  it("case 6: an earlier reload answer arriving last is ignored", async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    api.send.mockReturnValueOnce(first).mockResolvedValueOnce(ok(detail({
      respondent: { ...detail().respondent, organisationName: "Org X" },
    })));
    render(<ResponseDetail {...props()} />);
    await userEvent.click(screen.getByRole("button", { name: "Reload response" }));

    expect(await screen.findByText("Org X")).toBeInTheDocument();

    resolveFirst(ok(detail({
      respondent: { ...detail().respondent, organisationName: "Org Y" },
    })));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.queryByText("Org Y")).toBeNull();
    expect(screen.getByText("Org X")).toBeInTheDocument();
  });

  it("case 7: Reload sends a second identical request and hides the previous fields while pending", async () => {
    api.send.mockResolvedValueOnce(ok(detail()));
    render(<ResponseDetail {...props()} />);
    expect(await screen.findByText("A4@2")).toBeInTheDocument();

    let resolveSecond: (value: unknown) => void = () => {};
    api.send.mockReturnValueOnce(new Promise((resolve) => {
      resolveSecond = resolve;
    }));
    await userEvent.click(screen.getByRole("button", { name: "Reload response" }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("A4@2")).toBeNull();
    expect(screen.queryByText("Guide and set")).toBeNull();
    expect(screen.getByText("Reading the response…")).toBeInTheDocument();

    expect(api.send.mock.calls[0][0]).toEqual(responseRequest("resp-1"));
    expect(api.send.mock.calls[1][0]).toEqual(responseRequest("resp-1"));
    resolveSecond(ok(detail()));
    expect(await screen.findByText("A4@2")).toBeInTheDocument();
  });

  it("case 8: the section is labelled", async () => {
    api.send.mockResolvedValue(ok(detail()));
    render(<ResponseDetail {...props()} />);
    expect(screen.getByRole("region", { name: "Response" })).toBeInTheDocument();
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
  });
});

/** A full InterviewAnswer: all 13 fields, fixed timestamps. */
function answer(questionId: string, overrides: Partial<InterviewAnswer> = {}): InterviewAnswer {
  return {
    id: `ans-${questionId}`,
    responseId: "resp-1",
    questionId,
    questionRev: 1,
    disposition: "answered",
    answerText: `Answer to ${questionId}`,
    structured: null,
    source: "form",
    sourceMessageSeqs: null,
    aiSummary: null,
    aiSummaryModel: null,
    createdAt: "2026-11-10T09:10:00Z",
    updatedAt: "2026-11-10T09:10:00Z",
    ...overrides,
  };
}

/** A full ReviewArtefactSummary: 12 fields, fixed timestamps. */
function artefact(overrides: Partial<ReviewArtefactSummary> = {}): ReviewArtefactSummary {
  return {
    id: "iart-1",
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
    ...overrides,
  };
}

const A4_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];

describe("EBATT-730 Sprint 3 — the answers and files sections", () => {
  it("case 9: an A4@2 detail lists the set's answers in order, with A4.08's tag once", async () => {
    api.send.mockResolvedValue(ok(detail({
      bank: operatorBankView(bankSet("A4", "A4@2")!),
      answers: A4_IDS.map((id) => answer(id)),
    })));
    render(<ResponseDetail {...props()} />);

    const region = await screen.findByRole("region", { name: "Answers" });
    const items = within(region).getAllByRole("listitem");
    expect(items).toHaveLength(12);
    expect(items.map((item) => item.textContent?.split(":")[0])).toEqual(A4_IDS);
    expect(within(region).getAllByText("Tags (operator only): H15")).toHaveLength(1);
  });

  it("case 10: two artefacts render two download links; no artefacts renders the empty message", async () => {
    api.send.mockResolvedValue(ok(detail({
      artefacts: [artefact(), artefact({ id: "iart-2", fileName: "sheet.xlsx" })],
    })));
    render(<ResponseDetail {...props()} />);

    const region = await screen.findByRole("region", { name: "Files" });
    const links = within(region).getAllByRole("link");
    expect(links).toHaveLength(2);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      artefactDownloadRequest("iart-1").path,
      artefactDownloadRequest("iart-2").path,
    ]);

    cleanup();
    api.send.mockResolvedValue(ok(detail()));
    render(<ResponseDetail {...props()} />);
    expect(await screen.findByText("No files uploaded.")).toBeInTheDocument();
  });

  it("case 11: an NS response's answer reads Needs-survey question", async () => {
    api.send.mockResolvedValue(ok(detail({
      response: summary({
        guideId: "NS",
        bankVersion: "NS@1",
        status: "in_progress",
        completionBasis: null,
        completedAt: null,
        respondentSource: "operator_entry",
      }),
      bank: null,
      answers: [answer("NS.01")],
    })));
    render(<ResponseDetail {...props()} />);
    expect(await screen.findByText("NS.01: Needs-survey question")).toBeInTheDocument();
  });

  it("case 12: on a 404 neither the Answers nor the Files region is present", async () => {
    api.send.mockResolvedValue({
      ok: false, status: 404, code: "response_not_found", message: "Response not found", details: {},
    });
    render(<ResponseDetail {...props()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Response not found");
    expect(screen.queryByRole("region", { name: "Answers" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull();
  });
});

describe("EBATT-730 Sprint 6 — the review form mount", () => {
  it("case 13: a 200 with a stored review mounts one form with the read's props and the list's callbacks", async () => {
    const given = props();
    api.send.mockResolvedValue(ok(detail({ review: STORED_REVIEW })));
    render(<ResponseDetail {...given} />);

    const form = await screen.findByTestId("review-form");
    expect(form).toHaveAttribute("data-response-id", "resp-1");
    const mounted = review.props.at(-1);
    expect(review.mounts).toBe(1);
    expect(mounted?.responseId).toBe("resp-1");
    expect(mounted?.review).toEqual(STORED_REVIEW);
    expect(mounted?.canRecord).toBe(true);
    expect(mounted?.viewerUserId).toBe("viewer-1");
    expect(mounted?.onSaved).toBe(given.onSaved);
    expect(mounted?.onDirtyChange).toBe(given.onDirtyChange);
    cleanup();

    api.send.mockReset();
    api.send.mockResolvedValue(ok(detail({ review: STORED_REVIEW })));
    render(<ResponseDetail {...props({ canRecord: false })} />);
    expect(await screen.findByTestId("review-form")).toBeInTheDocument();
    expect(review.props.at(-1)?.canRecord).toBe(false);
  });

  it("case 14: while the read is pending, and after a 404, no form is present", async () => {
    api.send.mockReturnValue(new Promise(() => {}));
    render(<ResponseDetail {...props()} />);
    expect(screen.getByText("Reading the response…")).toBeInTheDocument();
    expect(screen.queryByTestId("review-form")).toBeNull();
    cleanup();

    api.send.mockReset();
    api.send.mockResolvedValue({
      ok: false, status: 404, code: "response_not_found", message: "Response not found", details: {},
    });
    render(<ResponseDetail {...props()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Response not found");
    expect(screen.queryByTestId("review-form")).toBeNull();
  });

  it("case 15: A4 — a stale refusal re-reads this response and the form remounts from the fresh read", async () => {
    api.send.mockResolvedValueOnce(ok(detail({ review: STORED_REVIEW })));
    render(<ResponseDetail {...props()} />);
    expect(await screen.findByTestId("review-form")).toBeInTheDocument();
    expect(review.mounts).toBe(1);

    let resolveSecond: (value: unknown) => void = () => {};
    api.send.mockReturnValueOnce(new Promise((resolve) => {
      resolveSecond = resolve;
    }));
    await act(async () => {
      (review.props.at(-1)?.onStale as () => void)();
    });
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(api.send.mock.calls[1][0]).toEqual(responseRequest("resp-1"));
    expect(screen.queryByTestId("review-form")).toBeNull();

    resolveSecond(ok(detail({ review: STORED_REVIEW })));
    expect(await screen.findByTestId("review-form")).toBeInTheDocument();
    expect(review.mounts).toBe(2);
  });

  it("case 16: the form renders after the Files region", async () => {
    api.send.mockResolvedValue(ok(detail({ review: STORED_REVIEW, artefacts: [artefact()] })));
    render(<ResponseDetail {...props()} />);

    const files = await screen.findByRole("region", { name: "Files" });
    const form = await screen.findByTestId("review-form");
    expect(files.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("EBATT-730 Sprint 8 — the verdict form mount", () => {
  it("case 17: a 200 mounts one verdict form with the whole read and the same callbacks", async () => {
    const given = props();
    api.send.mockResolvedValue(ok(detail()));
    render(<ResponseDetail {...given} />);

    const form = await screen.findByTestId("verdict-form");
    expect(form).toHaveAttribute("data-response-id", "resp-1");
    const mounted = verdict.props.at(-1);
    expect(verdict.mounts).toBe(1);
    expect(mounted?.detail).toEqual(detail());
    expect(mounted?.canRecord).toBe(true);
    expect(mounted?.viewerUserId).toBe("viewer-1");
    expect(mounted?.onSaved).toBe(given.onSaved);
    expect(mounted?.onDirtyChange).toBe(given.onDirtyChange);
    expect(typeof mounted?.onStale).toBe("function");
    cleanup();

    api.send.mockReset();
    api.send.mockResolvedValue(ok(detail()));
    render(<ResponseDetail {...props({ canRecord: false })} />);
    expect(await screen.findByTestId("verdict-form")).toBeInTheDocument();
    expect(verdict.props.at(-1)?.canRecord).toBe(false);
  });

  it("case 18: there is no verdict form while the read is pending or after a 404", async () => {
    api.send.mockReturnValue(new Promise(() => {}));
    render(<ResponseDetail {...props()} />);
    expect(screen.getByText("Reading the response…")).toBeInTheDocument();
    expect(screen.queryByTestId("verdict-form")).toBeNull();
    cleanup();

    api.send.mockReset();
    api.send.mockResolvedValue({
      ok: false, status: 404, code: "response_not_found", message: "Response not found", details: {},
    });
    render(<ResponseDetail {...props()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Response not found");
    expect(screen.queryByTestId("verdict-form")).toBeNull();
  });

  it("case 19: the verdict form renders after the review form", async () => {
    api.send.mockResolvedValue(ok(detail({ review: STORED_REVIEW })));
    render(<ResponseDetail {...props()} />);

    const reviewForm = await screen.findByTestId("review-form");
    const verdictForm = await screen.findByTestId("verdict-form");
    expect(reviewForm.compareDocumentPosition(verdictForm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("case 20: A4 — a stale refusal re-reads this response and the verdict form remounts", async () => {
    api.send.mockResolvedValueOnce(ok(detail()));
    render(<ResponseDetail {...props()} />);
    expect(await screen.findByTestId("verdict-form")).toBeInTheDocument();
    expect(verdict.mounts).toBe(1);

    let resolveSecond: (value: unknown) => void = () => {};
    api.send.mockReturnValueOnce(new Promise((resolve) => {
      resolveSecond = resolve;
    }));
    await act(async () => {
      (verdict.props.at(-1)?.onStale as () => void)();
    });
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(api.send.mock.calls[1][0]).toEqual(responseRequest("resp-1"));
    expect(screen.queryByTestId("verdict-form")).toBeNull();

    resolveSecond(ok(detail()));
    expect(await screen.findByTestId("verdict-form")).toBeInTheDocument();
    expect(verdict.mounts).toBe(2);
  });
});

describe("EBATT-732 Sprint 2 — the AI conversation mount", () => {
  /** One stored transcript row, all eight fields plus the two 0113 flow columns, fixed timestamp. */
  function transcriptMessage(overrides: Partial<InterviewMessageFlow> = {}): InterviewMessageFlow {
    return {
      id: "msg-1",
      responseId: "resp-1",
      seq: 1,
      role: "respondent",
      content: "ra732 hello",
      modelId: null,
      toolCalls: null,
      createdAt: "2026-11-10T09:00:00Z",
      questionId: null,
      kind: null,
      ...overrides,
    };
  }

  it("case 14a: a 200 renders the AI conversation after the verdict form", async () => {
    api.send.mockResolvedValue(ok(detail({ transcript: [transcriptMessage()] })));
    render(<ResponseDetail {...props()} />);

    const verdictForm = await screen.findByTestId("verdict-form");
    const region = await screen.findByRole("region", { name: "AI conversation" });
    expect(within(region).getByText("ra732 hello")).toBeInTheDocument();
    expect(verdictForm.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy();
  });

  it("case 14b: while the read is pending neither the heading nor the empty line renders", () => {
    api.send.mockReturnValue(new Promise(() => {}));
    render(<ResponseDetail {...props()} />);

    expect(screen.getByText("Reading the response…")).toBeInTheDocument();
    expect(screen.queryByText("AI conversation")).toBeNull();
    expect(screen.queryByText("No AI conversation for this response.")).toBeNull();
  });

  it("case 14c: after a 404 neither the heading nor the empty line renders", async () => {
    api.send.mockResolvedValue({
      ok: false, status: 404, code: "response_not_found", message: "Response not found", details: {},
    });
    render(<ResponseDetail {...props()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Response not found");
    expect(screen.queryByText("AI conversation")).toBeNull();
    expect(screen.queryByText("No AI conversation for this response.")).toBeNull();
  });
});

describe("EBATT-852 Sprint 4 — the consent notice fields", () => {
  function consent(overrides: Partial<InterviewConsent> = {}): InterviewConsent {
    return {
      id: "icons-1",
      respondentId: "respd-1",
      consentTextVersion: "consent@2-live",
      modes: [],
      method: "operator_attested",
      recordedBy: "usr_ops",
      acceptedAt: "2026-11-15T09:00:00Z",
      supersededAt: null,
      noticeGivenMethod: "read_aloud",
      noticeGivenAt: "2026-11-14",
      ...overrides,
    };
  }

  it("case 14d: an operator consent renders the notice version, method and date", async () => {
    api.send.mockResolvedValue(ok(detail({ consent: consent() })));
    render(<ResponseDetail {...props()} />);

    expect(await screen.findByText("Consent notice")).toBeInTheDocument();
    expect(screen.getByText("consent@2-live")).toBeInTheDocument();
    expect(screen.getByText("Notice given")).toBeInTheDocument();
    expect(screen.getByText("read aloud")).toBeInTheDocument();
    expect(screen.getByText("Notice given on")).toBeInTheDocument();
    expect(screen.getByText("2026-11-14")).toBeInTheDocument();
  });

  it("case 14e: a self consent shows the version and hides the method and date", async () => {
    api.send.mockResolvedValue(ok(detail({
      consent: consent({
        method: "self", recordedBy: null, noticeGivenMethod: null, noticeGivenAt: null,
      }),
    })));
    render(<ResponseDetail {...props()} />);

    expect(await screen.findByText("Consent notice")).toBeInTheDocument();
    expect(screen.getByText("consent@2-live")).toBeInTheDocument();
    expect(screen.queryByText("Notice given")).toBeNull();
    expect(screen.queryByText("Notice given on")).toBeNull();
  });
});
