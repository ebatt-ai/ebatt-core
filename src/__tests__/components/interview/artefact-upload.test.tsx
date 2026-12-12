// @vitest-environment jsdom
/**
 * EBATT-727 Sprint 5, SPEC §5 Sprint 5 cases 1-11 plus plan cases 9a, 16 and 17 (plan S5.3): the
 * upload panel's hidden states, its asked/redaction/type lines, the file input's accept list, the
 * disabled-until-confirmed rule, the size refusal, the exact multipart body, "Uploaded" only after
 * the 201, the three DELETE notes, the description limit mirror, and every pinned string.
 *
 * `sendInterviewRequest` is the only replaced member (the `interview-client.test.tsx` idiom), so
 * the real request builders run and the test inspects the `InterviewRequest` the panel passes in.
 * Every expected string is written out here, never derived from the component (A11(f)).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import type { InterviewCall, InterviewRequest } from "@/lib/interviews/interview-api";
import type {
  ArtefactDeleteResult, ArtefactListResult, RespondentArtefactView,
} from "@/lib/interviews/artefact-bodies";
import { ARTEFACT_DESCRIPTION_MAX_CHARS } from "@/lib/interviews/artefact-bodies";

const api = vi.hoisted(() => ({ sendInterviewRequest: vi.fn() }));

vi.mock("@/lib/interviews/interview-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/interview-api")>();
  return { ...actual, sendInterviewRequest: api.sendInterviewRequest };
});

import ArtefactUpload, {
  CONFIRM_LABEL, PANEL_HEADING, REDACT_NOTE, TYPES_NOTE, TOO_LARGE, UPLOADED_PREFIX,
} from "@/components/interview/ArtefactUpload";
import { PENDING_NOTE, REMOVED_NOTE, REMOVE_LABEL } from "@/components/interview/ArtefactFiles";

const ASKED = "a recent proposal (redacted), a supplier price page, one off-grid sizing calculation (redacted).";
const HIDDEN_MESSAGE = "You did not choose to upload files for this interview";

function fileRow(over: Partial<RespondentArtefactView> = {}): RespondentArtefactView {
  return {
    id: "iart_11111111-1111-1111-1111-111111111111",
    questionId: "A4.03",
    fileName: "quote.pdf",
    contentType: "application/pdf",
    sizeBytes: 2048,
    description: null,
    status: "stored",
    createdAt: "2026-11-16T00:00:00Z",
    ...over,
  };
}

function listResult(over: Partial<ArtefactListResult> = {}): ArtefactListResult {
  return {
    asked: [{ guideId: "A4", artefacts: ASKED }],
    artefacts: [fileRow()],
    limits: { maxBytes: 20 * 1024 * 1024, maxFiles: 20 },
    ...over,
  };
}

function okList(result: ArtefactListResult = listResult()): InterviewCall<ArtefactListResult> {
  return { ok: true, status: 200, result };
}

function refusal(status: number, code: string | null, message: string): InterviewCall<never> {
  return { ok: false, status, code, message, details: {} };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let release: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, resolve: release };
}

function pdf(name = "quote.pdf"): File {
  return new File(["%PDF-1.4"], name, { type: "application/pdf" });
}

/** Render, let the mount GET settle, and return the file input. */
async function renderPanel(questionId: string | null = "A4.03"): Promise<HTMLInputElement> {
  api.sendInterviewRequest.mockResolvedValueOnce(okList());
  render(<ArtefactUpload questionId={questionId} />);
  await screen.findByRole("heading", { name: PANEL_HEADING });
  return screen.getByLabelText("File") as HTMLInputElement;
}

async function chooseAndTick(input: HTMLInputElement, user: ReturnType<typeof userEvent.setup>): Promise<File> {
  const file = pdf();
  await user.upload(input, file);
  await user.click(screen.getByLabelText(CONFIRM_LABEL));
  return file;
}

beforeEach(() => {
  api.sendInterviewRequest.mockReset();
});

afterEach(cleanup);

describe("EBATT-727 Sprint 5 — ArtefactUpload hidden states", () => {
  it("renders nothing for 403 upload_not_consented and for 409 consent_required (case 1)", async () => {
    api.sendInterviewRequest.mockResolvedValueOnce(refusal(403, "upload_not_consented", HIDDEN_MESSAGE));
    const hidden = render(<ArtefactUpload questionId={null} />);
    await act(async () => {});
    expect(hidden.container.innerHTML).toBe("");
    cleanup();

    api.sendInterviewRequest.mockResolvedValueOnce(refusal(409, "consent_required", "Accept the current consent notice first"));
    const consent = render(<ArtefactUpload questionId={null} />);
    await act(async () => {});
    expect(consent.container.innerHTML).toBe("");
  });

  it("shows one role=alert with the server's sentence on a 500, and no upload form (case 3)", async () => {
    api.sendInterviewRequest.mockResolvedValueOnce(refusal(500, null, "The request failed. Reload the page and try again."));
    render(<ArtefactUpload questionId={null} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The request failed. Reload the page and try again.",
    );
    expect(screen.getByRole("heading", { name: PANEL_HEADING })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
    expect(screen.queryByLabelText("File")).toBeNull();
    expect(screen.queryByText(REDACT_NOTE)).toBeNull();
    expect(screen.queryByText(TYPES_NOTE)).toBeNull();
  });

  it("sets no state when it unmounts before the GET answers (case 9a)", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pending = deferred<InterviewCall<ArtefactListResult>>();
    api.sendInterviewRequest.mockReturnValueOnce(pending.promise);
    const { unmount } = render(<ArtefactUpload questionId={null} />);
    unmount();
    pending.resolve(okList());
    await act(async () => {});
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("EBATT-727 Sprint 5 — ArtefactUpload lines and controls", () => {
  it("renders the heading, the asked line, both notes, the accept list and the files (case 2)", async () => {
    api.sendInterviewRequest.mockResolvedValueOnce(okList());
    const { container } = render(<ArtefactUpload questionId="A4.03" />);
    await screen.findByRole("heading", { name: PANEL_HEADING });

    expect(screen.getByText(ASKED)).toBeInTheDocument();
    expect(screen.getByText(REDACT_NOTE)).toBeInTheDocument();
    expect(screen.getByText(TYPES_NOTE)).toBeInTheDocument();
    expect(screen.getByLabelText("File")).toHaveAttribute("accept", ".pdf,.png,.jpg,.jpeg,.webp,.csv,.xlsx,.docx");
    expect(screen.getByText("quote.pdf")).toBeInTheDocument();
    expect(screen.getByText("2 KB")).toBeInTheDocument();
    expect(container.textContent).not.toContain("A4");
    expect(container.textContent).not.toContain("A4.03");
  });

  it("keeps Upload disabled until a file is chosen and the box ticked (case 4)", async () => {
    const user = userEvent.setup();
    const input = await renderPanel();
    const upload = screen.getByRole("button", { name: "Upload" });
    expect(upload).toBeDisabled();

    await user.upload(input, pdf());
    expect(upload).toBeDisabled();

    await user.click(screen.getByLabelText(CONFIRM_LABEL));
    expect(upload).toBeEnabled();
  });

  it("refuses a file one byte over 20 MB and sends no POST (case 5)", async () => {
    const user = userEvent.setup();
    const input = await renderPanel();
    const big = pdf("big.pdf");
    Object.defineProperty(big, "size", { value: 20 * 1024 * 1024 + 1 });
    await user.upload(input, big);

    expect(screen.getByText(TOO_LARGE)).toBeInTheDocument();
    const posts = api.sendInterviewRequest.mock.calls.filter(
      ([request]) => (request as InterviewRequest).init.method === "POST",
    );
    expect(posts).toHaveLength(0);
  });

  it("sends one multipart POST with the file, the question id and the trimmed description (case 6)", async () => {
    const user = userEvent.setup();
    const input = await renderPanel();
    const file = await chooseAndTick(input, user);
    await user.type(screen.getByLabelText("Description (optional)"), "  supplier note  ");
    api.sendInterviewRequest.mockResolvedValueOnce({ ok: true, status: 201, result: fileRow() });
    api.sendInterviewRequest.mockResolvedValueOnce(okList());

    await user.click(screen.getByRole("button", { name: "Upload" }));

    const request = api.sendInterviewRequest.mock.calls[1][0] as InterviewRequest;
    expect(request.path).toBe("/api/v1/interviews/me/artefacts");
    expect(request.init.method).toBe("POST");
    expect(request.init.body).toBeInstanceOf(FormData);
    const form = request.init.body as FormData;
    const sent = form.get("file") as File;
    expect(sent).toBeInstanceOf(File);
    expect(sent.name).toBe(file.name);
    expect(sent.size).toBe(file.size);
    expect(form.get("questionId")).toBe("A4.03");
    expect(form.get("description")).toBe("supplier note");
    expect(form.get("confirmShare")).toBe("true");
  });

  it("says Uploaded only after the 201 and reloads the list (case 7)", async () => {
    const user = userEvent.setup();
    const input = await renderPanel();
    await chooseAndTick(input, user);
    const post = deferred<InterviewCall<RespondentArtefactView>>();
    api.sendInterviewRequest.mockReturnValueOnce(post.promise);
    api.sendInterviewRequest.mockResolvedValueOnce(okList());

    await user.click(screen.getByRole("button", { name: "Upload" }));
    expect(screen.queryByText(/Uploaded/)).toBeNull();

    await act(async () => {
      post.resolve({ ok: true, status: 201, result: fileRow({ fileName: "quarterly.pdf" }) });
    });
    expect(await screen.findByText(`${UPLOADED_PREFIX}quarterly.pdf`)).toBeInTheDocument();
    const gets = api.sendInterviewRequest.mock.calls.filter(
      ([request]) => (request as InterviewRequest).init.method === "GET",
    );
    expect(gets).toHaveLength(2);
  });

  it("shows a 415 refusal with the server's sentence and no Uploaded (case 8)", async () => {
    const user = userEvent.setup();
    const input = await renderPanel();
    await chooseAndTick(input, user);
    api.sendInterviewRequest.mockResolvedValueOnce(refusal(415, "file_type_not_accepted", "That file type is not accepted"));

    await user.click(screen.getByRole("button", { name: "Upload" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That file type is not accepted");
    expect(screen.queryByText(/Uploaded/)).toBeNull();
  });

  it("sends no questionId field when the prop is null (case 11)", async () => {
    const user = userEvent.setup();
    const input = await renderPanel(null);
    await chooseAndTick(input, user);
    api.sendInterviewRequest.mockResolvedValueOnce({ ok: true, status: 201, result: fileRow({ questionId: null }) });
    api.sendInterviewRequest.mockResolvedValueOnce(okList());

    await user.click(screen.getByRole("button", { name: "Upload" }));

    const form = (api.sendInterviewRequest.mock.calls[1][0] as InterviewRequest).init.body as FormData;
    expect(form.get("questionId")).toBeNull();
  });
});

describe("EBATT-727 Sprint 5 — ArtefactFiles list and claims", () => {
  it("writes the description limit from the real constant (case 16)", async () => {
    await renderPanel();
    expect(screen.getByLabelText("Description (optional)"))
      .toHaveAttribute("maxLength", String(ARTEFACT_DESCRIPTION_MAX_CHARS));
  });

  it("reads Deletion pending on a delete_pending row (case 10)", async () => {
    api.sendInterviewRequest.mockResolvedValueOnce(okList(listResult({
      artefacts: [fileRow({ status: "delete_pending" })],
    })));
    render(<ArtefactUpload questionId="A4.03" />);
    expect(await screen.findByText("Deletion pending")).toBeInTheDocument();
  });
});

describe("EBATT-727 Sprint 6 — Remove (case 9)", () => {
  const deleteResult = (over: Partial<ArtefactDeleteResult> = {}): InterviewCall<ArtefactDeleteResult> => ({
    ok: true, status: 200, result: { artefactId: fileRow().id, deleted: true, pendingDeletion: false, ...over },
  });

  it("9a-i: sends one DELETE with the row id, says Removed and reloads", async () => {
    const user = userEvent.setup();
    await renderPanel();
    api.sendInterviewRequest.mockResolvedValueOnce(deleteResult());
    api.sendInterviewRequest.mockResolvedValueOnce(okList(listResult({ artefacts: [] })));

    await user.click(screen.getByRole("button", { name: "Remove quote.pdf" }));

    const request = api.sendInterviewRequest.mock.calls[1][0] as InterviewRequest;
    expect(request.path).toBe("/api/v1/interviews/me/artefacts");
    expect(request.init.method).toBe("DELETE");
    expect(JSON.parse(String(request.init.body))).toEqual({ artefactId: fileRow().id });
    expect(await screen.findByRole("status")).toHaveTextContent(REMOVED_NOTE);
    const gets = api.sendInterviewRequest.mock.calls.filter(
      ([sent]) => (sent as InterviewRequest).init.method === "GET",
    );
    expect(gets).toHaveLength(2);
  });

  it("9a-ii: no note and a disabled button while the DELETE is in flight", async () => {
    const user = userEvent.setup();
    await renderPanel();
    const pending = deferred<InterviewCall<ArtefactDeleteResult>>();
    api.sendInterviewRequest.mockReturnValueOnce(pending.promise);
    api.sendInterviewRequest.mockResolvedValueOnce(okList(listResult({ artefacts: [] })));

    await user.click(screen.getByRole("button", { name: "Remove quote.pdf" }));

    expect(screen.queryByText(REMOVED_NOTE)).toBeNull();
    expect(screen.getByRole("button", { name: "Remove quote.pdf" })).toBeDisabled();

    await act(async () => { pending.resolve(deleteResult()); });
    expect(await screen.findByText(REMOVED_NOTE)).toBeInTheDocument();
  });

  it("9a-iii: a pendingDeletion answer shows PENDING_NOTE and not Removed", async () => {
    const user = userEvent.setup();
    await renderPanel();
    api.sendInterviewRequest.mockResolvedValueOnce(deleteResult({ deleted: false, pendingDeletion: true }));
    api.sendInterviewRequest.mockResolvedValueOnce(okList());

    await user.click(screen.getByRole("button", { name: "Remove quote.pdf" }));

    expect(await screen.findByRole("status")).toHaveTextContent(PENDING_NOTE);
    expect(screen.queryByText(REMOVED_NOTE)).toBeNull();
  });

  it("9a-iv: a refusal prints the server's sentence as one alert and reloads", async () => {
    const user = userEvent.setup();
    await renderPanel();
    api.sendInterviewRequest.mockResolvedValueOnce(
      refusal(404, "artefact_not_found", "That file was not found"),
    );
    api.sendInterviewRequest.mockResolvedValueOnce(okList());

    await user.click(screen.getByRole("button", { name: "Remove quote.pdf" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That file was not found");
    expect(screen.queryByText(REMOVED_NOTE)).toBeNull();
    const gets = api.sendInterviewRequest.mock.calls.filter(
      ([sent]) => (sent as InterviewRequest).init.method === "GET",
    );
    expect(gets).toHaveLength(2);
  });

  it("9a-v: Removed survives a reload that empties the list", async () => {
    const user = userEvent.setup();
    await renderPanel();
    api.sendInterviewRequest.mockResolvedValueOnce(deleteResult());
    api.sendInterviewRequest.mockResolvedValueOnce(okList(listResult({ artefacts: [] })));

    await user.click(screen.getByRole("button", { name: "Remove quote.pdf" }));

    expect(await screen.findByText(REMOVED_NOTE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.queryByText("quote.pdf")).toBeNull();
  });

  it("9a-vi: renders no row id and no question id after a removal", async () => {
    const user = userEvent.setup();
    const removal = deferred<InterviewCall<ArtefactDeleteResult>>();
    api.sendInterviewRequest.mockResolvedValueOnce(okList());
    api.sendInterviewRequest.mockReturnValueOnce(removal.promise);
    api.sendInterviewRequest.mockResolvedValueOnce(okList(listResult({ artefacts: [] })));
    const { container } = render(<ArtefactUpload questionId="A4.03" />);
    await screen.findByRole("heading", { name: PANEL_HEADING });
    await user.click(screen.getByRole("button", { name: "Remove quote.pdf" }));
    await act(async () => { removal.resolve(deleteResult()); });
    await screen.findByText(REMOVED_NOTE);

    expect(container.textContent).not.toContain(fileRow().id);
    expect(container.textContent).not.toContain("A4");
  });
});

describe("EBATT-727 Sprint 5 — pinned strings (A11(f), case 17)", () => {
  it("keeps the provisional respondent-facing copy exactly as specified", () => {
    expect(PANEL_HEADING).toBe("Files (optional)");
    expect(REDACT_NOTE).toBe("Before you upload, remove prices, names or anything else you may not share.");
    expect(CONFIRM_LABEL).toBe("I have removed what I may not share, and I may share this file with eBatt Limited.");
    expect(TYPES_NOTE).toBe("PDF, image, CSV, XLSX or DOCX, up to 20 MB.");
    expect(TOO_LARGE).toBe("This file is larger than 20 MB.");
    expect(UPLOADED_PREFIX).toBe("Uploaded: ");
    expect(REMOVE_LABEL).toBe("Remove");
    expect(REMOVED_NOTE).toBe("Removed");
    expect(PENDING_NOTE).toBe("Not yet deleted. Write to hello@ebatt.ai.");
  });
});
