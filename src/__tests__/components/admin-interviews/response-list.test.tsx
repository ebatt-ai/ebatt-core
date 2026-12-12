// @vitest-environment jsdom
/**
 * EBATT-730 Sprint 1 — the response list (plan §4.6 5f).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * request is the shipped builder's output (the cohort-detail.test.tsx:16-19 shape). Fixtures are full
 * `ReviewResponseSummary` objects with fixed timestamps; pending calls are hand-resolved promises;
 * no timers, no clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

/** The response read is stubbed: this suite asserts that the list mounts it and passes its props. */
const detail = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>>, mounts: 0 }));
vi.mock("@/components/admin-interviews/ResponseDetail", async () => {
  const React = await import("react");
  return {
    default: function ResponseDetailStub(props: ResponseDetailProps) {
      detail.props.push(props as unknown as Record<string, unknown>);
      React.useEffect(() => {
        detail.mounts += 1;
      }, []);
      return React.createElement("div", { "data-testid": "response-detail", "data-response-id": props.responseId });
    },
  };
});

import ResponseList, { DISCARD_PROMPT } from "@/components/admin-interviews/ResponseList";
import type { ResponseDetailProps } from "@/components/admin-interviews/ResponseDetail";
import {
  OPERATOR_RECORD_ROLE_NOTE, listResponsesRequest, type ResponseListResult,
} from "@/lib/interviews/operator-api";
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

const ROW_A = summary({});
const ROW_B = summary({
  id: "resp-2",
  respondentId: "respd-2",
  guideId: "NS",
  bankVersion: "NS@1",
  mode: "operator_entry",
  status: "in_progress",
  completionBasis: null,
  startedAt: "2026-11-11T09:00:00Z",
  completedAt: null,
  respondentSource: "operator_entry",
  organisationName: null,
  channelRole: null,
  answerCount: 3,
  callRecorded: false,
  verdictCount: 0,
});

function page(responses: readonly ReviewResponseSummary[], truncated = false): ResponseListResult {
  return { responses: [...responses], truncated, limit: 200 };
}

function ok(result: ResponseListResult) {
  return { ok: true as const, status: 200, result };
}

beforeEach(() => {
  api.send.mockReset();
  detail.props.length = 0;
  detail.mounts = 0;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("EBATT-730 Sprint 1 — ResponseList read", () => {
  it("case 1: sends exactly listResponsesRequest for the cohort given, and no filter without one", async () => {
    api.send.mockResolvedValue(ok(page([])));
    render(<ResponseList viewerUserId="viewer-1" cohortId="cohort-a" canRecord />);
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    expect(api.send.mock.calls[0][0]).toEqual(listResponsesRequest({ cohortId: "cohort-a" }));
    cleanup();

    api.send.mockReset();
    api.send.mockResolvedValue(ok(page([])));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    expect(api.send.mock.calls[0][0]).toEqual(listResponsesRequest({}));
  });

  it("case 2: a 200 with two summaries renders one row each of guide, version, labels and organisation", async () => {
    api.send.mockResolvedValue(ok(page([ROW_A, ROW_B])));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3);

    expect(within(rows[1]).getByText("A4@2")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Complete")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Form")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Org A")).toBeInTheDocument();
    expect(within(rows[1]).getByText("12")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Yes")).toBeInTheDocument();

    expect(within(rows[2]).getByText("NS@1")).toBeInTheDocument();
    expect(within(rows[2]).getByText("In progress")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Operator entry")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Not given")).toBeInTheDocument();
    expect(within(rows[2]).getByText("No")).toBeInTheDocument();
    expect(screen.queryByText(/@[A-Z0-9]+@/)).toBeNull();
  });

  it("case 2b: the Started cell renders the local time in a <time> that keeps the stored stamp", async () => {
    api.send.mockResolvedValue(ok(page([ROW_A])));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    const rows = screen.getAllByRole("row");
    const time = rows[1].querySelector("time");
    expect(time).not.toBeNull();
    expect(time).toHaveTextContent(localDateTimeText(ROW_A.startedAt));
    expect(time).toHaveAttribute("datetime", ROW_A.startedAt);
  });

  it("case 3: while the request is pending the placeholder shows and no table or alert", () => {
    api.send.mockReturnValue(new Promise(() => {}));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    expect(screen.getByText("Reading responses…")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("case 4: a 403 renders the server's message and neither a table nor the placeholder", async () => {
    api.send.mockResolvedValue({
      ok: false, status: 403, code: null, message: "Forbidden for test", details: {},
    });
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden for test");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Reading responses…")).toBeNull();
  });

  it("case 5: an empty 2xx page renders the empty sentence and no table", async () => {
    api.send.mockResolvedValue(ok(page([])));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    expect(await screen.findByText("No responses match.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("case 6: an earlier response resolving after a later one is ignored", async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    api.send.mockReturnValueOnce(first).mockResolvedValueOnce(ok(page([ROW_A])));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(await screen.findByText("A4@2")).toBeInTheDocument();

    resolveFirst(ok(page([ROW_B])));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.queryByText("NS@1")).toBeNull();
    expect(screen.getByText("A4@2")).toBeInTheDocument();
  });

  it("case 7: Reload sends a second identical request and hides the previous rows while pending", async () => {
    api.send.mockResolvedValueOnce(ok(page([ROW_A])));
    render(<ResponseList viewerUserId="viewer-1" cohortId="cohort-a" canRecord />);
    expect(await screen.findByText("A4@2")).toBeInTheDocument();

    let resolveSecond: (value: unknown) => void = () => {};
    api.send.mockReturnValueOnce(new Promise((resolve) => {
      resolveSecond = resolve;
    }));
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("A4@2")).toBeNull();
    expect(screen.getByText("Reading responses…")).toBeInTheDocument();

    resolveSecond(ok(page([ROW_B])));
    expect(await screen.findByText("NS@1")).toBeInTheDocument();
    expect(screen.queryByText("A4@2")).toBeNull();
    expect(api.send.mock.calls[0][0]).toEqual(listResponsesRequest({ cohortId: "cohort-a" }));
    expect(api.send.mock.calls[1][0]).toEqual(listResponsesRequest({ cohortId: "cohort-a" }));
  });

  it("case 8: the truncated note names the limit only when the page is truncated", async () => {
    api.send.mockResolvedValueOnce(ok(page([ROW_A], true)));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    expect(await screen.findByText("Showing the newest 200; narrow the filters to see older responses.")).toBeInTheDocument();
    cleanup();

    api.send.mockReset();
    api.send.mockResolvedValue(ok(page([ROW_A], false)));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    expect(await screen.findByText("A4@2")).toBeInTheDocument();
    expect(screen.queryByText(/Showing the newest/)).toBeNull();
  });

  it("case 9: the role note shows only for canRecord false", async () => {
    api.send.mockResolvedValue(ok(page([])));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord={false} />);
    expect(await screen.findByText(OPERATOR_RECORD_ROLE_NOTE)).toBeInTheDocument();
    cleanup();

    api.send.mockReset();
    api.send.mockResolvedValue(ok(page([])));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    await waitFor(() => expect(api.send).toHaveBeenCalled());
    expect(screen.queryByText(OPERATOR_RECORD_ROLE_NOTE)).toBeNull();
  });

  it("case 10: the section is a labelled region whose heading carries the probe's id", async () => {
    api.send.mockResolvedValue(ok(page([])));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    expect(screen.getByRole("region", { name: "Responses" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Responses" })).toHaveAttribute("id", "interview-console-responses");
  });

  it("case 11: every row renders an Open button and no response is mounted before one is chosen", async () => {
    api.send.mockResolvedValue(ok(page([ROW_A, ROW_B])));
    render(<ResponseList viewerUserId="viewer-1" cohortId={null} canRecord />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Open response/ })).toHaveLength(2);
    expect(screen.queryByTestId("response-detail")).toBeNull();
  });

  it("case 12: Open marks one row current and mounts one keyed response read", async () => {
    api.send.mockResolvedValue(ok(page([ROW_A, ROW_B])));
    render(<ResponseList viewerUserId="viewer-1" cohortId="cohort-a" canRecord />);
    expect(await screen.findByRole("table")).toBeInTheDocument();

    const rows = screen.getAllByRole("row");
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-2" }));
    expect(rows[2]).toHaveAttribute("aria-current", "true");
    expect(rows[1]).not.toHaveAttribute("aria-current");
    expect(screen.getAllByTestId("response-detail")).toHaveLength(1);
    expect(screen.getByTestId("response-detail")).toHaveAttribute("data-response-id", "resp-2");
    expect(detail.mounts).toBe(1);

    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));
    expect(rows[1]).toHaveAttribute("aria-current", "true");
    expect(rows[2]).not.toHaveAttribute("aria-current");
    expect(screen.getAllByTestId("response-detail")).toHaveLength(1);
    expect(screen.getByTestId("response-detail")).toHaveAttribute("data-response-id", "resp-1");
    expect(detail.mounts).toBe(2);
  });

  it("case 13: the guide and status filters narrow the request and Every clears it", async () => {
    api.send.mockResolvedValue(ok(page([ROW_A])));
    render(<ResponseList viewerUserId="viewer-1" cohortId="cohort-a" canRecord />);
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));

    const guide = screen.getByLabelText("Guide");
    const status = screen.getByLabelText("Status");
    expect(within(guide).getAllByRole("option")).toHaveLength(9);
    expect(within(status).getAllByRole("option")).toHaveLength(3);

    await userEvent.selectOptions(guide, "A4");
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(api.send.mock.calls[1][0]).toEqual(listResponsesRequest({ cohortId: "cohort-a", guideId: "A4" }));

    await userEvent.selectOptions(status, "complete");
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(3));
    expect(api.send.mock.calls[2][0]).toEqual(
      listResponsesRequest({ cohortId: "cohort-a", guideId: "A4", status: "complete" }),
    );

    await userEvent.selectOptions(guide, within(guide).getByRole("option", { name: "Every guide" }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(4));
    expect(api.send.mock.calls[3][0]).toEqual(
      listResponsesRequest({ cohortId: "cohort-a", status: "complete" }),
    );
  });

  it("case 14: the open response survives a list Reload and a filter change (A4)", async () => {
    api.send.mockResolvedValueOnce(ok(page([ROW_A, ROW_B])));
    render(<ResponseList viewerUserId="viewer-1" cohortId="cohort-a" canRecord />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));
    expect(detail.mounts).toBe(1);

    let resolveReload: (value: unknown) => void = () => {};
    api.send.mockReturnValueOnce(new Promise((resolve) => {
      resolveReload = resolve;
    }));
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByTestId("response-detail")).toHaveLength(1);
    expect(detail.mounts).toBe(1);

    resolveReload(ok(page([ROW_A, ROW_B])));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("row")[1]).toHaveAttribute("aria-current", "true");

    api.send.mockResolvedValueOnce(ok(page([ROW_A])));
    await userEvent.selectOptions(screen.getByLabelText("Guide"), "A4");
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(3));
    expect(screen.getAllByTestId("response-detail")).toHaveLength(1);
    expect(detail.mounts).toBe(1);
  });

  it("case 15: a stale unfiltered answer arriving after a filtered one is ignored", async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    api.send.mockReturnValueOnce(first).mockResolvedValueOnce(ok(page([ROW_A])));
    render(<ResponseList viewerUserId="viewer-1" cohortId="cohort-a" canRecord />);

    await userEvent.selectOptions(screen.getByLabelText("Guide"), "A4");
    expect(await screen.findByText("A4@2")).toBeInTheDocument();

    resolveFirst(ok(page([ROW_B])));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.queryByText("NS@1")).toBeNull();
    expect(screen.getByText("A4@2")).toBeInTheDocument();
  });
});

/** The props the stubbed read was last rendered with. */
function lastDetail(): ResponseDetailProps {
  const found = detail.props.at(-1);
  if (found === undefined) throw new Error("the response read is not mounted");
  return found as unknown as ResponseDetailProps;
}

describe("EBATT-730 Sprint 6 — save re-read and the unsaved-edit guard", () => {
  it("case 16: the opened read receives canRecord and viewerUserId, and its dirty reporter is stable", async () => {
    api.send.mockResolvedValue(ok(page([ROW_A, ROW_B])));
    render(<ResponseList viewerUserId="viewer-1" cohortId="cohort-a" canRecord />);
    expect(await screen.findByRole("table")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));
    expect(lastDetail().canRecord).toBe(true);
    expect(lastDetail().viewerUserId).toBe("viewer-1");
    const firstDirty = lastDetail().onDirtyChange;

    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(detail.props.length).toBeGreaterThan(1);
    expect(lastDetail().onDirtyChange).toBe(firstDirty);
  });

  it("case 17: A4 — a save in the read re-reads the list and keeps the selection", async () => {
    api.send.mockResolvedValue(ok(page([ROW_A, ROW_B])));
    render(<ResponseList viewerUserId="viewer-1" cohortId="cohort-a" canRecord />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));
    expect(detail.mounts).toBe(1);

    await act(async () => {
      lastDetail().onSaved();
    });
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(api.send.mock.calls[1][0]).toEqual(listResponsesRequest({ cohortId: "cohort-a" }));
    expect(api.send.mock.calls[1][0]).toEqual(api.send.mock.calls[0][0]);

    expect(screen.getAllByRole("row")[1]).toHaveAttribute("aria-current", "true");
    expect(detail.mounts).toBe(1);
  });

  it("case 18: A12 — with no unsaved edit, Open does not ask and switches", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    api.send.mockResolvedValue(ok(page([ROW_A, ROW_B])));
    render(<ResponseList viewerUserId="viewer-1" cohortId="cohort-a" canRecord />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));

    await userEvent.click(screen.getByRole("button", { name: "Open response resp-2" }));
    expect(confirm).not.toHaveBeenCalled();
    expect(lastDetail().responseId).toBe("resp-2");
  });

  it("case 19: A12 — Open asks once and only a confirmed discard switches", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    api.send.mockResolvedValue(ok(page([ROW_A, ROW_B])));
    render(<ResponseList viewerUserId="viewer-1" cohortId="cohort-a" canRecord />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));
    const mountsAfterOpen = detail.mounts;
    act(() => {
      lastDetail().onDirtyChange("review", true);
    });

    await userEvent.click(screen.getByRole("button", { name: "Open response resp-2" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(DISCARD_PROMPT);
    expect(lastDetail().responseId).toBe("resp-1");
    expect(screen.getAllByRole("row")[1]).toHaveAttribute("aria-current", "true");
    expect(detail.mounts).toBe(mountsAfterOpen);

    confirm.mockReturnValue(true);
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-2" }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(lastDetail().responseId).toBe("resp-2");
  });

  it("case 20: A12 — a cleared edit does not ask, and Open on the open row never asks", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    api.send.mockResolvedValue(ok(page([ROW_A, ROW_B])));
    render(<ResponseList viewerUserId="viewer-1" cohortId="cohort-a" canRecord />);
    expect(await screen.findByRole("table")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-1" }));

    act(() => {
      lastDetail().onDirtyChange("review", true);
    });
    act(() => {
      lastDetail().onDirtyChange("review", false);
    });
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-2" }));
    expect(confirm).not.toHaveBeenCalled();
    expect(lastDetail().responseId).toBe("resp-2");

    act(() => {
      lastDetail().onDirtyChange("review", true);
    });
    const mounts = detail.mounts;
    await userEvent.click(screen.getByRole("button", { name: "Open response resp-2" }));
    expect(confirm).not.toHaveBeenCalled();
    expect(lastDetail().responseId).toBe("resp-2");
    expect(detail.mounts).toBe(mounts);
  });

  it("case 21: the discard prompt is A12's wording verbatim", () => {
    expect(DISCARD_PROMPT).toBe("Discard unsaved changes?");
  });
});
