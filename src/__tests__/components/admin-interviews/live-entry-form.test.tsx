// @vitest-environment jsdom
/**
 * EBATT-731 Sprint 5 — the live-entry form (spec §4.5, plan S5.7 cases F1-F18, amendments A1, A2,
 * A5-A8). Only `sendOperatorRequest` is replaced inside the real `operator-api` module (the
 * console-client.test.tsx shape), so every asserted request is the shipped builder's output and the
 * expected body is the shipped `liveEntryBody`'s body. Only `Date` is faked, so promises and
 * user-event keep their real timers. The date input is set with `fireEvent.change` because jsdom's
 * `type="date"` is unreliable under `userEvent.type` keystrokes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import LiveEntryForm, {
  LIVE_ENTRY_CLOSED_TEXT, LIVE_ENTRY_DISCARD_PROMPT, LIVE_ENTRY_INELIGIBLE_TEXT,
  LIVE_ENTRY_LIST_LOST_TEXT, LIVE_ENTRY_READING_TEXT, LIVE_ENTRY_SCREEN_ONLY_TEXT,
} from "@/components/admin-interviews/LiveEntryForm";
import {
  LIVE_ENTRY_UNCERTAIN_TEXT, LIVE_ENTRY_UNCONFIRMED_TEXT,
} from "@/components/admin-interviews/useLiveEntrySubmit";
import {
  LIVE_ENTRY_CONSENT_VERSION,
  emptyLiveEntryRespondent, gateRequest, liveEntryAttestationText, liveEntryBankRequest,
  liveEntryBody, liveEntryConsentNoticeText, liveEntryRecordedText, liveEntryRequest,
  type LiveEntryAnswerDraft, type LiveEntryBody, type LiveEntryRespondentDraft,
  type LiveEntryResult, type OperatorRequest,
} from "@/lib/interviews/operator-api";
import type { InterviewCohort } from "@/lib/interviews/types";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

const TODAY = "2026-11-17";
const A4_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
] as const;
const A3_IDS = ["A3.01", "A3.02", "A3.03"] as const;
const DECLINED_QUESTION_ID = "A4.06";

const COHORT_A: InterviewCohort = {
  id: "cohort-a",
  kind: "invited",
  guideId: "A4",
  name: "Installers A",
  aiEnabled: true,
  status: "open",
  notes: null,
  createdBy: "user-1",
  createdAt: "2026-11-01T09:00:00Z",
  updatedAt: "2026-11-01T09:00:00Z",
  closedAt: null,
};
const COHORT_A3: InterviewCohort = { ...COHORT_A, id: "cohort-a3", guideId: "A3", name: "Installers A3" };
const COHORT_CLOSED: InterviewCohort = { ...COHORT_A, id: "cohort-closed", status: "closed" };
const COHORT_REGISTRATION: InterviewCohort = {
  ...COHORT_A, id: "cohort-ns", kind: "registration_users", guideId: "NS", name: "Sign-ups",
};

function questionRows(ids: readonly string[]) {
  return ids.map((id, index) => ({ id, order: index + 1, rev: 1, text: `Question ${id}`, core: true }));
}

function bankReply(guideId: "A4" | "A3", ids: readonly string[]) {
  return {
    ok: true as const,
    status: 200,
    result: {
      view: "respondent",
      guideId,
      version: guideId === "A4" ? "A4@2" : "A3@1",
      artefacts: null,
      contentStatus: "draft",
      questions: questionRows(ids),
    },
  };
}

function gateReply(version = "consent@1", legalStatus = "draft") {
  return { ok: true as const, status: 200, result: { consentText: { version, legalStatus } } };
}

const REFUSAL = (message: string, status: number, code: string | null, details = {}) =>
  ({ ok: false as const, status, code, message, details });

/** The default path router: the two reads by their shipped paths; a POST is the caller's business. */
function routeReply(request: OperatorRequest): unknown {
  if (request.path === liveEntryBankRequest("A4").path) return bankReply("A4", A4_IDS);
  if (request.path === liveEntryBankRequest("A3").path) return bankReply("A3", A3_IDS);
  if (request.path.endsWith("/gate")) return gateReply();
  return REFUSAL("Unexpected request", 404, null);
}

/** A promise the test settles, so a pending POST can be asserted before it answers. */
function deferred(): { promise: Promise<unknown>; resolve: (value: unknown) => void } {
  let resolve: (value: unknown) => void = () => undefined;
  const promise = new Promise<unknown>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function sent(): OperatorRequest[] {
  return api.send.mock.calls.map(([request]) => request as OperatorRequest);
}
const posts = (): OperatorRequest[] => sent().filter((request) => request.init.method === "POST");
const bankReads = (guide: "A4" | "A3"): OperatorRequest[] =>
  sent().filter((request) => request.path === liveEntryBankRequest(guide).path);
const gateReads = (): OperatorRequest[] => sent().filter((request) => request.path.endsWith("/gate"));

/** Wait until both reads have returned and both fieldsets render. */
async function rendered(): Promise<void> {
  await screen.findByLabelText("Person");
}

/** "Who was interviewed" as the respondent fieldset takes it. */
async function fillRespondent(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.type(screen.getByLabelText("Person"), "Pat Lee");
  await user.type(screen.getByLabelText("Organisation"), "Volt Co");
  await user.type(screen.getByLabelText(/Email \(optional\)/), "  PAT.Lee@Example.COM  ");
  await user.selectOptions(screen.getByLabelText("Channel role"), "installer");
  await user.click(screen.getByLabelText("solar hybrid"));
  fireEvent.change(screen.getByLabelText("Date of the interview"), { target: { value: "2026-11-01" } });
  await user.selectOptions(screen.getByLabelText("How it was held"), "phone");
  await user.type(screen.getByLabelText(/Who was present/), "Ann");
  await user.selectOptions(screen.getByLabelText("How the notice was given"), "read_aloud");
  fireEvent.change(screen.getByLabelText("Date the notice was given"), { target: { value: "2026-11-01" } });
}

/** Every A4 row: answered with text, except the declined one. */
function answerAll(declinedId: string = DECLINED_QUESTION_ID): void {
  A4_IDS.forEach((id, index) => {
    if (id === declinedId) {
      fireEvent.change(screen.getByLabelText(`Disposition for ${id}`), { target: { value: "declined" } });
    } else {
      fireEvent.change(screen.getByLabelText(`Answer to ${id}`), {
        target: { value: `RA synthetic answer ${index + 1}` },
      });
    }
  });
}

const EXPECTED_RESPONDENT: LiveEntryRespondentDraft = {
  ...emptyLiveEntryRespondent(),
  personName: "Pat Lee",
  organisationName: "Volt Co",
  email: "  PAT.Lee@Example.COM  ",
  channelRole: "installer",
  sectors: ["solar_hybrid"],
  date: "2026-11-01",
  medium: "phone",
  presentNames: "Ann",
  noticeGivenMethod: "read_aloud",
  noticeGivenDate: "2026-11-01",
  attested: true,
};

function expectedAnswers(): Record<string, LiveEntryAnswerDraft> {
  const answers: Record<string, LiveEntryAnswerDraft> = {};
  A4_IDS.forEach((id, index) => {
    answers[id] = id === DECLINED_QUESTION_ID
      ? { disposition: "declined", text: "" }
      : { disposition: "answered", text: `RA synthetic answer ${index + 1}` };
  });
  return answers;
}

/** The body the filled form must send, built by the shipped helper from the same drafts. */
function expectedRequest(): OperatorRequest {
  const outcome = liveEntryBody({
    cohortId: COHORT_A.id,
    guideId: "A4",
    consentTextVersion: LIVE_ENTRY_CONSENT_VERSION,
    today: TODAY,
    respondent: EXPECTED_RESPONDENT,
    questionIds: A4_IDS,
    answers: expectedAnswers(),
  });
  if (!outcome.ok) throw new Error(`liveEntryBody refused: ${outcome.message}`);
  return liveEntryRequest(outcome.body as LiveEntryBody);
}

const RECORDED_RESULT = {
  responseId: "ires_731",
  source: "operator_entry",
  consentMethod: "operator_attested",
  status: "complete",
  guideId: "A4",
  bankVersion: "A4@2",
  answerCount: 12,
} as unknown as LiveEntryResult;

/** Fill the whole form and press submit; returns the deferred POST the test settles. */
async function completeAndSubmit(
  user: ReturnType<typeof userEvent.setup>,
  cohort: InterviewCohort = COHORT_A,
): Promise<ReturnType<typeof deferred>> {
  render(<LiveEntryForm cohort={cohort} />);
  await rendered();
  await fillRespondent(user);
  answerAll();
  await user.click(screen.getByLabelText(liveEntryAttestationText()));
  const post = deferred();
  api.send.mockImplementation(async (request: OperatorRequest) =>
    (request.init.method === "POST" ? post.promise : routeReply(request)));
  await user.click(screen.getByRole("button", { name: "Record interview" }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  return post;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 17, 12, 0, 0));
  api.send.mockReset();
  api.send.mockImplementation(async (request: OperatorRequest) => routeReply(request));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("EBATT-731 Sprint 5 — LiveEntryForm", () => {
  it("F1: null, registration and closed cohorts show the ineligible sentence and send nothing", async () => {
    for (const cohort of [null, COHORT_REGISTRATION, COHORT_CLOSED]) {
      render(<LiveEntryForm cohort={cohort} />);
      expect(screen.getByRole("heading", { name: "Record an interview" })).toBeInTheDocument();
      expect(screen.getByText(LIVE_ENTRY_INELIGIBLE_TEXT)).toBeInTheDocument();
      expect(screen.queryByLabelText("Person")).toBeNull();
      cleanup();
    }
    expect(api.send).not.toHaveBeenCalled();
  });

  it("F2: A1 — the first non-null cohort decides, and a later open cohort does not reopen it", async () => {
    const { rerender } = render(<LiveEntryForm cohort={null} />);
    expect(screen.getByText(LIVE_ENTRY_INELIGIBLE_TEXT)).toBeInTheDocument();
    rerender(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    expect(screen.getByLabelText("Person")).toBeInTheDocument();
    cleanup();

    api.send.mockReset();
    api.send.mockImplementation(async (request: OperatorRequest) => routeReply(request));
    const second = render(<LiveEntryForm cohort={COHORT_CLOSED} />);
    expect(screen.getByText(LIVE_ENTRY_INELIGIBLE_TEXT)).toBeInTheDocument();
    second.rerender(<LiveEntryForm cohort={COHORT_A} />);
    expect(screen.getByText(LIVE_ENTRY_INELIGIBLE_TEXT)).toBeInTheDocument();
    expect(screen.queryByLabelText("Person")).toBeNull();
    expect(api.send).not.toHaveBeenCalled();
  });

  it("F3: mount reads exactly the A4 bank and the cohort gate, renders 12 rows and the screen-only line", async () => {
    render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    expect(sent()).toHaveLength(2);
    expect(sent()).toContainEqual(liveEntryBankRequest("A4"));
    expect(sent()).toContainEqual(gateRequest(COHORT_A.id));
    expect(screen.getByText("12 of 12 · CC.01")).toBeInTheDocument();
    expect(screen.getByText("1 of 12 · A4.01")).toBeInTheDocument();
    expect(screen.getByText(LIVE_ENTRY_SCREEN_ONLY_TEXT)).toBeInTheDocument();
  });

  it("F4: the guide picker offers A1-A7 without NS and starts at the cohort's guide", async () => {
    render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    const select = screen.getByLabelText("Guide");
    const values = within(select).getAllByRole("option").map((option) => (option as HTMLOptionElement).value);
    expect(values).toEqual(["A1", "A2", "A3", "A4", "A5", "A6", "A7"]);
    expect(select).toHaveValue("A4");
    cleanup();

    api.send.mockReset();
    api.send.mockImplementation(async (request: OperatorRequest) => routeReply(request));
    render(<LiveEntryForm cohort={COHORT_A3} />);
    await rendered();
    expect(screen.getByLabelText("Guide")).toHaveValue("A3");
  });

  it("F5: a guide change with no typed answer asks nothing and re-reads bank and gate", async () => {
    const confirm = vi.spyOn(window, "confirm");
    render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    await userEvent.setup().selectOptions(screen.getByLabelText("Guide"), "A3");

    expect(confirm).not.toHaveBeenCalled();
    await waitFor(() => expect(bankReads("A3")).toHaveLength(1));
    expect(gateReads()).toHaveLength(2);
    expect(await screen.findByText("3 of 3 · A3.03")).toBeInTheDocument();
    expect(screen.queryByText("1 of 12 · A4.01")).toBeNull();
  });

  it("F6: A1 — a guide change with typed answers asks first and honours the answer", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    fireEvent.change(screen.getByLabelText("Answer to A4.01"), { target: { value: "RA typed answer" } });

    await user.selectOptions(screen.getByLabelText("Guide"), "A3");
    expect(confirm).toHaveBeenCalledWith(LIVE_ENTRY_DISCARD_PROMPT);
    expect(screen.getByLabelText("Guide")).toHaveValue("A4");
    expect(bankReads("A3")).toHaveLength(0);
    expect(screen.getByLabelText("Answer to A4.01")).toHaveValue("RA typed answer");

    confirm.mockReturnValue(true);
    await user.selectOptions(screen.getByLabelText("Guide"), "A3");
    await screen.findByText("3 of 3 · A3.03");
    expect(bankReads("A3")).toHaveLength(1);
    expect(screen.queryByLabelText("Answer to A4.01")).toBeNull();
  });

  it("F7: A8 — a pending read shows the placeholder; a refused read shows an alert and no body", async () => {
    api.send.mockImplementation(() => new Promise(() => undefined));
    render(<LiveEntryForm cohort={COHORT_A} />);
    expect(screen.getByText(LIVE_ENTRY_READING_TEXT)).toBeInTheDocument();
    expect(screen.queryByLabelText("Person")).toBeNull();
    cleanup();

    api.send.mockReset();
    api.send.mockImplementation(async (request: OperatorRequest) =>
      (request.path === liveEntryBankRequest("A4").path ? REFUSAL("Forbidden", 403, null) : gateReply()));
    render(<LiveEntryForm cohort={COHORT_A} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
    expect(screen.queryByText(LIVE_ENTRY_READING_TEXT)).toBeNull();
    expect(screen.queryByText("Who was interviewed")).toBeNull();
    expect(screen.getByRole("button", { name: "Record interview" })).toBeDisabled();
    cleanup();

    api.send.mockReset();
    api.send.mockImplementation(async (request: OperatorRequest) =>
      (request.path.endsWith("/gate") ? REFUSAL("Forbidden", 403, null) : bankReply("A4", A4_IDS)));
    render(<LiveEntryForm cohort={COHORT_A} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
    expect(screen.queryByText(LIVE_ENTRY_READING_TEXT)).toBeNull();
    expect(screen.queryByText("Who was interviewed")).toBeNull();
    expect(screen.getByRole("button", { name: "Record interview" })).toBeDisabled();
  });

  it("F8: the submit button is disabled until the attestation is ticked", async () => {
    render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    const button = screen.getByRole("button", { name: "Record interview" });
    expect(button).toBeDisabled();
    await userEvent.setup().click(screen.getByLabelText(liveEntryAttestationText()));
    expect(button).toBeEnabled();
  });

  it("F9: A2 — the draft notice renders for a draft status and not for an approved one", async () => {
    api.send.mockImplementation(async (request: OperatorRequest) =>
      (request.path.endsWith("/gate") ? gateReply("consent@1", "draft") : bankReply("A4", A4_IDS)));
    render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    expect(screen.getByText(liveEntryConsentNoticeText({ version: "consent@1", legalStatus: "draft" })!))
      .toBeInTheDocument();
    cleanup();

    api.send.mockReset();
    api.send.mockImplementation(async (request: OperatorRequest) =>
      (request.path.endsWith("/gate") ? gateReply("consent@1", "approved") : bankReply("A4", A4_IDS)));
    render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    expect(liveEntryConsentNoticeText({ version: "consent@1", legalStatus: "approved" })).toBeNull();
    expect(screen.queryByText(/not approved by legal review/)).toBeNull();
  });

  it("F10: only the attestation ticked — the role sentence shows and no POST is sent", async () => {
    const user = userEvent.setup();
    render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    await user.click(screen.getByLabelText(liveEntryAttestationText()));
    await user.click(screen.getByRole("button", { name: "Record interview" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Choose the person's channel role.");
    expect(posts()).toHaveLength(0);
    expect(screen.queryByText(LIVE_ENTRY_READING_TEXT)).toBeNull();
  });

  it("F11: A6 — a complete entry sends exactly the liveEntryBody request once and locks the form", async () => {
    const user = userEvent.setup();
    const post = await completeAndSubmit(user);

    expect(posts()).toHaveLength(1);
    expect(posts()[0]).toEqual(expectedRequest());
    expect(JSON.parse(posts()[0].init.body as string).respondent.email).toBe("pat.lee@example.com");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "Record interview" })).toBeDisabled();
    expect(screen.getByLabelText("Guide")).toBeDisabled();

    const form = screen.getByRole("button", { name: "Record interview" }).closest("form");
    expect(form).not.toBeNull();
    fireEvent.submit(form!);
    await Promise.resolve();
    expect(posts()).toHaveLength(1);
    expect(post.promise).toBeInstanceOf(Promise);
  });

  it("F12: a 201 shows liveEntryRecordedText and clears the respondent and the attestation", async () => {
    const user = userEvent.setup();
    const post = await completeAndSubmit(user);
    await act(async () => {
      post.resolve({ ok: true, status: 201, result: RECORDED_RESULT });
    });

    expect(await screen.findByRole("status")).toHaveTextContent(liveEntryRecordedText(RECORDED_RESULT));
    expect(screen.getByLabelText("Person")).toHaveValue("");
    expect(screen.getByLabelText(liveEntryAttestationText())).not.toBeChecked();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("F13: a 400 core_question_missing names the question and keeps every typed value", async () => {
    const user = userEvent.setup();
    const post = await completeAndSubmit(user);
    await act(async () => {
      post.resolve(REFUSAL("Every core question of the guide needs a disposition", 400,
        "core_question_missing", { code: "core_question_missing", questionIds: ["A4.05"] }));
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/A4\.05$/);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByLabelText("Person")).toHaveValue("Pat Lee");
    expect(screen.getByLabelText("Answer to A4.01")).toHaveValue("RA synthetic answer 1");
    expect(screen.getByLabelText(liveEntryAttestationText())).toBeChecked();
    expect(screen.queryByText(LIVE_ENTRY_READING_TEXT)).toBeNull();
  });

  it("F14: a 2xx that is not 201 shows the unconfirmed sentence and no status", async () => {
    const user = userEvent.setup();
    const post = await completeAndSubmit(user);
    await act(async () => {
      post.resolve({ ok: true, status: 200, result: RECORDED_RESULT });
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(LIVE_ENTRY_UNCONFIRMED_TEXT);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByLabelText("Person")).toHaveValue("Pat Lee");
    expect(screen.queryByText(LIVE_ENTRY_READING_TEXT)).toBeNull();
  });

  it("F15: A6 — status 0 and 503 both show the uncertain sentence and keep the drafts", async () => {
    for (const status of [0, 503]) {
      api.send.mockReset();
      api.send.mockImplementation(async (request: OperatorRequest) => routeReply(request));
      const user = userEvent.setup();
      const post = await completeAndSubmit(user);
      await act(async () => {
        post.resolve(REFUSAL("", status, null));
      });
      expect(await screen.findByRole("alert")).toHaveTextContent(LIVE_ENTRY_UNCERTAIN_TEXT);
      expect(screen.getByLabelText("Person")).toHaveValue("Pat Lee");
      expect(screen.queryByText(LIVE_ENTRY_READING_TEXT)).toBeNull();
      cleanup();
    }
  });

  it("F16: A7 — a 409 consent change re-reads the gate only and unticks; a closed cohort keeps all", async () => {
    const user = userEvent.setup();
    const post = await completeAndSubmit(user);
    await act(async () => {
      post.resolve(REFUSAL("The consent notice has changed", 409,
        "consent_text_changed", { code: "consent_text_changed" }));
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("The consent notice has changed");
    await waitFor(() => expect(gateReads()).toHaveLength(2));
    expect(bankReads("A4")).toHaveLength(1);
    expect(screen.getByLabelText(liveEntryAttestationText())).not.toBeChecked();
    expect(screen.getByLabelText("Person")).toHaveValue("Pat Lee");
    expect(screen.getByLabelText("Answer to A4.01")).toHaveValue("RA synthetic answer 1");
    cleanup();

    api.send.mockReset();
    api.send.mockImplementation(async (request: OperatorRequest) => routeReply(request));
    const second = await completeAndSubmit(userEvent.setup());
    await act(async () => {
      second.resolve(REFUSAL("The cohort is closed", 409, "cohort_closed", { code: "cohort_closed" }));
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("The cohort is closed");
    expect(gateReads()).toHaveLength(1);
    expect(screen.getByLabelText(liveEntryAttestationText())).toBeChecked();
    expect(screen.getByLabelText("Person")).toHaveValue("Pat Lee");
  });

  it("F17: A1 — a lost list or a closed cohort warns above the kept panel and drafts", async () => {
    const { rerender } = render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    fireEvent.change(screen.getByLabelText("Answer to A4.01"), { target: { value: "RA typed answer" } });

    rerender(<LiveEntryForm cohort={null} />);
    expect(screen.getByText(LIVE_ENTRY_LIST_LOST_TEXT)).toBeInTheDocument();
    expect(screen.getByLabelText("Answer to A4.01")).toHaveValue("RA typed answer");

    rerender(<LiveEntryForm cohort={COHORT_CLOSED} />);
    expect(screen.getByText(LIVE_ENTRY_CLOSED_TEXT)).toBeInTheDocument();
    expect(screen.getByLabelText("Person")).toHaveValue("");
    expect(screen.getByLabelText("Answer to A4.01")).toHaveValue("RA typed answer");
  });

  it("F18: A5 — an invalid_body 400 reads the plain sentence, never a value", async () => {
    const user = userEvent.setup();
    const post = await completeAndSubmit(user);
    await act(async () => {
      post.resolve(REFUSAL("Invalid request body", 400, "invalid_body",
        { code: "invalid_body", fields: ["respondent.sectors"] }));
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Name at least one sector or the other sector.");
    expect(alert).not.toHaveTextContent("Sectors");
    expect(screen.queryByText(LIVE_ENTRY_READING_TEXT)).toBeNull();
  });

  it("F19: Record interview and Person carry the EBATT-827 kit class contract", async () => {
    render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    const record = screen.getByRole("button", { name: "Record interview" });
    expect(record).toHaveClass("ui-button");
    expect(record).toHaveClass("min-h-[44px]");
    expect(screen.getByLabelText("Person")).toHaveClass("min-h-[44px]");
  });

  it("F21: C5 — a missing notice method or date is a plain sentence and sends no POST", async () => {
    const user = userEvent.setup();
    render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    await fillRespondent(user);
    await user.selectOptions(screen.getByLabelText("How the notice was given"), "");
    fireEvent.change(screen.getByLabelText("Date the notice was given"), { target: { value: "" } });
    answerAll();
    await user.click(screen.getByLabelText(liveEntryAttestationText()));

    const press = async (): Promise<void> => {
      await user.click(screen.getByRole("button", { name: "Record interview" }));
    };
    await press();
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose how you gave the consent notice.");
    expect(posts()).toHaveLength(0);

    await user.selectOptions(screen.getByLabelText("How the notice was given"), "emailed");
    await press();
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter the date you gave the consent notice.");
    expect(posts()).toHaveLength(0);

    // The date input's max is today, so a future date is blocked by the browser control itself;
    // the "cannot be after today" sentence is the library-level check (operator-entry-api case 6).
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Date the notice was given"), { target: { value: "2026-11-01" } });
    });
    await press();
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(JSON.parse(posts()[0].init.body as string).noticeGiven)
      .toEqual({ method: "emailed", date: "2026-11-01" });
  });

  it("F20: #2685 — the role refusal clears when a role is chosen, and the next press records", async () => {
    const user = userEvent.setup();
    render(<LiveEntryForm cohort={COHORT_A} />);
    await rendered();
    await fillRespondent(user);
    await user.selectOptions(screen.getByLabelText("Channel role"), "");
    answerAll();
    await user.click(screen.getByLabelText(liveEntryAttestationText()));

    const post = deferred();
    api.send.mockImplementation(async (request: OperatorRequest) =>
      (request.init.method === "POST" ? post.promise : routeReply(request)));

    await user.click(screen.getByRole("button", { name: "Record interview" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose the person's channel role.");
    expect(posts()).toHaveLength(0);

    await user.selectOptions(screen.getByLabelText("Channel role"), "installer");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Record interview" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toEqual(expectedRequest());
    expect(JSON.parse(posts()[0].init.body as string).respondent.channelRole).toBe("installer");

    await act(async () => {
      post.resolve({ ok: true, status: 201, result: RECORDED_RESULT });
    });
    expect(await screen.findByRole("status")).toHaveTextContent(liveEntryRecordedText(RECORDED_RESULT));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
