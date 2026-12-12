// @vitest-environment jsdom
/**
 * EBATT-870 Sprint 5 — `/quotes/[id]/letter` and `LetterOfIntentClient`.
 *
 * Page cases inspect the element the server component returns without rendering it; client cases
 * render the real component. `fetch` is stubbed by URL and method, and the preview envelope echoes
 * the posted choices so a change visibly replaces the body and hash. The amendment-1 state machine
 * is the subject: a choice change clears the tick, authorise posts the displayed hash without a
 * second preview, and a stale reply reloads once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const shell = vi.hoisted(() => ({ mock: false }));
const pushMock = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return {
    ...actual,
    useRouter: () => ({ push: pushMock }),
  };
});

vi.mock("@/components/quotes/LetterOfIntentClient", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/quotes/LetterOfIntentClient")>();
  return {
    default: (props: { quoteId: string; responseId: string | null }) =>
      shell.mock
        ? React.createElement("div", {
            "data-testid": "client-shell",
            "data-quote-id": props.quoteId,
            "data-response-id": props.responseId ?? "",
          })
        : React.createElement(actual.default, props),
  };
});

import LetterPage, { dynamic, metadata } from "@/app/quotes/[id]/letter/page";
import LetterOfIntentClient from "@/components/quotes/LetterOfIntentClient";

interface ElementProps { quoteId?: string; responseId?: string | null }
const propsOf = (element: { props: unknown }): ElementProps => element.props as ElementProps;

const SWITCH = "LETTER_OF_INTENT_ENABLED";
const originalSwitch = process.env[SWITCH];
const QUOTE_ID = "q_11111111-1111-1111-1111-111111111111";
const LEGACY_ID = "11111111-1111-1111-1111-111111111111";
const RESPONSE_ID = "resp-legacy-1";
const ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function setSwitch(value: string | undefined): void {
  if (value === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = value;
}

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
        buyer: {
          company: "Buyer Co",
          email: "buyer@example.test",
          address: null,
          phone: null,
        },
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

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

let calls: Call[] = [];
let lastPreviewHash = "";
let previewGate: Promise<void> | null = null;
let authoriseReply: ((body: Record<string, unknown>) => { status: number; body: unknown }) | null =
  null;

function installFetch(): void {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url, method, body });

    if (url.endsWith("/letter/authorise") && method === "POST") {
      const reply = authoriseReply
        ? authoriseReply(body ?? {})
        : { status: 200, body: { success: true, result: { letterId: "letter-1" } } };
      return jsonResponse(reply.body, reply.status);
    }
    if (url.endsWith("/letter") && method === "POST") {
      if (previewGate !== null) await previewGate;
      const envelope = previewEnvelope(body ?? {}) as {
        result: { letter: { bodySha256: string } };
      };
      lastPreviewHash = envelope.result.letter.bodySha256;
      return jsonResponse(envelope);
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  });
  vi.stubGlobal("fetch", mock);
}

function previewCalls(): Call[] {
  return calls.filter((call) => call.method === "POST" && call.url.endsWith("/letter"));
}

function authoriseCalls(): Call[] {
  return calls.filter((call) => call.method === "POST" && call.url.endsWith("/letter/authorise"));
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  shell.mock = false;
  calls = [];
  lastPreviewHash = "";
  previewGate = null;
  authoriseReply = null;
  pushMock.mockReset();
  installFetch();
});

afterEach(() => {
  cleanup();
  setSwitch(originalSwitch);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("/quotes/[id]/letter page", () => {
  it("answers 404 on the real notFound when the switch is off", async () => {
    shell.mock = true;
    setSwitch(undefined);

    await expect(
      LetterPage({
        params: Promise.resolve({ id: QUOTE_ID }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  });

  it("passes the legacy id and responseId to the client with noindex metadata", async () => {
    shell.mock = true;
    setSwitch("true");

    const element = await LetterPage({
      params: Promise.resolve({ id: LEGACY_ID }),
      searchParams: Promise.resolve({ responseId: RESPONSE_ID }),
    });

    expect(element.type).toBe(LetterOfIntentClient);
    expect(propsOf(element)).toMatchObject({
      quoteId: LEGACY_ID,
      responseId: RESPONSE_ID,
    });
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(dynamic).toBe("force-dynamic");
  });

  it("passes the first element of an array responseId", async () => {
    shell.mock = true;
    setSwitch("true");

    const element = await LetterPage({
      params: Promise.resolve({ id: LEGACY_ID }),
      searchParams: Promise.resolve({ responseId: [RESPONSE_ID, "ignored"] }),
    });

    expect(propsOf(element).responseId).toBe(RESPONSE_ID);
  });
});

describe("LetterOfIntentClient", () => {
  it("previews a legacy letter once with a POST body and renders it", async () => {
    setSwitch("true");
    render(<LetterOfIntentClient quoteId={LEGACY_ID} responseId={RESPONSE_ID} />);

    await waitFor(() => expect(previewCalls()).toHaveLength(1));
    expect(previewCalls()[0].url).toBe(`/api/v1/quotes/${LEGACY_ID}/letter`);
    expect(previewCalls()[0].url).not.toContain("?");
    expect(previewCalls()[0].body).toMatchObject({ responseId: RESPONSE_ID });

    await screen.findByTestId("letter-body");
    expect(screen.getByLabelText("End date")).toHaveValue("2027-01-02");
    expect(screen.getByLabelText("Signatory name")).toHaveValue("Ada Buyer");
    expect(screen.getByTestId("letter-order").querySelectorAll("li")).toHaveLength(10);
    expect(screen.getByTestId("vendor-panel").textContent).toContain("EverExceed");
    expect(screen.getByTestId("vendor-panel").textContent).toContain(
      "It will not receive your address or phone.",
    );
  });

  it("omits responseId from the preview body for a q_ quote", async () => {
    setSwitch("true");
    render(<LetterOfIntentClient quoteId={QUOTE_ID} responseId={null} />);

    await waitFor(() => expect(previewCalls()).toHaveLength(1));
    expect(previewCalls()[0].body).not.toHaveProperty("responseId");
  });

  it("clears the tick and refreshes the text when a choice changes", async () => {
    setSwitch("true");
    render(<LetterOfIntentClient quoteId={QUOTE_ID} responseId={null} />);
    await screen.findByTestId("letter-body");

    fireEvent.change(screen.getByLabelText("Signatory title"), {
      target: { value: "Buyer" },
    });
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("checkbox")).toBeChecked();

    const gate = deferred();
    previewGate = gate.promise;
    const before = previewCalls().length;
    fireEvent.change(screen.getByLabelText("Signatory title"), {
      target: { value: "Director" },
    });

    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(screen.getByRole("button", { name: /authorise/i })).toBeDisabled();

    gate.resolve();
    await waitFor(() => expect(previewCalls().length).toBe(before + 1));
    expect(previewCalls()[previewCalls().length - 1].body).toMatchObject({
      signatoryTitle: "Director",
    });
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });

  it("authorises the displayed hash without previewing again", async () => {
    setSwitch("true");
    render(<LetterOfIntentClient quoteId={QUOTE_ID} responseId={null} />);
    await screen.findByTestId("letter-body");
    fireEvent.change(screen.getByLabelText("Signatory title"), {
      target: { value: "Buyer" },
    });
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    fireEvent.click(screen.getByRole("checkbox"));
    const previewsBefore = previewCalls().length;

    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));

    await waitFor(() => expect(authoriseCalls()).toHaveLength(1));
    expect(previewCalls()).toHaveLength(previewsBefore);
    expect(authoriseCalls()[0].url).toBe(`/api/v1/quotes/${QUOTE_ID}/letter/authorise`);
    expect(authoriseCalls()[0].body).toMatchObject({
      bodySha256: lastPreviewHash,
      signatoryName: "Ada Buyer",
      signatoryTitle: "Buyer",
      authorityConfirmed: true,
      endDate: "2027-01-02",
      order: ORDER,
    });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(`/quotes/${QUOTE_ID}`));
  });

  it("reloads once, clears the tick and shows the exact notice on stale_letter", async () => {
    setSwitch("true");
    authoriseReply = () => ({
      status: 409,
      body: {
        success: false,
        error: {
          type: "validation_error",
          message: "The letter has changed. Please read it again.",
          details: { code: "stale_letter" },
        },
      },
    });
    render(<LetterOfIntentClient quoteId={QUOTE_ID} responseId={null} />);
    await screen.findByTestId("letter-body");
    fireEvent.change(screen.getByLabelText("Signatory title"), {
      target: { value: "Buyer" },
    });
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    fireEvent.click(screen.getByRole("checkbox"));
    const previewsBefore = previewCalls().length;

    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));

    await waitFor(() => expect(screen.getByTestId("letter-notice")).toHaveTextContent(
      "The letter has changed. Please read it again.",
    ));
    expect(authoriseCalls()).toHaveLength(1);
    await waitFor(() => expect(previewCalls().length).toBe(previewsBefore + 1));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    await new Promise((done) => setTimeout(done, 20));
    expect(authoriseCalls()).toHaveLength(1);
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("shows a non-stale refusal and keeps the quote page", async () => {
    setSwitch("true");
    authoriseReply = () => ({
      status: 409,
      body: {
        success: false,
        error: {
          type: "validation_error",
          message: "This letter has already been authorised",
        },
      },
    });
    render(<LetterOfIntentClient quoteId={QUOTE_ID} responseId={null} />);
    await screen.findByTestId("letter-body");
    fireEvent.change(screen.getByLabelText("Signatory title"), {
      target: { value: "Buyer" },
    });
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    fireEvent.click(screen.getByRole("checkbox"));
    const previewsBefore = previewCalls().length;

    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));

    await waitFor(() => expect(screen.getByTestId("letter-error")).toHaveTextContent(
      "This letter has already been authorised",
    ));
    expect(pushMock).not.toHaveBeenCalled();
    expect(previewCalls()).toHaveLength(previewsBefore);
    expect(screen.getByTestId("letter-body")).toBeInTheDocument();
  });
});
