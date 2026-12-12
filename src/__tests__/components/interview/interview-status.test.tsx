// @vitest-environment jsdom
/**
 * EBATT-716 Sprint 3, SPEC §5 cases 4-6 (plan §34.2): the entry and terminal states of
 * `InterviewStatus`. The copy asserted here is the signed-out and not-invited wording of SPEC
 * §3 steps 1-2, so a change to it fails here rather than reaching a respondent.
 *
 * `next/link` is mocked as a plain anchor (precedent: project-route-boundaries.test.tsx:27-29);
 * Next 16's Link wants an app-router context that this test does not provide.
 *
 * Amendment A9: the two links are the only controls in this component, and both must carry
 * `min-h-[44px]` (the kit helper's 44 px touch target).
 *
 * EBATT-742 Sprint 2 adds the `withdrawn_earlier` state (a later visit after a withdrawal): cases
 * 15-17 below pin the server's date, the pending-file count and the kept-record sentence, and that
 * nothing claims answers were deleted when the rows were already gone.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

import InterviewStatus from "@/components/interview/InterviewStatus";
import { localDayText } from "@/lib/interviews/local-time";
import type { WithdrawalResult } from "@/lib/interviews/withdrawal-bodies";

/** EBATT-720: the server's 200 counts, rendered by `kind="withdrawn"`. */
const RESULT: WithdrawalResult = {
  withdrawnAt: "2026-11-16T09:30:00Z",
  deleted: {
    answers: 3, messages: 2, reviews: 1, verdicts: 1, artefactRows: 0, responses: 1, consents: 2,
  },
  artefactsPendingDeletion: 0,
  invitationWithdrawn: true,
};

afterEach(cleanup);

describe("EBATT-716 Sprint 3 — InterviewStatus entry states", () => {
  it("renders the loading state as a status role", () => {
    render(<InterviewStatus kind="loading" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading your interview…");
  });

  it("renders both ways in with the exact returnTo hrefs and the two limits", () => {
    render(<InterviewStatus kind="signed_out" />);
    const signup = screen.getByRole("link", { name: "Create an account" });
    const login = screen.getByRole("link", { name: "Sign in" });
    expect(signup).toHaveAttribute("href", "/auth/signup?returnTo=%2Finterview");
    expect(login).toHaveAttribute("href", "/auth/login?returnTo=%2Finterview");
    expect(signup).toHaveClass("min-h-[44px]");
    expect(login).toHaveClass("min-h-[44px]");
    expect(screen.getByText(/eBatt Limited/)).toBeInTheDocument();
    expect(
      screen.getByText(/the return to this page works only in the browser where you started/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/An account created on a partner's site cannot be used here/),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/hello@ebatt\.ai/).length).toBeGreaterThanOrEqual(1);
  });

  it("names the signed-in address, and no address line without one", () => {
    render(<InterviewStatus kind="no_invitation" signedInAs="someone@example.com" />);
    expect(screen.getByText(/signed in as/i)).toHaveTextContent("someone@example.com");
    cleanup();

    render(<InterviewStatus kind="no_invitation" signedInAs={null} />);
    expect(screen.queryByText(/signed in as/i)).toBeNull();
    expect(screen.getByText(/hello@ebatt\.ai/)).toBeInTheDocument();
  });

  it("renders the recorded date as a machine-readable time, and none without one", () => {
    const completedAt = "2026-11-15T10:20:30Z";
    const { container } = render(<InterviewStatus kind="complete" completedAt={completedAt} />);
    expect(screen.getByRole("heading", { name: /recorded/i })).toBeInTheDocument();
    const time = container.querySelector("time");
    expect(time).toHaveAttribute("datetime", completedAt);
    expect(time).toHaveTextContent("2026-11-15");
    cleanup();

    const second = render(<InterviewStatus kind="complete" completedAt={null} />);
    expect(second.container.querySelector("time")).toBeNull();
    expect(screen.queryByText(/submitted/i)).toBeNull();
    expect(screen.getByText(/hello@ebatt\.ai/)).toBeInTheDocument();
  });

  it("renders a load failure as an alert carrying the server's message", () => {
    render(<InterviewStatus kind="error" message="The interview service is unavailable." />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The interview service is unavailable.",
    );
    expect(screen.getByText(/hello@ebatt\.ai/)).toBeInTheDocument();
  });
});

describe("EBATT-720 Sprint 3 — withdrawn and complete states", () => {
  it("case 7: kind=withdrawn renders the server's own counts and no claim of a legal outcome", () => {
    const { container } = render(<InterviewStatus kind="withdrawn" result={RESULT} />);
    expect(
      screen.getByRole("heading", { name: "You have withdrawn from this interview" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Answers deleted: 3")).toBeInTheDocument();
    expect(screen.getByText("Consent records deleted: 2")).toBeInTheDocument();
    expect(screen.getByText("Conversation messages deleted: 2")).toBeInTheDocument();
    expect(screen.getByText("Staff notes and judgements deleted: 2")).toBeInTheDocument();
    // EBATT-727 A3: the files count is always shown, zero included.
    expect(screen.getByText("Uploaded files deleted: 0")).toBeInTheDocument();
    // A2: the withdrawn-state paragraph is pinned word for word, not by fragment.
    expect(
      screen.getByText(
        "We keep a record that you withdrew and our invitation (address, name and firm), so that " +
          "we do not invite you again. Your ebatt.ai account is unchanged.",
      ),
    ).toBeInTheDocument();
    // No pending files, so no alert; a count above zero must be stated, with where to write.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.textContent ?? "").not.toMatch(/approved|reviewed|final|permanently/i);
    cleanup();

    const pending = render(
      <InterviewStatus
        kind="withdrawn"
        result={{ ...RESULT, artefactsPendingDeletion: 1 }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Uploaded files not yet deleted: 1");
    expect(screen.getByRole("alert")).toHaveTextContent("hello@ebatt.ai");
    expect(pending.container.textContent ?? "").not.toMatch(/approved|reviewed|final|permanently/i);
    // A2: the two replaced labels are pinned, and nothing re-words the counts.
    expect(screen.queryByText(/Interviewer messages deleted/)).toBeNull();
  });

  it("case 8: kind=complete offers the panel only when a parent passes onWithdrawn", () => {
    render(<InterviewStatus kind="complete" completedAt={null} />);
    expect(screen.queryByRole("button", { name: "Withdraw my answers" })).toBeNull();
    cleanup();

    render(
      <InterviewStatus kind="complete" completedAt={null} onWithdrawn={() => {}} />,
    );
    expect(screen.getByRole("heading", { name: "Your answers are recorded" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Withdraw my answers" })).toBeInTheDocument();
  });

  it("T16: a sent copy is stated with the stored address", () => {
    render(
      <InterviewStatus
        kind="complete"
        completedAt={null}
        copyEmail={{ status: "sent", address: "a@b.c" }}
      />,
    );
    expect(screen.getByText("We have emailed a copy to a@b.c.")).toBeInTheDocument();
    expect(screen.queryByText(/Write to hello@ebatt\.ai if your copy does not arrive/)).toBeNull();
  });

  it("EBATT-855 T15: a positive server value shows the reward; absent, null, 0 and -1 do not", () => {
    render(<InterviewStatus kind="complete" completedAt={null} credits={3} />);
    expect(
      screen.getByText("We have added 3 free report credits to your ebatt.ai account."),
    ).toBeInTheDocument();
    cleanup();

    for (const over of [{}, { credits: null }, { credits: 0 }, { credits: -1 }]) {
      render(<InterviewStatus kind="complete" completedAt={null} {...over} />);
      expect(screen.queryByText(/free report credits/)).toBeNull();
      cleanup();
    }
  });

  it("T17: absent, null, failed and sent-without-address all show the fallback", () => {
    const cases = [
      {},
      { copyEmail: null },
      { copyEmail: { status: "failed" as const, address: "a@b.c" } },
      { copyEmail: { status: "sent" as const, address: null } },
    ];
    for (const over of cases) {
      render(<InterviewStatus kind="complete" completedAt={null} {...over} />);
      expect(
        screen.getByText("Write to hello@ebatt.ai if your copy does not arrive."),
      ).toBeInTheDocument();
      expect(screen.queryByText(/We have emailed a copy/)).toBeNull();
      cleanup();
    }
  });
});

describe("EBATT-727 Sprint 1 — the files count (A3)", () => {
  it("case 15: the withdrawn view renders the server's artefactRows count", () => {
    const result: WithdrawalResult = {
      ...RESULT,
      deleted: { ...RESULT.deleted, artefactRows: 2 },
    };
    render(<InterviewStatus kind="withdrawn" result={result} />);
    expect(screen.getByText("Uploaded files deleted: 2")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("EBATT-742 Sprint 2 — withdrawn on a later visit", () => {
  const DELETION_COUNTS =
    /Answers deleted|Consent records deleted|Conversation messages deleted|Staff notes and judgements deleted|Uploaded files deleted:/;
  const KEPT_RECORD =
    "We keep a record that you withdrew and our invitation (address, name and firm), so that " +
    "we do not invite you again. Your ebatt.ai account is unchanged.";

  it("case 15: withdrawn_earlier renders the date, the kept-record sentence and no counts", () => {
    const { container } = render(
      <InterviewStatus
        kind="withdrawn_earlier"
        withdrawnAt="2026-11-19 09:30:00"
        artefactsPendingDeletion={0}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "You have withdrawn from this interview" }),
    ).toBeInTheDocument();
    const time = container.querySelector("time");
    expect(time).toHaveAttribute("datetime", "2026-11-19 09:30:00");
    expect(time).toHaveTextContent("2026-11-19");
    expect(screen.getByText(KEPT_RECORD)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.textContent ?? "").not.toMatch(DELETION_COUNTS);
    expect(screen.queryByText("No interview invitation")).toBeNull();
    expect(screen.queryByRole("button", { name: "Withdraw my answers" })).toBeNull();
    expect(container.textContent ?? "").not.toMatch(/approved|reviewed|final|permanently/i);
  });

  it("case 16: a pending count is stated with where to write, and no date is invented", () => {
    const { container } = render(
      <InterviewStatus
        kind="withdrawn_earlier"
        withdrawnAt={null}
        artefactsPendingDeletion={2}
      />,
    );
    expect(container.querySelector("time")).toBeNull();
    expect(screen.queryByText(/Withdrawn on/)).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Uploaded files not yet deleted: 2");
    expect(screen.getByRole("alert")).toHaveTextContent("hello@ebatt.ai");
    expect(container.textContent ?? "").not.toMatch(DELETION_COUNTS);
  });

  it("case 17: a withdrawal before consent shows the heading and the kept-record sentence only", () => {
    const { container } = render(
      <InterviewStatus
        kind="withdrawn_earlier"
        withdrawnAt={null}
        artefactsPendingDeletion={0}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "You have withdrawn from this interview" }),
    ).toBeInTheDocument();
    expect(screen.getByText(KEPT_RECORD)).toBeInTheDocument();
    expect(container.querySelector("time")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.textContent ?? "").not.toMatch(/deleted/i);
  });
});

describe("EBATT-835 #2644 — the respondent's local date", () => {
  it("U1-U5: formats the calendar day in the given zone, reading a zone-less stamp as UTC", () => {
    // U1: ISO with Z, the next day in New Zealand.
    expect(localDayText("2026-11-30T20:00:00Z", "Pacific/Auckland")).toBe("2026-12-01");
    // U2: the D1 zone-less shape read as UTC, same instant.
    expect(localDayText("2026-11-30 20:00:00", "Pacific/Auckland")).toBe("2026-12-01");
    // U3: the same instant in UTC stays on 30 November.
    expect(localDayText("2026-11-30 20:00:00", "UTC")).toBe("2026-11-30");
    // U4: the shape the existing case 15 feeds.
    expect(localDayText("2026-11-19 09:30:00", "UTC")).toBe("2026-11-19");
    // U5: an explicit offset is honoured; dropping it would read 2026-12-01 in UTC.
    expect(localDayText("2026-12-01T02:00:00+13:00", "UTC")).toBe("2026-11-30");
  });

  it("U6: an unparseable value is returned unchanged and never renders NaN", () => {
    expect(localDayText("")).toBe("");
    expect(localDayText("not-a-date")).toBe("not-a-date");
    expect(localDayText("")).not.toContain("NaN");
    expect(localDayText("not-a-date")).not.toContain("NaN");
  });

  it("U7: kind=complete renders the helper's day and the stored datetime", () => {
    const completedAt = "2026-11-30 20:00:00";
    const { container } = render(<InterviewStatus kind="complete" completedAt={completedAt} />);
    const time = container.querySelector("time");
    expect(time).toHaveAttribute("datetime", completedAt);
    expect(time).toHaveTextContent(localDayText(completedAt));
  });

  it("U8: kind=withdrawn_earlier renders the helper's day and the stored datetime", () => {
    const withdrawnAt = "2026-11-30 20:00:00";
    const { container } = render(
      <InterviewStatus
        kind="withdrawn_earlier"
        withdrawnAt={withdrawnAt}
        artefactsPendingDeletion={0}
      />,
    );
    const time = container.querySelector("time");
    expect(time).toHaveAttribute("datetime", withdrawnAt);
    expect(time).toHaveTextContent(localDayText(withdrawnAt));
  });
});
