// @vitest-environment jsdom
/**
 * EBATT-902 — the operator account-deletion panel: the Sprint 1 preview half and the
 * Sprint 2 execute/sweep/log half. Fetch is a method+path router because the panel now
 * GETs the log on mount as well as POSTing preview/execute/sweep.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import AccountDeletionAdmin from "@/components/admin/AccountDeletionAdmin";
import { formatStoredSize } from "@/components/admin/AccountDeletionFiles";
import { EXTERNAL_SYSTEMS_CHECKLIST } from "@/lib/account-deletion/checklist";
import type { DeletionLogView, DeletionPreview } from "@/lib/account-deletion/types";

const PREVIEW: DeletionPreview = {
  deletionId: "ad_test",
  token: "tok_test",
  expiresAt: "2026-12-05T12:00:00.000Z",
  account: { role: "user", createdAt: "2026-01-02T00:00:00.000Z", status: "active" },
  refusals: [],
  counts: { delete: 5, scrub: 2, keep: 3 },
  tables: [
    { table: "user_sessions", outcome: "delete", rows: 4 },
    { table: "api_keys", outcome: "delete", rows: 1 },
    { table: "ai_threads", outcome: "scrub", rows: 2, detail: "content overwritten" },
    { table: "pdf_downloads", outcome: "keep", rows: 3 },
    { table: "credits", outcome: "keep", rows: 0 },
  ],
  r2: {
    files: 6,
    bytes: 1_572_864,
    sharedKept: 0,
    refused: 0,
    complete: true,
    buckets: [{ bucket: "PROJECT_DOCS", files: 6, bytes: 1_572_864, complete: true }],
  },
  checklist: [...EXTERNAL_SYSTEMS_CHECKLIST],
};

const EXECUTE_RESULT = {
  deletionId: "ad_test",
  status: "complete",
  counts: { delete: 5, scrub: 2, keep: 3 },
  r2Pending: 0,
  alreadyExecuted: false,
};

const LOG_ROW: DeletionLogView = {
  id: "ad_test",
  subjectKind: "user",
  status: "complete",
  operatorUserId: "op_test",
  counts: { delete: 5, scrub: 2, keep: 3 },
  overrides: { openOrder: false, unspentCredits: false },
  previewedAt: "2026-12-05T10:00:00.000Z",
  executedAt: "2026-12-05T10:05:00.000Z",
  completedAt: null,
};

const PREVIEW_PATH = "/api/v1/admin/account-deletions/preview";
const LOG_PATH = "/api/v1/admin/account-deletions";
const EXECUTE_PATH = "/api/v1/admin/account-deletions/ad_test/execute";
const SWEEP_PATH = "/api/v1/admin/account-deletions/ad_test/sweep";

function jsonResponse(ok: boolean, status: number, body: unknown): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

interface RouteOverride {
  ok?: boolean;
  status?: number;
  body?: unknown;
}

interface ShowOptions {
  ok?: boolean;
  status?: number;
  body?: unknown;
  log?: RouteOverride;
  execute?: RouteOverride;
  sweep?: RouteOverride;
}

function responseFor(route: RouteOverride | undefined, fallback: unknown): Response {
  return jsonResponse(route?.ok ?? true, route?.status ?? 200, route?.body ?? fallback);
}

/** Install a method+path fetch router; every unlisted path is a loud 404. */
function stubRoutes(preview: DeletionPreview | null, options: ShowOptions = {}): ReturnType<typeof vi.fn> {
  const previewBody = options.body ?? (preview ? { success: true, result: preview } : {});
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const path = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && path === LOG_PATH) {
        return responseFor(options.log, { success: true, result: { deletions: [] } });
      }
      if (method === "POST" && path === PREVIEW_PATH) {
        return jsonResponse(options.ok ?? true, options.status ?? 200, previewBody);
      }
      if (method === "POST" && path === EXECUTE_PATH) {
        return responseFor(options.execute, { success: true, result: EXECUTE_RESULT });
      }
      if (method === "POST" && path === SWEEP_PATH) {
        return responseFor(options.sweep, {
          success: true,
          result: { status: "complete", r2Deleted: 0, r2Pending: 0 },
        });
      }
      return jsonResponse(false, 404, { error: { message: `unexpected ${method} ${path}` } });
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function renderPanel(options: ShowOptions = {}): Promise<ReturnType<typeof vi.fn>> {
  const fetchMock = stubRoutes(null, options);
  render(<AccountDeletionAdmin />);
  await waitFor(() => expect(screen.queryByText("Loading deletions...")).toBeNull());
  return fetchMock;
}

/** Render the panel, type an address and click Preview; returns the fetch mock. */
async function showPreview(
  preview: DeletionPreview | null,
  options: ShowOptions = {},
): Promise<ReturnType<typeof vi.fn>> {
  const fetchMock = stubRoutes(preview, options);
  render(<AccountDeletionAdmin />);
  await waitFor(() => expect(screen.queryByText("Loading deletions...")).toBeNull());
  fireEvent.change(screen.getByLabelText("Account email"), {
    target: { value: "user@example.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  return fetchMock;
}

function executeCalls(fetchMock: ReturnType<typeof vi.fn>): RequestInit[] {
  return fetchMock.mock.calls
    .filter(([path, init]) => String(path) === EXECUTE_PATH && (init as RequestInit)?.method === "POST")
    .map(([, init]) => init as RequestInit);
}

function previewBodies(fetchMock: ReturnType<typeof vi.fn>): unknown[] {
  return fetchMock.mock.calls
    .filter(([path, init]) => String(path) === PREVIEW_PATH && (init as RequestInit)?.method === "POST")
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AccountDeletionAdmin (preview and execute)", () => {
  it("should render the email field and keep Preview disabled on a blank address", async () => {
    await renderPanel();

    expect(screen.getByLabelText("Account email")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Account email"), { target: { value: "   " } });
    expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Account email"), {
      target: { value: "user@example.com" },
    });
    expect(screen.getByRole("button", { name: "Preview" })).toBeEnabled();
  });

  it("should render the totals, non-zero rows and account metadata, then clear on email edit", async () => {
    await showPreview(PREVIEW);
    await screen.findByTestId("deletion-account");

    expect(screen.getByTestId("deletion-total-delete")).toHaveTextContent("Delete: 5");
    expect(screen.getByTestId("deletion-total-scrub")).toHaveTextContent("Scrub: 2");
    expect(screen.getByTestId("deletion-total-keep")).toHaveTextContent("Keep: 3");
    expect(screen.getByText("user_sessions")).toBeInTheDocument();
    expect(screen.getByText("api_keys")).toBeInTheDocument();
    expect(screen.getByText("ai_threads")).toBeInTheDocument();
    expect(screen.getByText("pdf_downloads")).toBeInTheDocument();
    expect(screen.queryByText("credits")).toBeNull();
    expect(screen.getByTestId("deletion-account")).toHaveTextContent("Role: user");
    expect(screen.getByTestId("deletion-account")).toHaveTextContent("Status: active");
    expect(screen.getByTestId("deletion-account")).toHaveTextContent(
      "Created: 2026-01-02T00:00:00.000Z",
    );
    expect(screen.getByTestId("deletion-id")).toHaveTextContent("ad_test");
    const files = screen.getByTestId("deletion-files");
    expect(files).toHaveTextContent("Stored files: 6 (1.5 MB)");
    expect(files).not.toHaveTextContent("counted when the deletion runs");

    fireEvent.change(screen.getByLabelText("Account email"), {
      target: { value: "other@example.com" },
    });
    expect(screen.queryByTestId("deletion-account")).toBeNull();
    expect(screen.queryByText("None")).toBeNull();
  });

  it("should render None for no refusals and a staff refusal without override controls", async () => {
    await showPreview(PREVIEW);
    await screen.findByTestId("deletion-account");
    expect(screen.getByText("None")).toBeInTheDocument();

    cleanup();
    vi.unstubAllGlobals();

    await showPreview({
      ...PREVIEW,
      token: null,
      refusals: [
        {
          code: "staff",
          overridable: false,
          detail: "account is operator staff or a catalogue reviewer",
        },
      ],
    });
    await screen.findByTestId("deletion-account");

    expect(
      screen.getByText("staff: account is operator staff or a catalogue reviewer"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Override the open paid order refusal")).toBeNull();
    expect(screen.queryByLabelText("Override the unspent credits refusal")).toBeNull();
  });

  it("should render the cannot-delete message when the preview token is null", async () => {
    await showPreview({ ...PREVIEW, token: null });
    await screen.findByTestId("deletion-account");

    expect(
      screen.getByText("This account cannot be deleted; resolve the refusals and preview again."),
    ).toBeInTheDocument();
  });

  it("should render the envelope error in an alert and no totals on a non-2xx response", async () => {
    await showPreview(null, {
      ok: false,
      status: 422,
      body: { success: false, error: { message: "Preview refused" } },
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Preview refused");
    expect(screen.queryByTestId("deletion-totals")).toBeNull();
  });

  it("should render all checklist labels and actions, and a tick makes no request", async () => {
    const fetchMock = await showPreview(PREVIEW);
    await screen.findByTestId("deletion-account");

    for (const item of EXTERNAL_SYSTEMS_CHECKLIST) {
      const box = screen.getByLabelText(item.label);
      expect(box).toBeInTheDocument();
      expect(box.closest("label")).toHaveTextContent(item.action);
    }

    const callsBefore = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByLabelText("Stripe"));
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
    expect(screen.getByLabelText("Stripe")).toBeChecked();
  });

  it("should start the confirmation empty and keep Execute deletion disabled", async () => {
    await showPreview(PREVIEW);
    await screen.findByTestId("deletion-account");

    expect(screen.getByLabelText("Type the account email to confirm")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Execute deletion" })).toBeDisabled();
  });

  it("should keep Execute disabled on a mismatch and enable it on case/space variants", async () => {
    await showPreview(PREVIEW);
    await screen.findByTestId("deletion-account");
    const confirm = screen.getByLabelText("Type the account email to confirm");
    const execute = screen.getByRole("button", { name: "Execute deletion" });

    fireEvent.change(confirm, { target: { value: "wrong@example.com" } });
    expect(execute).toBeDisabled();

    fireEvent.change(confirm, { target: { value: "  USER@EXAMPLE.COM  " } });
    expect(execute).toBeEnabled();
  });

  it("should disable Execute while the request is in flight", async () => {
    let release: (value: Response) => void = () => undefined;
    const gate = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const path = String(input);
        const method = init?.method ?? "GET";
        if (method === "GET") {
          return jsonResponse(true, 200, { success: true, result: { deletions: [] } });
        }
        if (path === PREVIEW_PATH) {
          return jsonResponse(true, 200, { success: true, result: PREVIEW });
        }
        if (path === EXECUTE_PATH) return gate;
        return jsonResponse(false, 404, { error: { message: `unexpected ${method} ${path}` } });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<AccountDeletionAdmin />);
    await waitFor(() => expect(screen.queryByText("Loading deletions...")).toBeNull());
    fireEvent.change(screen.getByLabelText("Account email"), {
      target: { value: "user@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByTestId("deletion-account");
    fireEvent.change(screen.getByLabelText("Type the account email to confirm"), {
      target: { value: "user@example.com" },
    });
    const execute = screen.getByRole("button", { name: "Execute deletion" });
    expect(execute).toBeEnabled();
    fireEvent.click(execute);
    expect(execute).toBeDisabled();

    release(jsonResponse(true, 200, { success: true, result: EXECUTE_RESULT }));
    await screen.findByTestId("deletion-status");
  });

  it("should post token/emailTyped/override and render the returned status", async () => {
    const fetchMock = await showPreview(PREVIEW);
    await screen.findByTestId("deletion-account");

    fireEvent.change(screen.getByLabelText("Type the account email to confirm"), {
      target: { value: "user@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Execute deletion" }));

    const status = await screen.findByTestId("deletion-status");
    expect(status).toHaveTextContent("Status: complete");
    expect(status).toHaveTextContent("R2 objects pending: 0");

    const calls = executeCalls(fetchMock);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String(calls[0]?.body))).toEqual({
      token: "tok_test",
      emailTyped: "user@example.com",
      override: { openOrder: false, unspentCredits: false },
    });
  });

  it("should render a 422 envelope message and no status line", async () => {
    await showPreview(PREVIEW, {
      execute: {
        ok: false,
        status: 422,
        body: {
          success: false,
          error: { message: "The typed email does not match the account", details: { reason: "email_mismatch" } },
        },
      },
    });
    await screen.findByTestId("deletion-account");

    fireEvent.change(screen.getByLabelText("Type the account email to confirm"), {
      target: { value: "user@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Execute deletion" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The typed email does not match the account");
    expect(screen.queryByTestId("deletion-status")).toBeNull();
  });

  it("should render an override only for an overridable refusal and send it", async () => {
    const fetchMock = await showPreview({
      ...PREVIEW,
      refusals: [
        { code: "open_paid_order", overridable: true, detail: "account has an open paid design-review order" },
      ],
    });
    await screen.findByTestId("deletion-account");

    const override = screen.getByLabelText("Override the open paid order refusal");
    expect(screen.queryByLabelText("Override the unspent credits refusal")).toBeNull();
    fireEvent.click(override);
    fireEvent.change(screen.getByLabelText("Type the account email to confirm"), {
      target: { value: "user@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Execute deletion" }));
    await screen.findByTestId("deletion-status");

    const calls = executeCalls(fetchMock);
    expect(JSON.parse(String(calls[0]?.body))).toMatchObject({
      override: { openOrder: true, unspentCredits: false },
    });
  });

  it("should render no override control for a non-overridable refusal", async () => {
    await showPreview({
      ...PREVIEW,
      refusals: [
        { code: "last_owner", overridable: false, detail: "account is the last owner of a business organisation" },
      ],
    });
    await screen.findByTestId("deletion-account");

    expect(screen.queryByLabelText("Override the open paid order refusal")).toBeNull();
    expect(screen.queryByLabelText("Override the unspent credits refusal")).toBeNull();
  });

  it("should render Sweep while r2Pending > 0 and update the status after a sweep", async () => {
    const fetchMock = await showPreview(PREVIEW, {
      execute: {
        body: {
          success: true,
          result: { ...EXECUTE_RESULT, status: "d1_done", r2Pending: 2 },
        },
      },
      sweep: {
        body: { success: true, result: { status: "complete", r2Deleted: 2, r2Pending: 0 } },
      },
    });
    await screen.findByTestId("deletion-account");

    fireEvent.change(screen.getByLabelText("Type the account email to confirm"), {
      target: { value: "user@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Execute deletion" }));
    const status = await screen.findByTestId("deletion-status");
    expect(status).toHaveTextContent("Status: d1_done");
    expect(status).toHaveTextContent("R2 objects pending: 2");

    fireEvent.click(screen.getByRole("button", { name: "Sweep R2 objects" }));
    await waitFor(() => expect(status).toHaveTextContent("Status: complete"));
    expect(status).toHaveTextContent("R2 objects pending: 0");

    const sweepCall = fetchMock.mock.calls.find(
      ([path, init]) =>
        String(path) === SWEEP_PATH && (init as RequestInit)?.method === "POST",
    );
    expect(sweepCall).toBeDefined();
  });

  it("should show a log fetch failure in the alert", async () => {
    await renderPanel({
      log: { ok: false, status: 500, body: { success: false, error: { message: "Log unavailable" } } },
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Log unavailable");
  });

  it("should render the empty log state", async () => {
    await renderPanel();
    expect(screen.getByText("No deletions yet.")).toBeInTheDocument();
  });

  it("should render a log row without an email", async () => {
    await renderPanel({ log: { body: { success: true, result: { deletions: [LOG_ROW] } } } });

    const log = screen.getByTestId("account-deletion-log");
    expect(log).toHaveTextContent("ad_test");
    expect(log).not.toHaveTextContent("@");
  });

  it("should start with the Vendor portal account box unchecked", async () => {
    await renderPanel();

    expect(screen.getByLabelText("Vendor portal account")).not.toBeChecked();
  });

  it("should send subjectKind user on the default preview path", async () => {
    const fetchMock = await showPreview(PREVIEW);
    await screen.findByTestId("deletion-account");

    expect(previewBodies(fetchMock)).toEqual([
      { email: "user@example.com", subjectKind: "user" },
    ]);
  });

  it("should send subjectKind manufacturer_user when the box is ticked", async () => {
    const fetchMock = stubRoutes(PREVIEW);
    render(<AccountDeletionAdmin />);
    await waitFor(() => expect(screen.queryByText("Loading deletions...")).toBeNull());
    fireEvent.click(screen.getByLabelText("Vendor portal account"));
    fireEvent.change(screen.getByLabelText("Account email"), {
      target: { value: "vendor@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByTestId("deletion-account");

    expect(screen.getByLabelText("Vendor portal account")).toBeChecked();
    expect(previewBodies(fetchMock)).toEqual([
      { email: "vendor@example.com", subjectKind: "manufacturer_user" },
    ]);
  });

  it("should clear a user preview when the account type changes", async () => {
    await showPreview(PREVIEW);
    await screen.findByTestId("deletion-account");

    const box = screen.getByLabelText("Vendor portal account");
    fireEvent.click(box);
    expect(screen.queryByTestId("deletion-account")).toBeNull();
    expect(box).toBeChecked();

    fireEvent.click(box);
    expect(screen.queryByTestId("deletion-account")).toBeNull();
    expect(box).not.toBeChecked();
  });

  it("case 7: renders the complete stored-file count", async () => {
    await showPreview(PREVIEW);
    await screen.findByTestId("deletion-account");

    expect(screen.getByTestId("deletion-files")).toHaveTextContent("Stored files: 6 (1.5 MB)");
    expect(
      screen.queryByText("Stored files are counted when the deletion runs, not in this preview."),
    ).toBeNull();
  });

  it("case 8: renders the incomplete count with the stop notice", async () => {
    await showPreview({
      ...PREVIEW,
      r2: { ...PREVIEW.r2, complete: false },
    });
    await screen.findByTestId("deletion-account");

    expect(screen.getByTestId("deletion-files")).toHaveTextContent(
      "Stored files: at least 6 (at least 1.5 MB) — the count stopped early",
    );
  });

  it("case 9: renders the shared line only when files are kept", async () => {
    await showPreview({ ...PREVIEW, r2: { ...PREVIEW.r2, sharedKept: 2 } });
    await screen.findByTestId("deletion-account");
    expect(screen.getByText("Shared files kept (another account uses them): 2")).toBeInTheDocument();

    cleanup();
    vi.unstubAllGlobals();

    await showPreview(PREVIEW);
    await screen.findByTestId("deletion-account");
    expect(screen.queryByText(/Shared files kept/)).toBeNull();
  });

  it("case 10: formats stored sizes at the unit boundaries", () => {
    expect(formatStoredSize(0)).toBe("0 B");
    expect(formatStoredSize(1023)).toBe("1023 B");
    expect(formatStoredSize(1024)).toBe("1.0 KB");
    expect(formatStoredSize(1024 * 1024)).toBe("1.0 MB");
    expect(formatStoredSize(1_572_864)).toBe("1.5 MB");
  });

  it("should render a manufacturer_user log row with its account type", async () => {
    await renderPanel({
      log: {
        body: {
          success: true,
          result: { deletions: [{ ...LOG_ROW, subjectKind: "manufacturer_user" }] },
        },
      },
    });

    const log = screen.getByTestId("account-deletion-log");
    expect(log).toHaveTextContent("manufacturer_user");
    expect(log).not.toHaveTextContent("@");
  });
});
