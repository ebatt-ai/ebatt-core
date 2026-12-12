// @vitest-environment jsdom
/**
 * EBATT-728 Sprint 7 — the add-invitations form (spec §3 step 5, §4.5, §4.6, amendments A8, A12,
 * A13; plan §19.4 Phase 6). Only `sendOperatorRequest` is replaced inside the real `operator-api`
 * module, so every asserted request is the shipped builder's output (the gate-checklist.test.tsx:16-21
 * shape). Fixtures are full `InterviewCohort` objects with fixed timestamps; a pending call is a
 * hand-resolved promise, and no timers are used.
 * From Sprint 8: onAdded fires once per stored add (plan §20).
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ send: vi.fn() }));
const onAdded = vi.fn();

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

import InvitationAddForm, {
  INVITATION_LINES_LABEL, REGISTRATION_NO_INVITATIONS, invitationsAddedText,
} from "@/components/admin-interviews/InvitationAddForm";
import { createInvitationsRequest, invitationBatchBody } from "@/lib/interviews/operator-api";
import { INTERVIEW_CHANNEL_ROLES } from "@/lib/interviews/vocab";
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
const CLOSED: InterviewCohort = { ...INVITED, status: "closed" };
const REGISTRATION: InterviewCohort = {
  ...INVITED,
  kind: "registration_users",
  guideId: "NS",
  name: "Sign-ups 1",
};

function ok(result: unknown = { invitations: [] }) {
  return { ok: true as const, status: 201, result };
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

function renderForm(cohort: InterviewCohort = INVITED) {
  return render(<InvitationAddForm cohort={cohort} onAdded={onAdded} />);
}

function textbox(): HTMLElement {
  return screen.getByLabelText(INVITATION_LINES_LABEL);
}

function submitButton(): HTMLElement {
  return screen.getByRole("button", { name: "Add invitations" });
}

/** The body invitationBatchBody builds, for the request-equality assertions. */
function batchBody(text: string, role: (typeof INTERVIEW_CHANNEL_ROLES)[number]) {
  const outcome = invitationBatchBody(text, role);
  if (!outcome.ok) throw new Error(`fixture refused: ${outcome.message}`);
  return outcome.body;
}

beforeEach(() => {
  api.send.mockReset();
  onAdded.mockReset();
});

afterEach(cleanup);

describe("EBATT-728 Sprint 7 — the add-invitations form", () => {
  it("case 1: renders the heading, box, role list and a disabled button; sends nothing on mount", () => {
    renderForm();
    expect(screen.getByRole("heading", { name: "Add invitations" })).toBeInTheDocument();
    expect(textbox()).toBeInTheDocument();
    const select = screen.getByRole("combobox", { name: "Channel role for every line" });
    expect(Array.from(select.querySelectorAll("option")).map((option) => option.value))
      .toEqual([...INTERVIEW_CHANNEL_ROLES]);
    expect(submitButton()).toBeDisabled();
    expect(api.send).not.toHaveBeenCalled();

    return userEvent.type(textbox(), "   ").then(() => {
      expect(submitButton()).toBeDisabled();
      expect(api.send).not.toHaveBeenCalled();
    });
  });

  it("case 2: three lines send one batch, then a 201 shows the count and clears the box", async () => {
    api.send.mockResolvedValue(ok());
    const text = "a@x.test, Alice, Org A\nb@x.test, , Org B\nc@x.test, Carol, ";
    renderForm();

    await userEvent.type(textbox(), text);
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Channel role for every line" }), "installer",
    );
    expect(submitButton()).toBeEnabled();
    await userEvent.click(submitButton());

    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send.mock.calls[0][0]).toEqual(createInvitationsRequest("cohort-x", batchBody(text, "installer")));
    expect(await screen.findByRole("status")).toHaveTextContent("Added 3 invitations as draft.");
    expect(textbox()).toHaveValue("");
    expect(onAdded).toHaveBeenCalledTimes(1);
  });

  it("case 3: one line reads 'Added 1 invitation as draft.', and the sentence never claims a send", async () => {
    api.send.mockResolvedValue(ok());
    renderForm();

    await userEvent.type(textbox(), "a@x.test, Alice, Org A");
    await userEvent.click(submitButton());

    expect(await screen.findByRole("status")).toHaveTextContent("Added 1 invitation as draft.");
    for (const count of [1, 2, 50]) {
      expect(invitationsAddedText(count)).not.toMatch(/\bsent\b|email/i);
    }
  });

  it("case 4: the chosen role rides on every row of the body sent", async () => {
    api.send.mockResolvedValue(ok());
    const text = "a@x.test, Alice\nb@x.test, Bob, Org B";
    renderForm();

    await userEvent.type(textbox(), text);
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Channel role for every line" }), "distributor",
    );
    await userEvent.click(submitButton());

    const body = batchBody(text, "distributor");
    expect(body.invitations).toHaveLength(2);
    for (const row of body.invitations) expect(row.channelRole).toBe("distributor");
    expect(api.send.mock.calls[0][0]).toEqual(createInvitationsRequest("cohort-x", body));
  });

  it("case 5: a parser refusal sends nothing and shows its message in an alert", async () => {
    const refusals: [string, string][] = [
      [Array.from({ length: 51 }, (_, index) => `a${index}@x.test`).join("\n"), "At most 50 invitations at a time."],
      ["a@x.test, A, B, C", "Line 1 has more than three fields."],
      ["A@x.test\na@x.test", "a@x.test appears more than once."],
      [", Name", "Line 1 has no email address."],
    ];
    for (const [text, message] of refusals) {
      renderForm();
      await userEvent.type(textbox(), text);
      await userEvent.click(submitButton());
      expect(screen.getByRole("alert")).toHaveTextContent(message);
      expect(api.send).not.toHaveBeenCalled();
      cleanup();
    }
    expect(onAdded).not.toHaveBeenCalled();
  });

  it("case 6: a 409 invitation_exists shows both addresses, keeps the text and shows no status", async () => {
    api.send.mockResolvedValue(fail(
      409, "invitation_exists", "Address already holds a live interview invitation",
      { code: "invitation_exists", emails: ["a@x.test", "b@x.test"] },
    ));
    const text = "a@x.test, Alice\nb@x.test, Bob";
    renderForm();

    await userEvent.type(textbox(), text);
    await userEvent.click(submitButton());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Address already holds a live interview invitation");
    for (const email of ["a@x.test", "b@x.test"]) {
      expect(screen.getByText(email)).toBeInTheDocument();
    }
    expect(textbox()).toHaveValue(text);
    expect(screen.queryByRole("status")).toBeNull();
    expect(onAdded).not.toHaveBeenCalled();
  });

  it("case 7: a 400 lists 'Line 2: not a valid email address' and never echoes the server's detail message", async () => {
    api.send.mockResolvedValue(fail(
      400, "invalid_invitations", "Invalid invitation",
      { issues: [{ path: ["invitations", 1, "email"], message: "Invalid email" }] },
    ));
    renderForm();

    await userEvent.type(textbox(), "a@x.test, Alice\nb@x.test, Bob");
    await userEvent.click(submitButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid invitation");
    expect(screen.getByText("Line 2: not a valid email address")).toBeInTheDocument();
    expect(screen.queryByText("Invalid email")).toBeNull();
    expect(onAdded).not.toHaveBeenCalled();
  });

  it("case 8: a 409 cohort_closed shows the server message only, with no list items", async () => {
    api.send.mockResolvedValue(fail(409, "cohort_closed", "This cohort is closed"));
    renderForm();

    await userEvent.type(textbox(), "a@x.test, Alice");
    await userEvent.click(submitButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("This cohort is closed");
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(onAdded).not.toHaveBeenCalled();
  });

  it("case 9: while the POST is pending the button is disabled and a second submit sends nothing", async () => {
    const pending = deferred<ReturnType<typeof ok>>();
    api.send.mockReturnValue(pending.promise);
    renderForm();

    await userEvent.type(textbox(), "a@x.test, Alice");
    await userEvent.click(submitButton());

    expect(submitButton()).toBeDisabled();
    await userEvent.click(submitButton());
    expect(api.send).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(ok());
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Added 1 invitation as draft.");
  });

  it("case 10: a success clears the alert, and a refusal clears the status line", async () => {
    api.send
      .mockResolvedValueOnce(fail(409, "cohort_closed", "This cohort is closed"))
      .mockResolvedValueOnce(ok());
    renderForm();

    await userEvent.type(textbox(), "a@x.test, Alice");
    await userEvent.click(submitButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("This cohort is closed");

    await userEvent.click(submitButton());
    expect(await screen.findByRole("status")).toHaveTextContent("Added 1 invitation as draft.");
    expect(screen.queryByRole("alert")).toBeNull();

    api.send.mockResolvedValueOnce(fail(409, "cohort_closed", "This cohort is closed"));
    await userEvent.type(textbox(), "b@x.test, Bob");
    await userEvent.click(submitButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("This cohort is closed");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("case 11: a registration cohort gets the §4.5 sentence and no form", () => {
    const { container } = renderForm(REGISTRATION);
    expect(screen.getByText(REGISTRATION_NO_INVITATIONS)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(api.send).not.toHaveBeenCalled();
    expect(container.querySelector("form")).toBeNull();
  });

  it("case 12: a closed cohort renders nothing and sends nothing", () => {
    const { container } = renderForm(CLOSED);
    expect(container).toBeEmptyDOMElement();
    expect(api.send).not.toHaveBeenCalled();
  });

  it("case 13: the class contract — primary submit, token select and a 44 px box", () => {
    renderForm();
    expect(submitButton()).toHaveClass("ui-button", "bg-rim", "min-h-[44px]");
    expect(screen.getByRole("combobox", { name: "Channel role for every line" }))
      .toHaveClass("bg-surface", "min-h-[44px]", "border-rim-hair");
    expect(textbox()).toHaveClass("bg-surface", "min-h-[44px]");
  });
});
