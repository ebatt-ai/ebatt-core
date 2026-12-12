// @vitest-environment jsdom
/**
 * EBATT-BUGFIX-2872 — the letter screen files QUOTE_RESPONSE after a legacy authorise.
 *
 * `fileQuoteResponse` is mocked (as `legacy-accept-filing.test.tsx` does) because the real filer
 * renders @react-pdf/renderer; this proves the wiring: a legacy 200 runs the filer with the 200's
 * stored row/project/timestamp and then navigates, a filing failure holds the screen with a retry
 * panel (never a letter-error), a q_ 200 skips the filer, and a non-200 never calls it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({ factory: vi.fn(), filer: vi.fn() }));
vi.mock("@/components/quotes/fileQuoteResponse", () => {
  h.factory();
  return { fileQuoteResponseDocument: h.filer };
});
const pushMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock }) }));

import LetterOfIntentClient from "@/components/quotes/LetterOfIntentClient";

const LEGACY_ID = "11111111-1111-1111-1111-111111111111";
const Q_ID = "q_11111111-1111-1111-1111-111111111111";
const RESPONSE_ID = "resp-legacy-1";
const PROJECT_ID = "project-legacy-1";
const ACCEPTED_AT = 1_709_827_200;
const ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function fakeHash(seed: string): string {
  const hex = "0123456789abcdef";
  let out = "";
  for (let index = 0; index < 64; index += 1) {
    out += hex[(seed.charCodeAt(index % Math.max(seed.length, 1)) + index) % 16];
  }
  return out;
}

function previewEnvelope(body: Record<string, unknown>): unknown {
  const title = String(body.signatoryTitle ?? "").trim();
  const name = String(body.signatoryName ?? "").trim() || "Ada Buyer";
  const endDate = String(body.endDate ?? "2027-01-02");
  const order = Array.isArray(body.order) ? (body.order as number[]) : ORDER;
  return {
    success: true,
    result: {
      letter: {
        templateVersion: "loi@1",
        bodyText: `LETTER OF INTENT\nAuthorised for the Buyer by ${name}, ${title}`,
        bodySha256: fakeHash(`${name}|${title}|${endDate}|${order.join(",")}`),
        letterDate: "2026-12-03",
        endDate,
        order: order.map((rank) => ({ rank, label: `Document ${rank}` })),
        signatoryName: name,
        signatoryTitle: title,
        signatoryNameDefault: "Ada Buyer",
        supplier: { company: "EverExceed" },
        buyer: { company: "Buyer Co", email: "buyer@example.test", address: null, phone: null },
      },
    },
  };
}

const jsonResponse = (body: unknown, status = 200): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }) as unknown as Response;

interface Reply {
  status: number;
  body: unknown;
}

let authoriseReply: Reply | null = null;

function installFetch(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      const method = init?.method ?? "GET";
      const body = init?.body
        ? (JSON.parse(String(init.body)) as Record<string, unknown>)
        : {};
      if (url.endsWith("/letter/authorise") && method === "POST") {
        return jsonResponse(
          authoriseReply?.body ?? { success: true, result: { letterId: "letter-1" } },
          authoriseReply?.status ?? 200,
        );
      }
      if (url.endsWith("/letter") && method === "POST") {
        return jsonResponse(previewEnvelope(body));
      }
      throw new Error(`unexpected fetch ${method} ${url}`);
    }),
  );
}

function legacy200(): Reply {
  return {
    status: 200,
    body: {
      success: true,
      result: {
        letterId: "letter-1",
        templateVersion: "loi@1",
        bodySha256: "a".repeat(64),
        authorisedAt: "2026-12-03T12:00:00.000Z",
        acceptedResponse: {
          id: RESPONSE_ID,
          quoteRequestId: LEGACY_ID,
          manufacturerName: "EverExceed",
          status: "accepted",
        },
        projectId: PROJECT_ID,
        acceptedAt: ACCEPTED_AT,
      },
    },
  };
}

async function renderReady(quoteId: string, responseId: string | null): Promise<void> {
  render(<LetterOfIntentClient quoteId={quoteId} responseId={responseId} />);
  await screen.findByTestId("letter-body");
  fireEvent.change(screen.getByLabelText("Signatory title"), { target: { value: "Buyer" } });
  await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
  fireEvent.click(screen.getByRole("checkbox"));
}

async function authorise(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: /authorise letter/i }));
}

beforeEach(() => {
  h.factory.mockClear();
  h.filer.mockReset();
  h.filer.mockResolvedValue({ kind: "filed", docRegisterId: "dr_1" });
  pushMock.mockReset();
  authoriseReply = null;
  installFetch();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EBATT-BUGFIX-2872 — a letter authorise files QUOTE_RESPONSE", () => {
  it("files the legacy 200's stored row and project before navigating", async () => {
    authoriseReply = legacy200();
    await renderReady(LEGACY_ID, RESPONSE_ID);

    await authorise();

    await waitFor(() => expect(h.filer).toHaveBeenCalledTimes(1));
    expect(h.filer.mock.calls[0][0]).toMatchObject({
      projectId: PROJECT_ID,
      acceptedAt: ACCEPTED_AT,
      acceptedResponse: { id: RESPONSE_ID },
    });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(`/quotes/${LEGACY_ID}`));
  });

  it("holds the screen on a filing failure, never sets letter-error, and retries", async () => {
    h.filer
      .mockResolvedValueOnce({ kind: "failed", message: "Upload failed (500)" })
      .mockResolvedValueOnce({ kind: "filed", docRegisterId: "dr_1" });
    authoriseReply = legacy200();
    await renderReady(LEGACY_ID, RESPONSE_ID);

    await authorise();

    const panel = await screen.findByTestId("letter-filing-failure");
    expect(panel.textContent).toContain("accepted");
    expect(panel.textContent).toContain("was not saved");
    expect(screen.queryByTestId("letter-error")).not.toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
    expect(h.filer).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(h.filer).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(`/quotes/${LEGACY_ID}`));
  });

  it("skips the filer for a q_ 200 and navigates", async () => {
    authoriseReply = { status: 200, body: { success: true, result: { letterId: "letter-1" } } };
    await renderReady(Q_ID, null);

    await authorise();

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(`/quotes/${Q_ID}`));
    expect(h.filer).not.toHaveBeenCalled();
  });

  it("never calls the filer on a non-200 authorise and shows the refusal", async () => {
    authoriseReply = {
      status: 409,
      body: {
        success: false,
        error: { message: "This letter has already been authorised" },
      },
    };
    await renderReady(LEGACY_ID, RESPONSE_ID);

    await authorise();

    await waitFor(() =>
      expect(screen.getByTestId("letter-error")).toHaveTextContent(
        "This letter has already been authorised",
      ),
    );
    expect(h.filer).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("loads the filer only by dynamic import, never statically", () => {
    const text = readFileSync(
      join(process.cwd(), "src/components/quotes/letterAuthoriseFiling.tsx"),
      "utf8",
    );
    expect(text).not.toContain('from "./fileQuoteResponse"');
    expect(text).not.toContain("@react-pdf/renderer");
    expect(text).toContain('import("./fileQuoteResponse")');
  });
});
