// @vitest-environment jsdom
/**
 * EBATT-728 Sprint 8 — the invitation table (spec §3 step 5, §4.5, D5, amendments A7, A12, A13;
 * plan §20.4 Phase 6, cases 1-14). Only `sendOperatorRequest` is replaced inside the real
 * `operator-api` module, so every asserted request is the shipped builder's output (the
 * gate-checklist.test.tsx:16-21 shape). The real `InvitationAddForm` renders inside the table, so
 * case 11 exercises the `onAdded` path end to end. Fixtures are full `InterviewInvitation` objects
 * with fixed timestamps; a pending call is a hand-resolved promise, and no timers are used.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

import InvitationTable, {
  COHORT_CLOSED_REASON, CONTACT_ERASED, NOT_SENT_NOTE, sendBlockedReason,
} from "@/components/admin-interviews/InvitationTable";
import { INVITATION_LINES_LABEL, REGISTRATION_NO_INVITATIONS } from "@/components/admin-interviews/InvitationAddForm";
import {
  GATE_REASON_TEXT, createInvitationsRequest, invitationBatchBody, invitationsRequest,
  revokeInvitationRequest, sendInvitationRequest,
} from "@/lib/interviews/operator-api";
import { INTERVIEW_GATE_UNCONFIRMED_REASONS } from "@/lib/interviews/gate-rules";
import type { InterviewGateState } from "@/lib/interviews/gate-rules";
import type { InterviewCohort, InterviewInvitation } from "@/lib/interviews/types";
import type { InterviewInvitationStatus } from "@/lib/interviews/vocab";
import { INTERVIEW_INVITATION_STATUSES } from "@/lib/interviews/vocab";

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
const CLOSED: InterviewCohort = { ...INVITED, status: "closed" };
const REGISTRATION: InterviewCohort = {
  ...INVITED,
  kind: "registration_users",
  guideId: "NS",
  name: "Sign-ups 1",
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
const UNCONFIRMED: InterviewGateState = {
  confirmed: false,
  reason: "never_confirmed",
  checklistVersion: "A4-gate@1",
  consentTextVersion: "consent@1",
  confirmation: null,
};

/** One full row per stored status. */
function row(id: string, status: InterviewInvitationStatus, overrides: Partial<InterviewInvitation> = {}): InterviewInvitation {
  return {
    id,
    cohortId: "cohort-x",
    email: `${id}@x.test`,
    personName: null,
    organisationName: null,
    channelRole: "installer",
    status,
    gateConfirmationId: null,
    sendAttempts: 0,
    claimedAt: null,
    sentAt: null,
    sentBy: null,
    firstOpenedAt: null,
    createdBy: "user-1",
    createdAt: "2026-11-01T09:00:00Z",
    updatedAt: "2026-11-01T09:00:00Z",
    ...overrides,
  };
}

const DRAFT = row("inv-draft", "draft", {
  email: "a@x.test", personName: "Ann", organisationName: "Org A", channelRole: "installer",
});

function listOk(invitations: InterviewInvitation[], cohort: InterviewCohort = INVITED) {
  return {
    ok: true as const,
    status: 200,
    result: {
      cohort: { id: cohort.id, kind: cohort.kind, guideId: cohort.guideId, name: cohort.name, status: cohort.status },
      invitations,
    },
  };
}

function callOk(invitation: InterviewInvitation, emailSent = true) {
  return { ok: true as const, status: 200, result: { invitation, emailSent } };
}

function fail(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
  return { ok: false as const, status, code, message, details };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function renderTable(
  cohort: InterviewCohort = INVITED,
  gate: InterviewGateState = CONFIRMED,
  onGateRefused: () => void = vi.fn(),
) {
  return render(<InvitationTable cohort={cohort} gate={gate} onGateRefused={onGateRefused} />);
}

/** The table row whose first cell is `email` (or the erased-contact word). */
function rowFor(text: string): HTMLElement {
  return screen.getByText(text).closest("tr") as HTMLElement;
}

function sendButton(scope: HTMLElement = screen.getByRole("table")): HTMLElement {
  return within(scope).getByRole("button", { name: "Send" });
}

beforeEach(() => {
  api.send.mockReset();
});

afterEach(cleanup);

describe("EBATT-728 Sprint 8 — the invitation table", () => {
  it("case 1: a registration cohort gets the §4.5 sentence, no table, no textbox and sends nothing", () => {
    renderTable(REGISTRATION);

    expect(screen.getByText(REGISTRATION_NO_INVITATIONS)).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(api.send).not.toHaveBeenCalled();
  });

  it("case 2: mount reads the list once, and a draft row renders its stored fields", async () => {
    api.send.mockResolvedValueOnce(listOk([DRAFT]));
    renderTable();

    expect(await screen.findByText("a@x.test")).toBeInTheDocument();
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send.mock.calls[0][0]).toEqual(invitationsRequest("cohort-x"));
    const row = rowFor("a@x.test");
    for (const text of ["Ann", "Org A", "installer", "draft"]) {
      expect(within(row).getByText(text)).toBeInTheDocument();
    }
  });

  it("case 3: status words come from the stored status only (D5)", async () => {
    api.send.mockResolvedValueOnce(listOk([
      row("inv-failed", "send_failed"),
      row("inv-sent", "sent"),
      row("inv-erased", "draft", { email: null }),
    ]));
    renderTable();
    await screen.findByText("inv-sent@x.test");

    expect(within(rowFor("inv-failed@x.test")).getByText("not sent")).toBeInTheDocument();
    expect(within(rowFor("inv-sent@x.test")).getByText("sent")).toBeInTheDocument();
    expect(within(rowFor(CONTACT_ERASED)).getByText("draft")).toBeInTheDocument();
    for (const status of INTERVIEW_INVITATION_STATUSES) {
      const stored = row(`inv-${status}`, status);
      cleanup();
      api.send.mockReset();
      api.send.mockResolvedValueOnce(listOk([stored]));
      renderTable();
      await screen.findByText(stored.email as string);
      const cells = within(rowFor(stored.email as string)).getAllByRole("cell");
      expect(cells[4].textContent?.trim() === "sent", status).toBe(status === "sent");
    }
  });

  it("case 4: Send and Revoke show for exactly the A7 statuses", async () => {
    const rows = [
      row("inv-draft", "draft"), row("inv-failed", "send_failed"), row("inv-sending", "sending"),
      row("inv-sent", "sent"), row("inv-revoked", "revoked"), row("inv-withdrawn", "withdrawn"),
      row("inv-erased", "draft", { email: null }),
    ];
    api.send.mockResolvedValueOnce(listOk(rows));
    renderTable();
    await screen.findByText("inv-draft@x.test");

    const sendStatuses = new Set<InterviewInvitationStatus>(["draft", "send_failed", "sending"]);
    for (const stored of rows.slice(0, 6)) {
      const scope = rowFor(stored.email as string);
      expect(within(scope).queryByRole("button", { name: "Send" }) !== null, stored.status)
        .toBe(sendStatuses.has(stored.status));
      const revocable = stored.status !== "revoked" && stored.status !== "withdrawn";
      expect(within(scope).queryByRole("button", { name: "Revoke" }) !== null, stored.status).toBe(revocable);
    }
    expect(within(rowFor(CONTACT_ERASED)).queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("case 5: an unconfirmed gate disables Send with the reason sentence (§4.5)", async () => {
    api.send.mockResolvedValueOnce(listOk([DRAFT]));
    renderTable(INVITED, UNCONFIRMED);
    await screen.findByText("a@x.test");

    expect(sendButton()).toBeDisabled();
    expect(screen.getByText(`${GATE_REASON_TEXT.never_confirmed} Nothing can be sent.`)).toBeInTheDocument();
    for (const reason of INTERVIEW_GATE_UNCONFIRMED_REASONS) {
      expect(sendBlockedReason(INVITED, { ...UNCONFIRMED, reason }))
        .toBe(`${GATE_REASON_TEXT[reason]} Nothing can be sent.`);
    }
  });

  it("case 6: a closed cohort disables Send with its reason and hides the add form", async () => {
    api.send.mockResolvedValueOnce(listOk([DRAFT], CLOSED));
    renderTable(CLOSED, CONFIRMED);
    await screen.findByText("a@x.test");

    expect(sendButton()).toBeDisabled();
    expect(screen.getByText(COHORT_CLOSED_REASON)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Add invitations" })).toBeNull();
    expect(sendBlockedReason(INVITED, CONFIRMED)).toBeNull();
  });

  it("case 7: Send posts the builder and shows the stored row, with A7's sentence when not sent", async () => {
    api.send
      .mockResolvedValueOnce(listOk([DRAFT]))
      .mockResolvedValueOnce(callOk(row("inv-draft", "send_failed"), false));
    renderTable();
    await screen.findByText("a@x.test");

    await userEvent.click(sendButton());

    expect(api.send).toHaveBeenCalledTimes(2);
    expect(api.send.mock.calls[1][0]).toEqual(sendInvitationRequest("inv-draft"));
    const failed = await screen.findByText("not sent");
    expect(within(failed.closest("tr") as HTMLElement).getByText(NOT_SENT_NOTE)).toBeInTheDocument();

    cleanup();
    api.send.mockReset();
    api.send
      .mockResolvedValueOnce(listOk([DRAFT]))
      .mockResolvedValueOnce(callOk(row("inv-draft", "sent"), true));
    renderTable();
    await screen.findByText("a@x.test");
    await userEvent.click(sendButton());

    expect(await screen.findByText("sent")).toBeInTheDocument();
    expect(screen.queryByText(NOT_SENT_NOTE)).toBeNull();
  });

  it("case 8: a 409 gate_unconfirmed shows the message, keeps the row and asks for a gate re-read", async () => {
    const onGateRefused = vi.fn();
    api.send
      .mockResolvedValueOnce(listOk([DRAFT]))
      .mockResolvedValueOnce(fail(
        409, "gate_unconfirmed", "The launch gate is not confirmed",
        { code: "gate_unconfirmed", gateReason: "revoked" },
      ));
    renderTable(INVITED, CONFIRMED, onGateRefused);
    await screen.findByText("a@x.test");

    await userEvent.click(sendButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("The launch gate is not confirmed");
    expect(within(rowFor("a@x.test")).getByText("draft")).toBeInTheDocument();
    expect(onGateRefused).toHaveBeenCalledTimes(1);
  });

  it("case 9: a 409 send_in_progress shows the message and leaves the sending row as stored", async () => {
    const onGateRefused = vi.fn();
    api.send
      .mockResolvedValueOnce(listOk([row("inv-sending", "sending")]))
      .mockResolvedValueOnce(fail(409, "send_in_progress", "A send is already in progress"));
    renderTable(INVITED, CONFIRMED, onGateRefused);
    await screen.findByText("inv-sending@x.test");

    await userEvent.click(sendButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("A send is already in progress");
    expect(within(rowFor("inv-sending@x.test")).getByText("sending")).toBeInTheDocument();
    expect(onGateRefused).not.toHaveBeenCalled();
  });

  it("case 10: Revoke shows the stored row, and a refusal leaves it unchanged", async () => {
    api.send
      .mockResolvedValueOnce(listOk([row("inv-sent", "sent")]))
      .mockResolvedValueOnce(callOk(row("inv-sent", "revoked")));
    renderTable();
    await screen.findByText("inv-sent@x.test");

    await userEvent.click(screen.getByRole("button", { name: "Revoke" }));

    expect(api.send.mock.calls[1][0]).toEqual(revokeInvitationRequest("inv-sent"));
    await waitFor(() => expect(within(rowFor("inv-sent@x.test")).getByText("revoked")).toBeInTheDocument());
    expect(within(rowFor("inv-sent@x.test")).queryByRole("button")).toBeNull();

    cleanup();
    api.send.mockReset();
    api.send
      .mockResolvedValueOnce(listOk([row("inv-sent", "sent")]))
      .mockResolvedValueOnce(fail(409, "invitation_not_revocable", "This invitation is not revocable"));
    renderTable();
    await screen.findByText("inv-sent@x.test");
    await userEvent.click(screen.getByRole("button", { name: "Revoke" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This invitation is not revocable");
    expect(within(rowFor("inv-sent@x.test")).getByText("sent")).toBeInTheDocument();
  });

  it("case 11: a stored add through the real form re-reads the rows", async () => {
    const text = "b@x.test, Bob, Org B";
    const outcome = invitationBatchBody(text, "installer");
    if (!outcome.ok) throw new Error(`fixture refused: ${outcome.message}`);
    api.send
      .mockResolvedValueOnce(listOk([DRAFT]))
      .mockResolvedValueOnce({ ok: true, status: 201, result: { invitations: [] } })
      .mockResolvedValueOnce(listOk([DRAFT, row("inv-added", "draft", { email: "b@x.test", personName: "Bob" })]));
    renderTable();
    await screen.findByText("a@x.test");

    await userEvent.type(screen.getByLabelText(INVITATION_LINES_LABEL), text);
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Channel role for every line" }), "installer",
    );
    await userEvent.click(screen.getByRole("button", { name: "Add invitations" }));

    expect(api.send.mock.calls[1][0]).toEqual(createInvitationsRequest("cohort-x", outcome.body));
    expect(await screen.findByText("b@x.test")).toBeInTheDocument();
    expect(screen.getByText("a@x.test")).toBeInTheDocument();
    expect(api.send).toHaveBeenCalledTimes(3);
  });

  it("case 12: while a Send is pending every Send and Revoke is disabled and nothing more is sent", async () => {
    const pending = deferred<unknown>();
    api.send
      .mockResolvedValueOnce(listOk([DRAFT, row("inv-sent", "sent")]))
      .mockReturnValueOnce(pending.promise);
    renderTable();
    await screen.findByText("a@x.test");

    await userEvent.click(sendButton());

    const buttons = screen.getAllByRole("button").filter((button) => /^(Send|Revoke)$/.test(button.textContent ?? ""));
    expect(buttons).toHaveLength(3);
    for (const button of buttons) expect(button).toBeDisabled();
    fireEvent.click(buttons[0]);
    expect(api.send).toHaveBeenCalledTimes(2);

    await act(async () => {
      pending.resolve(callOk(row("inv-draft", "sent"), true));
    });
  });

  it("case 13: a confirmed gate enables Send and removes the reason without a new read", async () => {
    const onGateRefused = vi.fn();
    api.send.mockResolvedValueOnce(listOk([DRAFT]));
    const { rerender } = render(<InvitationTable cohort={INVITED} gate={UNCONFIRMED} onGateRefused={onGateRefused} />);
    await screen.findByText("a@x.test");
    expect(sendButton()).toBeDisabled();

    rerender(<InvitationTable cohort={INVITED} gate={CONFIRMED} onGateRefused={onGateRefused} />);

    expect(sendButton()).toBeEnabled();
    expect(screen.queryByText(`${GATE_REASON_TEXT.never_confirmed} Nothing can be sent.`)).toBeNull();
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  it("case 14: an empty list says so, and a refused read shows the message with no table", async () => {
    api.send.mockResolvedValueOnce(listOk([]));
    renderTable();
    expect(await screen.findByText("No invitations yet.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();

    cleanup();
    api.send.mockReset();
    api.send.mockResolvedValueOnce(fail(404, "cohort_not_found", "Cohort not found"));
    renderTable();
    expect(await screen.findByRole("alert")).toHaveTextContent("Cohort not found");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Reading invitations…")).toBeNull();
  });

  it("case 15: the table sits inside an overflow-x-auto wrapper", async () => {
    api.send.mockResolvedValueOnce(listOk([DRAFT]));
    renderTable();
    await screen.findByText("a@x.test");
    const wrapper = screen.getByRole("table").parentElement;
    if (wrapper === null) throw new Error("the table has no wrapper");
    expect(wrapper).toHaveClass("overflow-x-auto");
  });
});
