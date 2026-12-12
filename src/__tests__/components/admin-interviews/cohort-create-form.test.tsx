// @vitest-environment jsdom
/**
 * EBATT-728 Sprint 3 — the create-cohort form (spec §4.3, Sprint 3 tests 1-4, amendments A2, A12;
 * plan §14.3 5b).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * request is the shipped builder's output (the console-client.test.tsx:14-25 shape). Fixture cohorts
 * are full `InterviewCohort` objects with fixed timestamps, so nothing depends on the clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

import CohortCreateForm from "@/components/admin-interviews/CohortCreateForm";
import {
  OPERATOR_AI_UNRELEASED_NOTE, cohortCreateBody, createCohortRequest,
} from "@/lib/interviews/operator-api";
import { INTERVIEW_AI_SCRIPT_NOTE } from "@/lib/interviews/vocab";
import type { InterviewCohort } from "@/lib/interviews/types";

const CREATED: InterviewCohort = {
  id: "cohort-c",
  kind: "invited",
  guideId: "A4",
  name: "Installers 1",
  aiEnabled: true,
  status: "open",
  notes: null,
  createdBy: "user-1",
  createdAt: "2026-11-03T09:00:00Z",
  updatedAt: "2026-11-03T09:00:00Z",
  closedAt: null,
};

const AI_LABEL = "Enable the AI interviewer for this cohort";
const UNRELEASED_CLAIM = /\bAI[^.]*\b(on|live|active)\b/i;

function createdOk(cohort: InterviewCohort) {
  return { ok: true as const, status: 201, result: { cohort } };
}

beforeEach(() => {
  api.send.mockReset();
});

afterEach(cleanup);

describe("EBATT-728 Sprint 3 — CohortCreateForm", () => {
  it("case 1: an invited A4 cohort with AI ticked sends the builder's body and hands the stored cohort up", async () => {
    const onCreated = vi.fn();
    api.send.mockResolvedValue(createdOk(CREATED));
    render(<CohortCreateForm onCreated={onCreated} aiModeReleased={false} />);

    await userEvent.selectOptions(screen.getByLabelText("Guide"), "A4");
    await userEvent.type(screen.getByLabelText("Name"), "Installers 1");
    await userEvent.click(screen.getByLabelText(AI_LABEL));
    await userEvent.click(screen.getByRole("button", { name: "Create cohort" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send.mock.calls[0][0]).toEqual(createCohortRequest(
      cohortCreateBody({ kind: "invited", guideId: "A4", name: "Installers 1", aiEnabled: true }),
    ));
    expect(onCreated).toHaveBeenCalledWith(CREATED);
  });

  it("case 2: a registration kind fixes the guide to NS, hides the AI box and sends no AI interviewer", async () => {
    for (const kind of ["registration_users", "registration_vendors"] as const) {
      const onCreated = vi.fn();
      api.send.mockReset();
      api.send.mockResolvedValue(createdOk({ ...CREATED, kind, guideId: "NS", name: "Sign-ups 1" }));
      render(<CohortCreateForm onCreated={onCreated} aiModeReleased={false} />);

      await userEvent.selectOptions(screen.getByLabelText("Kind"), kind);
      const guide = screen.getByLabelText("Guide");
      expect(within(guide).getAllByRole("option").map((option) => option.textContent)).toEqual(["NS"]);
      expect(screen.queryByLabelText(AI_LABEL)).toBeNull();

      await userEvent.type(screen.getByLabelText("Name"), "Sign-ups 1");
      await userEvent.click(screen.getByRole("button", { name: "Create cohort" }));

      await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
      expect(api.send.mock.calls[0][0]).toEqual(createCohortRequest(
        cohortCreateBody({ kind, guideId: "A1", name: "Sign-ups 1", aiEnabled: false }),
      ));
      cleanup();
    }
  });

  it("case 3: a 409 shows the server's message, creates nothing and keeps the typed name", async () => {
    const onCreated = vi.fn();
    const message = "An open cohort of this registration kind already exists; close it first";
    api.send.mockResolvedValue({
      ok: false, status: 409, code: "registration_cohort_open", message,
      details: { code: "registration_cohort_open" },
    });
    render(<CohortCreateForm onCreated={onCreated} aiModeReleased={false} />);

    await userEvent.selectOptions(screen.getByLabelText("Kind"), "registration_users");
    await userEvent.type(screen.getByLabelText("Name"), "Sign-ups 1");
    await userEvent.click(screen.getByRole("button", { name: "Create cohort" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Name")).toHaveValue("Sign-ups 1");
  });

  it("case 4: submit is disabled for an empty or blank name and enabled once it has a letter", async () => {
    api.send.mockResolvedValue(createdOk(CREATED));
    render(<CohortCreateForm onCreated={vi.fn()} aiModeReleased={false} />);

    const button = screen.getByRole("button", { name: "Create cohort" });
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Name"), "   ");
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Name"), "I");
    expect(button).toBeEnabled();
  });

  it("case 5: the name input carries the route's 120-character limit", () => {
    render(<CohortCreateForm onCreated={vi.fn()} aiModeReleased={false} />);
    expect(screen.getByLabelText("Name")).toHaveAttribute("maxLength", "120");
  });

  it("case 6: A2 — the unreleased note shows while unreleased and the script note once released", async () => {
    const { unmount } = render(<CohortCreateForm onCreated={vi.fn()} aiModeReleased={false} />);
    expect(screen.getByText(OPERATOR_AI_UNRELEASED_NOTE)).toBeInTheDocument();
    expect(screen.queryByText(INTERVIEW_AI_SCRIPT_NOTE)).toBeNull();
    expect(screen.getByRole("form", { name: "New cohort" }).textContent ?? "").not.toMatch(UNRELEASED_CLAIM);
    unmount();

    render(<CohortCreateForm onCreated={vi.fn()} aiModeReleased />);
    expect(screen.queryByText(OPERATOR_AI_UNRELEASED_NOTE)).toBeNull();
    expect(screen.getByText(INTERVIEW_AI_SCRIPT_NOTE)).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "New cohort" }).textContent ?? "").not.toMatch(UNRELEASED_CLAIM);
  });

  it("case 7: the kind and invited-guide options read the stored vocabularies", async () => {
    render(<CohortCreateForm onCreated={vi.fn()} aiModeReleased={false} />);

    expect(within(screen.getByLabelText("Kind")).getAllByRole("option").map((option) => option.textContent))
      .toEqual(["Invited", "Registration (users)", "Registration (vendors)"]);
    expect(within(screen.getByLabelText("Guide")).getAllByRole("option").map((option) => option.textContent))
      .toEqual(["A1", "A2", "A3", "A4", "A5", "A6", "A7"]);
  });

  it("case 8: the button stays disabled while the create is pending, and the name clears on a 201", async () => {
    let resolveSend: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      resolveSend = resolve;
    });
    api.send.mockReturnValueOnce(pending);
    const onCreated = vi.fn();
    render(<CohortCreateForm onCreated={onCreated} aiModeReleased={false} />);

    const nameInput = screen.getByLabelText("Name");
    await userEvent.type(nameInput, "Installers 1");
    const button = screen.getByRole("button", { name: "Create cohort" });
    await userEvent.click(button);
    expect(button).toBeDisabled();

    resolveSend(createdOk(CREATED));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(CREATED));
    await waitFor(() => expect(nameInput).toHaveValue(""));
    expect(button).toBeDisabled();
  });

  it("case 9: the class contract — primary submit, token field and a 44 px choice row", () => {
    render(<CohortCreateForm onCreated={vi.fn()} aiModeReleased={false} />);
    expect(screen.getByRole("button", { name: "Create cohort" }))
      .toHaveClass("ui-button", "bg-rim", "min-h-[44px]");
    expect(screen.getByLabelText("Kind")).toHaveClass("bg-surface", "min-h-[44px]", "border-rim-hair");
    expect(screen.getByLabelText("Name")).toHaveClass("bg-surface", "min-h-[44px]");
    expect(screen.getByLabelText(AI_LABEL).closest("label")).toHaveClass("min-h-11");
    expect(screen.getByLabelText(AI_LABEL)).toHaveClass("accent-rim");
  });
});
