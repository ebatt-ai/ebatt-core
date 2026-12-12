// @vitest-environment jsdom
/**
 * EBATT-728 Sprint 4 — the cohort detail (spec §3 step 3, §4.3, §4.5, §5 Sprint 4 tests 5-9,
 * amendments A2, A7, A12; plan §15.3 5a).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * request is the shipped builder's output (the console-client.test.tsx:14-25 shape). Fixture cohorts
 * and gates are full objects with fixed values, so nothing depends on the clock. A pending call is a
 * hand-resolved promise; no timers.
 * From Sprint 8 the detail mounts the invitation table (plan §20).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

const panel = vi.hoisted(() => ({
  props: null as null | {
    cohortId: string;
    canWriteGate: boolean;
    viewerUserId: string;
    onGateChanged: (gate: unknown) => void;
  },
}));
vi.mock("@/components/admin-interviews/GateChecklist", async () => {
  const React = await import("react");
  return {
    default: (props: {
      cohortId: string;
      canWriteGate: boolean;
      viewerUserId: string;
      onGateChanged: (gate: unknown) => void;
    }) => {
      panel.props = props;
      return React.createElement("div", {
        "data-testid": "gate-checklist",
        "data-cohort-id": props.cohortId,
        "data-can-write-gate": String(props.canWriteGate),
        "data-viewer-user-id": props.viewerUserId,
      });
    },
  };
});

const table = vi.hoisted(() => ({
  props: null as null | {
    cohort: InterviewCohort;
    gate: InterviewGateState;
    onGateRefused: () => void;
  },
}));
vi.mock("@/components/admin-interviews/InvitationTable", async () => {
  const React = await import("react");
  return {
    default: (props: { cohort: InterviewCohort; gate: InterviewGateState; onGateRefused: () => void }) => {
      table.props = props;
      return React.createElement("div", {
        "data-testid": "invitation-table",
        "data-status": props.cohort.status,
        "data-gate-confirmed": String(props.gate.confirmed),
      });
    },
  };
});

import {
  CLOSE_COHORT_QUESTION, CohortHeader, CohortInvitationsView, CohortSetupView, REGISTRATION_AI_REASON,
} from "@/components/admin-interviews/CohortDetail";
import { useCohortDetail } from "@/components/admin-interviews/useCohortDetail";
import { toneTextClassName } from "@/components/ui/control-classes";
import {
  GATE_REASON_TEXT, OPERATOR_AI_UNRELEASED_NOTE, cohortRequest,
  patchCohortRequest,
} from "@/lib/interviews/operator-api";
import { INTERVIEW_GATE_UNCONFIRMED_REASONS } from "@/lib/interviews/gate-rules";
import type { InterviewGateState } from "@/lib/interviews/gate-rules";
import { INTERVIEW_AI_SCRIPT_NOTE } from "@/lib/interviews/vocab";
import type { InterviewCohort } from "@/lib/interviews/types";

const INVITED: InterviewCohort = {
  id: "cohort-x",
  kind: "invited",
  guideId: "A4",
  name: "Installers 1",
  aiEnabled: false,
  status: "open",
  notes: null,
  createdBy: "user-1",
  createdAt: "2026-11-01T09:00:00Z",
  updatedAt: "2026-11-01T09:00:00Z",
  closedAt: null,
};
const REGISTRATION: InterviewCohort = {
  ...INVITED,
  kind: "registration_users",
  guideId: "NS",
  name: "Sign-ups 1",
};

const UNCONFIRMED: InterviewGateState = {
  confirmed: false,
  reason: "never_confirmed",
  checklistVersion: "A4-gate@1",
  consentTextVersion: "consent@1",
  confirmation: null,
};
const CONFIRMED: InterviewGateState = {
  confirmed: true,
  reason: null,
  checklistVersion: "A4-gate@1",
  consentTextVersion: "consent@1",
  confirmation: {
    id: "confirmation-1",
    cohortId: "cohort-x",
    checklistVersion: "A4-gate@1",
    consentTextVersion: "consent@1",
    itemIds: ["G-1", "G-2", "G-3", "G-4"],
    confirmedBy: "user-1",
    confirmedAt: "2026-11-01T10:00:00Z",
    revokedAt: null,
    revokedBy: null,
    revokeReason: null,
  },
};

/** The revoked state the panel hands up after a stored revoke (spec §4.5, plan §16.4). */
const REVOKED_GATE: InterviewGateState = {
  ...CONFIRMED,
  confirmed: false,
  reason: "revoked",
  confirmation: {
    ...CONFIRMED.confirmation!,
    revokedAt: "2026-11-02T08:00:00Z",
    revokedBy: "user-2",
    revokeReason: "Wording changed",
  },
};

const AI_LABEL = "AI interviewer enabled for this cohort";
const UNRELEASED_CLAIM = /\bAI[^.]*\b(on|live|active)\b/i;

function detailOk(cohort: InterviewCohort, gate: InterviewGateState) {
  return { ok: true as const, status: 200, result: { cohort, gate } };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

interface DetailHarnessProps {
  cohortId: string;
  onChanged: () => void;
  aiModeReleased: boolean;
  canWriteGate: boolean;
  viewerUserId: string;
}

/** Mirrors the §4.4 transitional wrapper that Sprint 2 deletes: one lifted read, then the three views. */
function DetailHarness({
  cohortId, onChanged, aiModeReleased, canWriteGate, viewerUserId,
}: DetailHarnessProps): React.ReactElement {
  const read = useCohortDetail(cohortId);
  if (read.detail === null) {
    return read.error === null
      ? <p className={`text-sm ${toneTextClassName("muted")}`}>Reading the cohort…</p>
      : <p role="alert" className={`text-sm ${toneTextClassName("error")}`}>{read.error}</p>;
  }
  return (
    <>
      <CohortHeader cohort={read.detail.cohort} />
      <CohortSetupView
        cohortId={cohortId}
        detail={read.detail}
        error={read.error}
        setDetail={read.setDetail}
        setError={read.setError}
        applyResult={read.applyResult}
        onChanged={onChanged}
        aiModeReleased={aiModeReleased}
        canWriteGate={canWriteGate}
        viewerUserId={viewerUserId}
      />
      <CohortInvitationsView cohort={read.detail.cohort} gate={read.detail.gate} onGateRefused={read.reload} />
    </>
  );
}

async function renderDetail(
  cohort: InterviewCohort = INVITED,
  gate: InterviewGateState = UNCONFIRMED,
  props: { aiModeReleased?: boolean; onChanged?: () => void; canWriteGate?: boolean; viewerUserId?: string } = {},
): Promise<{ onChanged: () => void }> {
  const onChanged = props.onChanged ?? vi.fn();
  api.send.mockResolvedValueOnce(detailOk(cohort, gate));
  render(
    <DetailHarness
      cohortId={cohort.id}
      onChanged={onChanged}
      aiModeReleased={props.aiModeReleased ?? false}
      canWriteGate={props.canWriteGate ?? true}
      viewerUserId={props.viewerUserId ?? "viewer-1"}
    />,
  );
  await screen.findByRole("heading", { name: `Cohort: ${cohort.name}` });
  return { onChanged };
}

beforeEach(() => {
  api.send.mockReset();
  panel.props = null;
  table.props = null;
});

afterEach(cleanup);

describe("EBATT-728 Sprint 4 — CohortDetail", () => {
  it("case 1: mount reads the cohort once, and the unconfirmed gate shows its reason sentence", async () => {
    const { onChanged } = await renderDetail();

    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send.mock.calls[0][0]).toEqual(cohortRequest("cohort-x"));
    expect(screen.getByRole("heading", { name: "Cohort: Installers 1" })).toBeInTheDocument();
    expect(screen.getByText("A4")).toBeInTheDocument();
    expect(screen.getByText("Invited")).toBeInTheDocument();
    expect(screen.getByText("open")).toBeInTheDocument();
    expect(screen.getByText("Launch gate: not confirmed")).toBeInTheDocument();
    expect(screen.getByText(GATE_REASON_TEXT.never_confirmed)).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("case 2: a confirmed gate shows no unconfirmed reason sentence", async () => {
    await renderDetail(INVITED, CONFIRMED);

    expect(screen.getByText("Launch gate: confirmed")).toBeInTheDocument();
    for (const reason of INTERVIEW_GATE_UNCONFIRMED_REASONS) {
      expect(screen.queryByText(GATE_REASON_TEXT[reason])).toBeNull();
    }
  });

  it("case 3: every unconfirmed reason renders its sentence, checklist_changed among them", async () => {
    for (const reason of INTERVIEW_GATE_UNCONFIRMED_REASONS) {
      api.send.mockReset();
      await renderDetail(INVITED, { ...UNCONFIRMED, reason });
      expect(screen.getByText(GATE_REASON_TEXT[reason]), reason).toBeInTheDocument();
      cleanup();
    }
    expect(INTERVIEW_GATE_UNCONFIRMED_REASONS).toContain("checklist_changed");
  });

  it("case 4: a tick sends the PATCH and changes nothing until the stored answer arrives", async () => {
    const { onChanged } = await renderDetail();
    const pending = deferred<unknown>();
    api.send.mockReturnValueOnce(pending.promise);
    const box = screen.getByRole("checkbox", { name: AI_LABEL });

    await userEvent.click(box);

    expect(api.send).toHaveBeenCalledTimes(2);
    expect(api.send.mock.calls[1][0]).toEqual(patchCohortRequest("cohort-x", { aiEnabled: true }));
    expect(box).not.toBeChecked();
    expect(box).toBeDisabled();

    pending.resolve(detailOk({ ...INVITED, aiEnabled: true }, UNCONFIRMED));
    await waitFor(() => expect(box).toBeChecked());
    expect(box).toBeEnabled();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("case 5: a refused tick leaves the box unchecked, shows the message and calls nothing up", async () => {
    const { onChanged } = await renderDetail();
    api.send.mockResolvedValueOnce({
      ok: false, status: 400, code: null, message: "Invalid cohort update", details: {},
    });

    await userEvent.click(screen.getByRole("checkbox", { name: AI_LABEL }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid cohort update");
    expect(screen.getByRole("checkbox", { name: AI_LABEL })).not.toBeChecked();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("case 6: A7 asks before sending a close, and a stored close removes the control", async () => {
    const { onChanged } = await renderDetail();
    api.send.mockResolvedValueOnce(detailOk({ ...INVITED, status: "closed" }, UNCONFIRMED));

    await userEvent.click(screen.getByRole("button", { name: "Close cohort" }));
    expect(screen.getByText(CLOSE_COHORT_QUESTION)).toBeInTheDocument();
    expect(api.send).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Keep it open" }));
    expect(screen.queryByText(CLOSE_COHORT_QUESTION)).toBeNull();
    expect(api.send).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Close cohort" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, close it" }));

    expect(api.send).toHaveBeenCalledTimes(2);
    expect(api.send.mock.calls[1][0]).toEqual(patchCohortRequest("cohort-x", { status: "closed" }));
    expect(await screen.findByText("closed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close cohort" })).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("case 7: a cohort read as closed offers no Close cohort", async () => {
    await renderDetail({ ...INVITED, status: "closed" });

    expect(screen.getByText("closed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close cohort" })).toBeNull();
  });

  it("case 8: a registration cohort's AI box is disabled with its reason", async () => {
    await renderDetail(REGISTRATION);

    expect(screen.getByRole("checkbox", { name: AI_LABEL })).toBeDisabled();
    expect(screen.getByText(REGISTRATION_AI_REASON)).toBeInTheDocument();
  });

  it("case 9: A2 shows the unreleased note while unreleased and the script note once released", async () => {
    const first = await renderDetail(INVITED, UNCONFIRMED, { aiModeReleased: false });
    expect(first.onChanged).not.toHaveBeenCalled();
    expect(screen.getByText(OPERATOR_AI_UNRELEASED_NOTE)).toBeInTheDocument();
    expect(screen.queryByText(INTERVIEW_AI_SCRIPT_NOTE)).toBeNull();
    assertNoLiveClaim(screen.getByText("Launch gate: not confirmed").closest("section") as HTMLElement);
    cleanup();

    await renderDetail(INVITED, UNCONFIRMED, { aiModeReleased: true });
    expect(screen.queryByText(OPERATOR_AI_UNRELEASED_NOTE)).toBeNull();
    expect(screen.getByText(INTERVIEW_AI_SCRIPT_NOTE)).toBeInTheDocument();
    assertNoLiveClaim(screen.getByText("Launch gate: not confirmed").closest("section") as HTMLElement);
  });

  it("case 10: a 404 read shows only the server's message, with no field, box or button", async () => {
    api.send.mockResolvedValueOnce({
      ok: false, status: 404, code: "cohort_not_found", message: "Cohort not found",
      details: { code: "cohort_not_found" },
    });
    render(<DetailHarness cohortId="cohort-x" onChanged={vi.fn()} aiModeReleased={false} canWriteGate viewerUserId="viewer-1" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Cohort not found");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close cohort" })).toBeNull();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByTestId("invitation-table")).toBeNull();
  });

  it("case 11: while the close PATCH is pending the close buttons and the AI box are disabled", async () => {
    await renderDetail();
    const pending = deferred<unknown>();
    api.send.mockReturnValueOnce(pending.promise);

    await userEvent.click(screen.getByRole("button", { name: "Close cohort" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, close it" }));

    expect(screen.getByRole("button", { name: "Yes, close it" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: AI_LABEL })).toBeDisabled();

    pending.resolve(detailOk({ ...INVITED, status: "closed" }, UNCONFIRMED));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close cohort" })).toBeNull());
  });

  it("case 12: a refused close keeps the question, shows the message and keeps the stored status", async () => {
    const { onChanged } = await renderDetail();
    api.send.mockResolvedValueOnce({
      ok: false, status: 409, code: "registration_cohort_open",
      message: "An open cohort of this registration kind already exists; close it first",
      details: { code: "registration_cohort_open" },
    });

    await userEvent.click(screen.getByRole("button", { name: "Close cohort" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, close it" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
    expect(screen.getByText(CLOSE_COHORT_QUESTION)).toBeInTheDocument();
    expect(screen.getByText("open")).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("case 13: the gate panel mounts once for the cohort after a 200, and never before it", async () => {
    const pending = deferred<unknown>();
    api.send.mockReturnValueOnce(pending.promise);
    render(<DetailHarness cohortId="cohort-x" onChanged={vi.fn()} aiModeReleased={false} canWriteGate viewerUserId="viewer-1" />);

    expect(screen.queryByTestId("gate-checklist")).toBeNull();
    pending.resolve(detailOk(INVITED, UNCONFIRMED));
    const panel = await screen.findByTestId("gate-checklist");
    expect(panel).toHaveAttribute("data-cohort-id", "cohort-x");
    expect(screen.getAllByTestId("gate-checklist")).toHaveLength(1);
    expect(api.send).toHaveBeenCalledTimes(1);
    cleanup();

    api.send.mockReset();
    api.send.mockResolvedValueOnce({
      ok: false, status: 404, code: "cohort_not_found", message: "Cohort not found", details: {},
    });
    render(<DetailHarness cohortId="cohort-x" onChanged={vi.fn()} aiModeReleased={false} canWriteGate viewerUserId="viewer-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Cohort not found");
    expect(screen.queryByTestId("gate-checklist")).toBeNull();
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  it("case 14: the panel receives canWriteGate as given", async () => {
    await renderDetail(INVITED, UNCONFIRMED, { canWriteGate: true });
    expect(screen.getByTestId("gate-checklist")).toHaveAttribute("data-can-write-gate", "true");
    cleanup();

    api.send.mockReset();
    await renderDetail(INVITED, UNCONFIRMED, { canWriteGate: false });
    expect(screen.getByTestId("gate-checklist")).toHaveAttribute("data-can-write-gate", "false");
  });

  it("case 15: a revoked gate handed up replaces the gate line without a second read", async () => {
    const { onChanged } = await renderDetail(INVITED, CONFIRMED);
    expect(screen.getByText("Launch gate: confirmed")).toBeInTheDocument();

    await act(async () => {
      panel.props?.onGateChanged(REVOKED_GATE);
    });

    expect(screen.getByText("Launch gate: not confirmed")).toBeInTheDocument();
    expect(screen.getByText(GATE_REASON_TEXT.revoked)).toBeInTheDocument();
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Cohort: Installers 1" })).toBeInTheDocument();
    expect(screen.getByText("A4")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: AI_LABEL })).not.toBeChecked();
  });

  it("case 16: a confirmed gate handed up on an unconfirmed detail clears the reason sentence", async () => {
    await renderDetail();
    expect(screen.getByText(GATE_REASON_TEXT.never_confirmed)).toBeInTheDocument();

    await act(async () => {
      panel.props?.onGateChanged(CONFIRMED);
    });

    expect(screen.getByText("Launch gate: confirmed")).toBeInTheDocument();
    expect(screen.queryByText(GATE_REASON_TEXT.never_confirmed)).toBeNull();
  });

  it("case 17: the panel receives viewerUserId as given (A10)", async () => {
    await renderDetail(INVITED, UNCONFIRMED, { viewerUserId: "viewer-7" });
    expect(screen.getByTestId("gate-checklist")).toHaveAttribute("data-viewer-user-id", "viewer-7");
  });

  it("case 18: the invitation table mounts once with the stored cohort and gate after the 200, and never before it", async () => {
    const pending = deferred<unknown>();
    api.send.mockReturnValueOnce(pending.promise);
    render(
      <DetailHarness cohortId="cohort-x" onChanged={vi.fn()} aiModeReleased={false} canWriteGate viewerUserId="viewer-1" />,
    );

    expect(screen.queryByTestId("invitation-table")).toBeNull();
    pending.resolve(detailOk(INVITED, UNCONFIRMED));
    expect(await screen.findByTestId("invitation-table")).toHaveAttribute("data-status", "open");
    expect(screen.getAllByTestId("invitation-table")).toHaveLength(1);
    expect(table.props?.cohort).toEqual(INVITED);
    expect(table.props?.gate).toEqual(UNCONFIRMED);
  });

  it("case 19: after a stored close the table receives the closed cohort (A7)", async () => {
    await renderDetail();
    api.send.mockResolvedValueOnce(detailOk({ ...INVITED, status: "closed" }, UNCONFIRMED));

    await userEvent.click(screen.getByRole("button", { name: "Close cohort" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, close it" }));

    await waitFor(() => expect(screen.getByTestId("invitation-table")).toHaveAttribute("data-status", "closed"));
    expect(table.props?.cohort).toEqual({ ...INVITED, status: "closed" });
  });

  it("case 20: a table gate refusal re-reads the cohort and shows the new gate (A7)", async () => {
    await renderDetail(INVITED, CONFIRMED);
    api.send.mockResolvedValueOnce(detailOk(INVITED, REVOKED_GATE));

    act(() => {
      table.props?.onGateRefused();
    });

    expect(await screen.findByText(GATE_REASON_TEXT.revoked)).toBeInTheDocument();
    expect(screen.getByText("Launch gate: not confirmed")).toBeInTheDocument();
    expect(screen.getByTestId("invitation-table")).toHaveAttribute("data-gate-confirmed", "false");
    expect(api.send).toHaveBeenCalledTimes(2);
    expect(api.send.mock.calls[1][0]).toEqual(cohortRequest("cohort-x"));
  });

  it("case 21: a gate handed up by the panel reaches the table without a second read", async () => {
    await renderDetail();
    expect(screen.getByTestId("invitation-table")).toHaveAttribute("data-gate-confirmed", "false");

    await act(async () => {
      panel.props?.onGateChanged(CONFIRMED);
    });

    expect(screen.getByTestId("invitation-table")).toHaveAttribute("data-gate-confirmed", "true");
    expect(api.send).toHaveBeenCalledTimes(1);
  });
});

/** A2: no rendered prose about the AI interviewer may say on, live or active. */
function assertNoLiveClaim(section: HTMLElement): void {
  for (const node of section.querySelectorAll("p, label, dd, button")) {
    expect(UNRELEASED_CLAIM.test(node.textContent ?? ""), node.textContent ?? "").toBe(false);
  }
}
