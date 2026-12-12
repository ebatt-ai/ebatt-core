// @vitest-environment jsdom
/**
 * EBATT-672 Sprint 2 — the legacy accept panel files QUOTE_RESPONSE in the browser.
 *
 * Proves: an accept 200 with a project runs the filer once before `onAccepted`;
 * an orphan accept (projectId null) never imports the filer and behaves as
 * before; a filing failure keeps the PO confirmation and offers
 * Save to project documents / Continue; a non-2xx never calls the filer; and no
 * state claims the document was saved except the negative failure sentence.
 *
 * Does NOT prove the real filer or the browser PDF render: `fileQuoteResponse` is
 * mocked here (SPEC §5 Sprint 2 tests 5-9). TEST ORDER IS LOAD-BEARING: the mock
 * factory runs only on the module's first import, so test 6 (projectId null →
 * factory never called) must stay first in the file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  factory: vi.fn(),
  filer: vi.fn(),
}));
vi.mock("@/components/quotes/fileQuoteResponse", () => {
  h.factory();
  return { fileQuoteResponseDocument: h.filer };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import QuoteAcceptanceActions from "@/components/quotes/QuoteAcceptanceActions";

const QUOTE_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const RESPONSE_ID = "resp-acc-001";
const PROJECT_ID = "proj-acc-001";
const ACCEPTED_AT = 1709827200;
const PO_NUMBER = "EB-PO-A1B2C3D4";

const ACCEPTED_RESPONSE = {
  id: RESPONSE_ID,
  quoteRequestId: QUOTE_ID,
  manufacturerName: "EverExceed",
  status: "accepted",
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function acceptBody(projectId: string | null = PROJECT_ID) {
  return {
    success: true,
    result: {
      acceptedResponse: ACCEPTED_RESPONSE,
      rejectedCount: 1,
      poNumber: PO_NUMBER,
      quoteStatus: "completed",
      projectId,
      acceptedAt: ACCEPTED_AT,
    },
  };
}

function stubAccept(body: unknown, status = 200): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse(body, status)),
  );
}

function renderActions(): { onAccepted: ReturnType<typeof vi.fn> } {
  const onAccepted = vi.fn();
  render(
    <QuoteAcceptanceActions
      responseId={RESPONSE_ID}
      quoteId={QUOTE_ID}
      quoteStatus="responses_received"
      responseStatus="submitted"
      manufacturerName="EverExceed"
      totalPrice={1500}
      currency="USD"
      onAccepted={onAccepted}
    />,
  );
  return { onAccepted };
}

async function confirmAccept(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "Accept Quote" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm Acceptance" }));
}

beforeEach(() => {
  h.factory.mockClear();
  h.filer.mockReset();
  h.filer.mockResolvedValue({ kind: "filed", docRegisterId: "dr_1" });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EBATT-672 Sprint 2 — legacy accept files QUOTE_RESPONSE", () => {
  it("6: an orphan accept (projectId null) never imports the filer and calls onAccepted once", async () => {
    stubAccept(acceptBody(null));
    const { onAccepted } = renderActions();

    await confirmAccept();

    await waitFor(() => expect(onAccepted).toHaveBeenCalledTimes(1));
    expect(h.filer).not.toHaveBeenCalled();
    expect(h.factory).not.toHaveBeenCalled();
  });

  it("5: an accept 200 with a project files before onAccepted and shows the confirmation", async () => {
    let resolveFiler: (value: unknown) => void = () => undefined;
    const deferred = new Promise((resolve) => {
      resolveFiler = resolve;
    });
    h.filer.mockReturnValue(deferred);
    stubAccept(acceptBody());
    const { onAccepted } = renderActions();

    await confirmAccept();

    expect(await screen.findByText("Adding the quote document to the project…")).toBeInTheDocument();
    expect(h.filer).toHaveBeenCalledTimes(1);
    expect(h.filer.mock.calls[0][0]).toMatchObject({
      projectId: PROJECT_ID,
      acceptedAt: ACCEPTED_AT,
    });
    expect(onAccepted).not.toHaveBeenCalled();

    resolveFiler({ kind: "filed", docRegisterId: "dr_1" });

    await waitFor(() => expect(onAccepted).toHaveBeenCalledTimes(1));
    expect(screen.getByText(`Order confirmed! PO #${PO_NUMBER}`)).toBeInTheDocument();
  });

  it("7: a filing failure keeps the PO confirmation and offers retry / continue", async () => {
    h.filer.mockResolvedValue({ kind: "failed", message: "Upload failed (500)" });
    stubAccept(acceptBody());
    const { onAccepted } = renderActions();

    await confirmAccept();

    expect(
      await screen.findByText(
        "The quote is accepted. Its document was not saved: Upload failed (500)",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(`Order confirmed! PO #${PO_NUMBER}`)).toBeInTheDocument();
    expect(onAccepted).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save to project documents" }));

    await waitFor(() => expect(h.filer).toHaveBeenCalledTimes(2));
    expect(onAccepted).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(onAccepted).toHaveBeenCalledTimes(1);
  });

  it("8: an accept non-2xx shows the error and never calls the filer", async () => {
    stubAccept(
      { success: false, error: { message: "This quote has already been accepted." } },
      409,
    );
    const { onAccepted } = renderActions();

    await confirmAccept();

    expect(await screen.findByText("This quote has already been accepted.")).toBeInTheDocument();
    expect(h.filer).not.toHaveBeenCalled();
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it("9: no state claims the document was saved except the failure sentence", async () => {
    let resolveFiler: (value: unknown) => void = () => undefined;
    const deferred = new Promise((resolve) => {
      resolveFiler = resolve;
    });
    h.filer.mockReturnValue(deferred);
    stubAccept(acceptBody());
    renderActions();

    const assertNoClaim = (): void => {
      expect(document.body.textContent ?? "").not.toMatch(/saved|filed/i);
    };

    assertNoClaim(); // idle
    fireEvent.click(screen.getByRole("button", { name: "Accept Quote" }));
    assertNoClaim(); // confirming
    fireEvent.click(screen.getByRole("button", { name: "Confirm Acceptance" }));
    await screen.findByText("Adding the quote document to the project…");
    assertNoClaim(); // filing
    resolveFiler({ kind: "filed", docRegisterId: "dr_1" });
    await waitFor(() => expect(document.body.textContent ?? "").toContain("Order confirmed!"));
    assertNoClaim(); // accepted
  });

  it("10: the panel carries no static import of the filer, the PDF or React-PDF", () => {
    const text = readFileSync(
      join(process.cwd(), "src/components/quotes/QuoteAcceptanceActions.tsx"),
      "utf8",
    );
    expect(text).not.toContain('from "./fileQuoteResponse"');
    expect(text).not.toContain("QuoteResponsePDF");
    expect(text).not.toContain('from "@react-pdf/renderer"');
  });
});
